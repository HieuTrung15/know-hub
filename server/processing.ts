
import { z } from "zod";
import { articleSchema, processingModes } from "../shared/contracts";
import type { Article } from "../shared/contracts";
import { sufficientText, urlMayGrantAccess } from "../shared/content";
import type { Extract, ExtractionResult } from "./extraction/extract";
import { sourceQualities } from "./extraction/extract";
import { QuotaWait } from "./ai/usage";
import { appEnvironment, concurrency } from "./config";
import type { Env } from "./config";
import { database, rpc } from "./db";
import { AppError } from "./errors";
import { providerOrchestrator, readProviderPreferences } from "./providers/orchestrator";
import { SkimmingRate } from "./providers/skimming";

export interface ProcessingDependencies {
  extract: Extract;
  aiFetch?: typeof fetch;
  skimmingFetch?: typeof fetch;
  transcriptFetch?: typeof fetch;
}

const maxAttempts = 4;
const claimSchema = z.object({
  job: z.object({
    id: z.uuid(), user_id: z.uuid(), lease_id: z.uuid(), attempts: z.number(), force_ai: z.boolean(),
    mode: z.enum(processingModes).default("auto"), error_stage: z.enum(["extraction", "ai"]).nullable().default(null),
  }),
  article: articleSchema,
  categories: z.array(z.string()),
}).nullable();

export async function dueJobs(env: Env, limit = 15, owner?: string) {
  return rpc<string[]>(database(env), "hub_due", { batch_size: limit, owner_filter: owner ?? null });
}

export function backoff(attempt: number) {
  return Math.min(1800, 60 * 2 ** Math.max(0, attempt - 1));
}

async function contentHash(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim().normalize("NFC")));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

type SavedContent = NonNullable<Article["contents"]>[number];

function savedSource(entry: SavedContent | undefined): ExtractionResult | undefined {
  if (!entry?.extracted_text || !sufficientText(entry.extracted_text)) return;
  const quality = z.enum(sourceQualities).safeParse(entry.source_quality);
  if (!quality.success && entry.content_origin !== "manual") return;
  return {
    origin: entry.content_origin, method: entry.extraction_method, quality: quality.success ? quality.data : "user_provided",
    status: entry.source_quality === "full_article" ? "success_full" : "success_partial", text: entry.extracted_text,
  };
}

export async function processJob(id: string, env: Env, dependencies: ProcessingDependencies) {
  const db = database(env);
  const claim = claimSchema.parse(await rpc(db, "hub_claim", { job_uuid: id, concurrency: concurrency(env), max_attempts: maxAttempts }));
  if (!claim) return;
  const { job, article, categories } = claim;
  const args = { job_uuid: job.id, lease: job.lease_id };
  const manual = article.contents?.find((entry) => entry.content_origin === "manual");
  const manualVersion = manual?.extracted_at ?? null;
  const savedManual = savedSource(manual);
  const savedRemote = savedSource(article.contents?.find((entry) => entry.content_origin === "remote"));
  const finish = (result: Record<string, unknown>) => rpc(db, "hub_finish", { ...args, result: { ...result, manual_version: manualVersion } });
  const checkpoint = async (result: ExtractionResult) => rpc<boolean>(db, "hub_checkpoint", {
    ...args, result: { ...result, hash: result.text ? await contentHash(result.text) : undefined, manual_version: manualVersion },
  });
  let stage: "extraction" | "ai" = "extraction";

  try {
    const hasSummary = Boolean(article.summary?.short_summary.trim());
    if (hasSummary && !job.force_ai && job.mode !== "extract") {
      await finish({ status: "completed" });
      return;
    }
    const reuseAfterAI = job.error_stage === "ai" && savedRemote;
    let remote: ExtractionResult | undefined;
    if (job.mode === "summarize" || reuseAfterAI) remote = savedRemote;
    else if (job.mode === "extract" || !savedManual) {
      let problem: AppError | undefined;
      try { remote = await dependencies.extract(article.canonical_url); }
      catch (error) {
        problem = error instanceof AppError ? error : new AppError("source_network", "Không tải được nguồn.", 502, true);
        remote = { origin: "remote", method: problem.code, status: "failed", error: problem.message };
      }
      if (!await checkpoint(remote)) return;
      if (problem?.retryable) throw problem;
    }

    if (hasSummary && !job.force_ai) {
      await finish({ status: "completed" });
      return;
    }
    const preferences = await readProviderPreferences(db, job.user_id);
    const orchestrator = providerOrchestrator(db, env, preferences, job.user_id);
    if (!savedManual && remote && job.mode !== "summarize" && !sufficientText(remote.text) && !article.summary?.is_user_edited &&
        ![article.original_url, article.extracted_canonical_url].some(urlMayGrantAccess)) {
      try {
        const fallback = await orchestrator.extractFallback(article.canonical_url, remote,
          { id: job.id, articleId: article.id }, { skimming: dependencies.skimmingFetch, transcript: dependencies.transcriptFetch });
        if (fallback?.summary) {
          if (!await checkpoint({ ...remote, method: "skimming_provider_summary", error: undefined })) return;
          await finish({ ...fallback.summary, status: "completed" });
          return;
        }
        if (fallback?.source) {
          remote = { ...remote, ...fallback.source, title: fallback.source.title ?? remote.title, author: fallback.source.author ?? remote.author, error: undefined };
          if (!await checkpoint(remote)) return;
        }
      } catch (error) {
        if (!(error instanceof AppError) || error instanceof QuotaWait || error.retryable) throw error;
        await finish({ status: "needs_input", stage, error: error.message });
        return;
      }
    }
    const source = savedManual ?? remote;
    if (!source?.text || !source.quality || !sufficientText(source.text)) {
      await finish({ status: "needs_input", stage, error: source?.error ?? "Hãy dán thêm nội dung hoặc bản chép lời để AI xử lý." });
      return;
    }
    if (source.origin === "manual" && !await checkpoint(source)) return;

    stage = "ai";
    const privateSource = source.origin === "manual" ||
      [article.original_url, article.extracted_canonical_url, remote?.canonical_url].some(urlMayGrantAccess);
    if (privateSource && orchestrator.summary.name === "cloudflare" &&
        (!job.force_ai || (appEnvironment(env) === "production" && env.AI_ALLOW_USER_CONTENT_IN_PRODUCTION !== "true"))) {
      await finish({ status: "needs_input", stage, error: "Cần xác nhận trước khi gửi nội dung có thể riêng tư cho Workers AI. Trên production, máy chủ cũng cần cho phép nội dung này." });
      return;
    }
    const hash = await contentHash(source.text);
    const result = await orchestrator.summarize({
      content: source.text, quality: source.quality, title: remote?.title ?? article.title,
      author: remote?.author ?? article.author ?? undefined, categories,
    }, { jobId: job.id, privateSource, fetcher: dependencies.aiFetch });
    await finish({ ...result, hash, status: "completed" });
  } catch (error) {
    if (error instanceof QuotaWait) {
      await finish({ status: "waiting_for_quota", stage, error: error.message, resume_at: error.resumeAt });
      return;
    }
    const problem = error instanceof AppError ? error : new AppError("processing_error", "Không thể hoàn tất xử lý nội dung.", 502, true);
    const retry = problem.retryable && job.attempts < maxAttempts;
    await finish({ status: retry ? "retrying" : "failed", stage, error: problem.message, delay: backoff(job.attempts),
      resume_at: retry && problem instanceof SkimmingRate ? problem.resumeAt : undefined });
  }
}
