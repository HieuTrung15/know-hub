import { z } from "zod";
import { localProviderSchema } from "../../shared/contracts";
import { captureIdentityKeys, sufficientText, urlMayGrantAccess } from "../../shared/content";
import { aiConfiguration } from "../ai/service";
import type { AIInput } from "../ai/service";
import { runTracked } from "../ai/usage";
import { appEnvironment, freeOnly } from "../config";
import type { Env } from "../config";
import { checked } from "../db";
import type { Database } from "../db";
import { AppError } from "../errors";
import type { ExtractionResult } from "../extraction/extract";
import { normalizeUrl, safeUrl } from "../extraction/urls";
import { skimmingProvider, skimmingRoute } from "./skimming";
import { skimmingContext } from "./skimming-usage";
import { transcriptFetch } from "./transcriptfetch";

export const preferenceColumns = "default_sort,ai_provider_override,ai_free_only,skimming_enabled,disabled_summary_providers";
export const providerPreferences = z.object({
  ai_provider_override: localProviderSchema.nullable().default(null),
  ai_free_only: z.boolean().nullable().default(null),
  skimming_enabled: z.boolean().nullable().default(null),
  disabled_summary_providers: z.array(localProviderSchema).nullable().transform((value) => value ?? []).default([]),
});
export type ProviderPreferences = z.infer<typeof providerPreferences>;

export async function readProviderPreferences(db: Database, owner: string) {
  const settings = checked(await db.from("user_settings").select(preferenceColumns).eq("user_id", owner).maybeSingle());
  return providerPreferences.parse(settings ?? {});
}

export function environmentForUser(env: Env, preferences: ProviderPreferences): Env {
  return preferences.ai_free_only ? { ...env, AI_FREE_ONLY: "true" } : env;
}

export function contentPriority(env: Env) {
  const fallback = (env.CONTENT_PROVIDER_PRIORITY ?? "existing,skimming").split(",").map((item) => item.trim()).includes("skimming");
  return fallback ? ["existing", "skimming", "manual"] : ["existing", "manual"];
}

export function skimmingState(env: Env, preferences: ProviderPreferences) {
  const configured = Boolean(env.SKIMMING_API_KEY?.trim());
  const permitted = env.SKIMMING_ENABLED === "true" && contentPriority(env).includes("skimming");
  return { configured, permitted, enabled: configured && permitted && preferences.skimming_enabled !== false };
}

export function eligibleSkimmingUrl(input: string, result: ExtractionResult, env: Env) {
  if (!result.public_url || (result.status !== "metadata_only" && result.status !== "needs_input") ||
      sufficientText(result.text) || [input, result.public_url, result.canonical_url].some(urlMayGrantAccess)) return;
  try {
    const source = normalizeUrl(input);
    const observed = normalizeUrl(result.public_url);
    if (source.platform !== observed.platform || (source.platform_content_id && source.platform_content_id !== observed.platform_content_id)) return;
    const candidate = safeUrl(observed.canonical_url);
    const route = skimmingRoute(candidate.href);
    if (!route) return;
    if (route === "website") {
      const hosts = (env.SKIMMING_WEBSITE_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase());
      if (!hosts.includes(candidate.hostname)) return;
      // Query strings can contain unrecognized private parameters and can change the upstream destination.
      if (candidate.search) return;
    } else {
      for (const key of Array.from(candidate.searchParams.keys())) {
        if (!captureIdentityKeys.includes(key)) candidate.searchParams.delete(key);
      }
      if (normalizeUrl(candidate.href).platform_content_id !== observed.platform_content_id) return;
    }
    return candidate.href;
  } catch { return; }
}

export function providerOrchestrator(db: Database, serverEnv: Env, preferences: ProviderPreferences, owner: string) {
  const env = environmentForUser(serverEnv, preferences);
  const disabled = preferences.disabled_summary_providers;
  const provider = appEnvironment(env) === "development" ? preferences.ai_provider_override : null;
  const summary = aiConfiguration(env, provider, disabled);
  return {
    summary,
    async extractFallback(originalUrl: string, source: ExtractionResult, job: { id: string; articleId: string },
      fetchers: { skimming?: typeof fetch; transcript?: typeof fetch }) {
      if (source.tiktok_embed_url) {
        if (summary.name !== "cloudflare" || !summary.configured) return;
        return { source: await transcriptFetch(env, originalUrl, source, job.id, fetchers.transcript), summary: undefined };
      }
      if (!skimmingState(env, preferences).enabled) return;
      const url = eligibleSkimmingUrl(originalUrl, source, env);
      if (!url) return;
      return skimmingProvider(env, fetchers.skimming).extract(url, skimmingContext(db, env, owner, url, job));
    },
    async summarize(input: AIInput, options: { jobId: string; privateSource: boolean; fetcher?: typeof fetch }) {
      const tracked = { provider, disabled, jobId: options.jobId, fetcher: options.fetcher };
      try { return await runTracked(db, owner, input, env, tracked); }
      catch (error) {
        // Only a Free-confirmed Workers AI configuration may replace a failed local provider.
        const replace = !options.privateSource && error instanceof AppError &&
          /^ai_(?:config|key|quota|model|rate|timeout|service)$/.test(error.code) &&
          summary.name !== "cloudflare" && !freeOnly(env) && aiConfiguration(env, "cloudflare", disabled).configured;
        if (!replace) throw error;
        return runTracked(db, owner, input, env, { ...tracked, provider: "cloudflare" });
      }
    },
  };
}
