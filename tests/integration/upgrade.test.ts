import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, expect, it, vi } from "vitest";
import { createApi } from "../../server/api";
import type { Env } from "../../server/config";
import { dueJobs, processJob } from "../../server/processing";
import { utcMonth } from "../../server/providers/skimming-usage";
import { validateArchive } from "../../shared/library-archive";
import { mockAI, result, text } from "../fixtures";

const url = process.env.SUPABASE_URL ?? "";
const enabled = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) &&
  Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.VITE_SUPABASE_PUBLISHABLE_KEY);
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = enabled ? createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options) : null;
const fixtures: string[] = [];
const dispatch = async (_ids: string[]) => {};
const base: Env = { APP_ENV: "development", SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  SUMMARY_PROVIDER: undefined, AI_FREE_ONLY: "false",
  AI_PROVIDER: "openai", OPENAI_API_KEY: "mock", AI_DAILY_LIMIT: "40", SKIMMING_ENABLED: "false" };
const validPage = { origin: "remote", status: "success_full", method: "fixture", quality: "full_article", text } as const;

async function user(login = true) {
  const email = "up-" + randomUUID().slice(0, 12) + "@knowledgehub.test";
  const password = "up-" + randomUUID();
  const inserted = await admin!.auth.admin.createUser({ email, password, email_confirm: true });
  if (inserted.error) throw inserted.error;
  const id = inserted.data.user.id;
  fixtures.push(id);
  const client = createClient(url, process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, options);
  let token = "";
  if (login) {
    const auth = await client.auth.signInWithPassword({ email, password });
    if (auth.error) throw auth.error;
    token = auth.data.session.access_token;
  }
  return { id, token, email, client, password };
}

function apiFor(owner: Awaited<ReturnType<typeof user>>, env: Env, aiFetch: typeof fetch = mockAI, skimmingFetch?: typeof fetch) {
  const api = createApi({ ...env, ALLOWED_EMAIL: owner.email }, { dispatch, aiFetch, skimmingFetch });
  return (path: string, method = "GET", body?: unknown) => api(new Request("http://localhost/api" + path, {
    method, headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}
async function save(api: ReturnType<typeof apiFor>, path: string) {
  const response = await api("/articles", "POST", { url: "https://example.org/" + path });
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(201);
  return body as { id: string; job_id: string };
}
const load = async (api: ReturnType<typeof apiFor>, id: string) => (await api("/articles/" + id)).json();

afterAll(async () => {
  for (const id of fixtures.reverse()) await admin!.auth.admin.deleteUser(id);
});

it.runIf(enabled)("suspends cloud inference until 00 UTC, preserves source, blocks forced early retry and resumes without duplicates", async () => {
  const owner = await user();
  const existing = await admin!.from("ai_quota_windows").select("*").eq("provider", "cloudflare").maybeSingle();
  const run = vi.fn().mockRejectedValueOnce(new Error("AiError: 3036 account limited"))
    .mockImplementation(async () => ({ response: { ...result, source_quality: "full_article" } }));
  const env: Env = { ...base, APP_ENV: "production", AI_PROVIDER: "cloudflare", AI_MODEL: "@cf/openai/gpt-oss-20b",
    CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run } };
  const api = apiFor(owner, env);
  const extract = vi.fn(async () => validPage);
  try {
    if (existing.data) await admin!.from("ai_quota_windows").delete().eq("provider", "cloudflare");
    const first = await save(api, "quota-first");
    const second = await save(api, "quota-second");
    await processJob(first.job_id, env, { extract });
    await processJob(second.job_id, env, { extract });
    expect(run).toHaveBeenCalledTimes(1);
    for (const entry of [first, second]) {
      const article = await load(api, entry.id);
      expect(article).toMatchObject({
        ai_status: "waiting_for_quota", summary: null, job: { status: "waiting_for_quota", attempts: 0 },
        contents: [{ extracted_text: text }],
      });
      expect(new Date(article.job.next_retry_at).getUTCHours()).toBe(0);
      const retried = await (await api("/articles/" + entry.id + "/reprocess", "POST", { mode: "summarize", force: true })).json();
      expect(retried.job_id).toBe(entry.job_id);
    }
    expect(await dueJobs(env, 20, owner.id)).toEqual([]);
    const settings = await (await api("/settings")).json();
    expect(settings).toMatchObject({ provider: "cloudflare", environment: "production", daily_usage: 1, connection_status: "quota",
      ai_overview: { pending_jobs: 2, waiting_jobs: 2 } });
    expect(await admin!.from("usage_buckets").select("kind").eq("user_id", owner.id).then(({ data }) => data?.some((row) => row.kind === "ai"))).toBe(false);
    const expired = new Date(Date.now() - 60_000).toISOString();
    await admin!.from("ai_quota_windows").update({ resume_at: expired }).eq("provider", "cloudflare");
    await admin!.from("processing_jobs").update({ next_retry_at: expired }).eq("id", first.job_id);
    await Promise.all([processJob(first.job_id, env, { extract }), processJob(first.job_id, env, { extract })]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(extract).toHaveBeenCalledTimes(2);
    expect(await load(api, first.id)).toMatchObject({ ai_status: "completed", summary: { provider: "cloudflare", summary_title: result.title, summary_version: 1 } });
  } finally {
    if (existing.data) await admin!.from("ai_quota_windows").upsert(existing.data);
    else await admin!.from("ai_quota_windows").delete().eq("provider", "cloudflare");
  }
});

it.runIf(enabled)("exports, dry-runs and imports a full library with Auth remapping and keeps existing summaries when provider changes", async () => {
  const source = await user();
  const target = await user();
  const api = apiFor(source, base);
  const saved = await save(api, "archive-snapshot");
  const edited = await api("/articles/" + saved.id, "PATCH", {
    user_notes: "Giữ ghi chú gốc", reading_status: "read_later",
    tags: ["Giữ tag gốc"], manual_content: text, manual_kind: "transcript",
  });
  expect(edited.status).toBe(200);
  await processJob(saved.job_id, base, { extract: vi.fn(async () => validPage), aiFetch: mockAI });
  const original = await load(api, saved.id);
  expect(original).toMatchObject({ ai_status: "completed", category: { name: "Lập trình" }, summary: { provider: "openai", source_quality: "transcript" } });

  const response = await api("/export?format=archive");
  expect(response.status).toBe(200);
  const archive = validateArchive(await response.json());
  expect(archive.tables.article_summaries).toHaveLength(1);
  expect(archive.tables.processing_history.length).toBeGreaterThan(0);
  expect(archive.tables.ai_runs[0].provider).toBe("openai");
  expect(JSON.stringify(archive)).not.toContain("mock-token");

  const importArgs = { owner: target.id, owner_email: target.email, archive };
  expect((await target.client.rpc("hub_archive_import", { ...importArgs, dry_run: false })).error).toBeTruthy();
  expect((await admin!.rpc("hub_archive_import", { ...importArgs, owner_email: source.email, dry_run: true })).error?.message).toBe("target_auth_user_mismatch");
  expect((await admin!.rpc("hub_archive_import", { ...importArgs, dry_run: true })).error?.message).toContain("archive_conflict");
  expect((await admin!.from("profiles").select("id").eq("id", target.id).maybeSingle()).data).toBeNull();

  // Emulate an archive from a distinct database without sharing UUIDs with its live source in this test database.
  const portable = structuredClone(archive);
  const rows = Object.values(portable.tables).flat();
  const uuid = new Map(rows.flatMap((row) => typeof row.id === "string" ? [[row.id, randomUUID()]] : []));
  for (const row of rows) for (const key of ["id", "article_id", "tag_id", "category_id", "job_id"]) {
    if (typeof row[key] === "string") row[key] = uuid.get(row[key]) ?? row[key];
  }
  const targetId = uuid.get(saved.id)!;
  const transfer = { ...importArgs, archive: validateArchive(portable) };
  const dry = await admin!.rpc("hub_archive_import", { ...transfer, dry_run: true });
  expect(dry.error).toBeNull();
  expect(dry.data).toMatchObject({ dry_run: true, tables: { articles: { inserted: 1, matched: 0 } } });
  expect((await admin!.from("profiles").select("id").eq("id", target.id).maybeSingle()).data).toBeNull();
  const imported = await admin!.rpc("hub_archive_import", { ...transfer, dry_run: false });
  expect(imported.error).toBeNull();
  expect(imported.data).toMatchObject({ dry_run: false, tables: { articles: { inserted: 1 } } });
  const repeated = await admin!.rpc("hub_archive_import", { ...transfer, dry_run: false });
  expect(repeated.error).toBeNull();
  expect(repeated.data).toMatchObject({ tables: { articles: { inserted: 0, matched: 1 }, article_summaries: { inserted: 0, matched: 1 } } });
  expect((await source.client.from("articles").select("id").eq("id", targetId)).data).toEqual([]);
  expect((await target.client.from("articles").select("id").eq("id", saved.id)).data).toEqual([]);

  const run = vi.fn();
  const cloudEnv: Env = { ...base, APP_ENV: "production", AI_PROVIDER: "cloudflare", CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run } };
  const targetApi = apiFor(target, cloudEnv);
  const detail = await load(targetApi, targetId);
  expect(detail).toMatchObject({
    user_notes: "Giữ ghi chú gốc", reading_status: "read_later", saved_at: original.saved_at, category: { name: "Lập trình" },
    tags: [{ name: "Giữ tag gốc" }], summary: { provider: "openai", short_summary: original.summary.short_summary,
      generated_at: original.summary.generated_at, summary_version: original.summary.summary_version },
  });
  const queued = await (await targetApi("/articles/" + targetId + "/reprocess", "POST", {})).json();
  const extract = vi.fn(async () => validPage);
  await processJob(queued.job_id, cloudEnv, { extract });
  expect(run).not.toHaveBeenCalled();
  expect(extract).not.toHaveBeenCalled();
  expect(await load(targetApi, targetId)).toMatchObject({ ai_status: "completed", summary: detail.summary });
});

it.runIf(enabled)("limits local bulk processing to one active job per article and protects private text in production", async () => {
  const owner = await user();
  const api = apiFor(owner, { ...base, ANTHROPIC_API_KEY: "mock" });
  const entry = await save(api, "old-private");
  await processJob(entry.job_id, base, { extract: async () => ({ origin: "remote", status: "metadata_only", method: "fixture" }) });
  expect((await api("/articles/" + entry.id, "PATCH", { manual_content: text })).status).toBe(200);
  expect((await api("/settings", "PATCH", { ai_provider_override: "anthropic" })).status).toBe(200);
  const statuses = await Promise.all([
    api("/processing/bulk", "POST", { action: "pending" }),
    api("/processing/bulk", "POST", { action: "pending" }),
  ]);
  expect(statuses.map((response) => response.status)).toEqual([202, 202]);
  const queued = await dueJobs(base, 25, owner.id);
  expect(queued).toHaveLength(1);
  const run = vi.fn();
  const production: Env = { ...base, APP_ENV: "production", AI_PROVIDER: "cloudflare", CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run } };
  await processJob(queued[0], production, { extract: vi.fn() });
  expect(run).not.toHaveBeenCalled();
  expect(await load(api, entry.id)).toMatchObject({ ai_status: "needs_input", job: { error_stage: "ai" }, summary: null });
  const restarted = await (await api("/articles/" + entry.id + "/reprocess", "POST", { mode: "summarize" })).json();
  await processJob(restarted.job_id, { ...base, ANTHROPIC_API_KEY: "mock" }, { extract: vi.fn(), aiFetch: mockAI });
  expect(await load(api, entry.id)).toMatchObject({ ai_status: "completed", summary: { provider: "anthropic" } });
});

it.runIf(enabled)("stores Skimming provenance, charges HTTP calls, and never sends its summary to another provider", async () => {
  const owner = await user();
  const env: Env = { ...base, AI_FREE_ONLY: "true", SKIMMING_API_KEY: "mock", SKIMMING_ENABLED: "true",
    SKIMMING_WEBSITE_HOSTS: "example.org", SKIMMING_MONTHLY_REQUEST_BUDGET: "80" };
  const source = "https://example.org/provider-summary";
  const skimmingFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ file_id: "abc-def" }))
    .mockResolvedValueOnce(Response.json({
      answer: JSON.stringify({ ...result, source_quality: "provider_summary", source_readable: true }),
      sources: [{ url: source }],
    }));
  const aiFetch = vi.fn(mockAI);
  const api = apiFor(owner, env, aiFetch, skimmingFetch);
  const saved = await save(api, "provider-summary");
  const extract = vi.fn(async () => ({ origin: "remote", status: "metadata_only", method: "readability", public_url: source } as const));
  await processJob(saved.job_id, env, { extract, skimmingFetch, aiFetch });
  await expect(load(api, saved.id)).resolves.toMatchObject({
    ai_status: "completed", extraction_status: "metadata_only", extraction_method: "skimming_provider_summary",
    summary: { provider: "skimming", source_quality: "provider_summary", source_references: [source] },
  });
  expect(skimmingFetch).toHaveBeenCalledTimes(2);
  expect(aiFetch).not.toHaveBeenCalled();
  expect((await admin!.from("skimming_sources").select("file_id").eq("article_id", saved.id).single()).data?.file_id).toBe("abc-def");
  expect((await admin!.from("skimming_requests").select("operation,status").eq("user_id", owner.id).order("operation")).data)
    .toEqual([{ operation: "chat", status: "ok" }, { operation: "ingest", status: "ok" }]);
  const archive = validateArchive(await (await api("/export?format=archive")).json());
  expect(archive.tables.article_summaries[0].source_references).toEqual([source]);
  expect((await owner.client.from("skimming_sources").select("file_id")).error).toBeTruthy();
  const queued = await (await api("/articles/" + saved.id + "/reprocess", "POST", {})).json();
  await processJob(queued.job_id, env, { extract, skimmingFetch, aiFetch });
  expect(skimmingFetch).toHaveBeenCalledTimes(2);
  expect((await load(api, saved.id)).summary.summary_version).toBe(1);
  expect(await (await api("/settings")).json()).toMatchObject({ automation: {
    free_only: true, skimming: { enabled: true, status: "ok" },
  } });
  expect((await api("/settings", "PATCH", { ai_free_only: false })).status).toBe(403);
});

it.runIf(enabled)("reserves the final Skimming request atomically and keeps unsupported sources without a summary", async () => {
  const owner = await user();
  const env: Env = { ...base, AI_FREE_ONLY: "true", SKIMMING_ENABLED: "true", SKIMMING_API_KEY: "mock" };
  const api = apiFor(owner, env);
  const saved = await save(api, "unsupported");
  const skimmingFetch = vi.fn<typeof fetch>();
  await processJob(saved.job_id, env, { skimmingFetch, extract: async () => ({
    origin: "remote", status: "blocked", method: "access_restricted", error: "Nguồn yêu cầu đăng nhập.",
  }) });
  expect(skimmingFetch).not.toHaveBeenCalled();
  await expect(load(api, saved.id)).resolves.toMatchObject({
    extraction_status: "blocked", ai_status: "needs_input", summary: null,
  });
  const current = await admin!.from("skimming_requests").select("id", { head: true, count: "exact" }).gte("created_at", utcMonth());
  const args = { owner: owner.id, article_uuid: null, job_uuid: null, operation: "ingest", allowance: (current.count ?? 0) + 1 };
  const reserved = await Promise.all([admin!.rpc("hub_skimming_reserve", args), admin!.rpc("hub_skimming_reserve", args)]);
  expect(reserved.every(({ error }) => !error)).toBe(true);
  expect(reserved.filter(({ data }) => data.id)).toHaveLength(1);
  expect(reserved.find(({ data }) => data.reason)?.data).toMatchObject({ reason: "budget" });
});

it.runIf(enabled)("requires consent before sending private text to Workers AI even when the chosen local provider fails", async () => {
  const owner = await user();
  const run = vi.fn(async () => ({ response: { ...result, source_quality: "user_provided" } }));
  const env: Env = { ...base, CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run } };
  const api = apiFor(owner, env);
  const saved = await save(api, "private-free-fallback");
  expect((await api("/articles/" + saved.id, "PATCH", { manual_content: text })).status).toBe(200);
  const aiFetch: typeof fetch = async () => Response.json({ error: { message: "Fixture blocked" } }, { status: 401 });
  await processJob(saved.job_id, env, { extract: vi.fn(), aiFetch });
  expect(run).not.toHaveBeenCalled();
  expect((await load(api, saved.id)).ai_status).toBe("failed");

  await api("/settings", "PATCH", { ai_free_only: true });
  const attempted = await (await api("/articles/" + saved.id + "/reprocess", "POST", { mode: "summarize" })).json();
  await processJob(attempted.job_id, env, { extract: vi.fn(), aiFetch });
  expect(run).not.toHaveBeenCalled();
  expect((await load(api, saved.id)).ai_status).toBe("needs_input");

  const confirmed = await (await api("/articles/" + saved.id + "/reprocess", "POST", { mode: "summarize", force: true })).json();
  await processJob(confirmed.job_id, env, { extract: vi.fn(), aiFetch });
  expect(run).toHaveBeenCalledTimes(1);
  expect((await load(api, saved.id)).summary.provider).toBe("cloudflare");
});

it.runIf(enabled)("saves a TikTok link before reading a public transcript and completes it with Workers AI", async () => {
  const owner = await user();
  const videoId = "7711012962370112820";
  const url = "https://www.tiktok.com/@lap_trinh_vn/video/" + videoId;
  const run = vi.fn(async () => ({ response: { ...result, source_quality: "transcript" } }));
  const env: Env = { ...base, AI_FREE_ONLY: "true", CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run },
    TRANSCRIPTFETCH_API_KEY: "test-key", TRANSCRIPTFETCH_FREE_ACCOUNT: "true" };
  const api = apiFor(owner, env);
  const saved = await api("/articles", "POST", { url });
  expect(saved.status).toBe(201);
  const { id, job_id } = await saved.json();
  await expect(load(api, id)).resolves.toMatchObject({ original_url: url, ai_status: "pending", summary: null });

  const transcriptFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, data: {
    kind: "transcript", platform: "tiktok", video_id: videoId, url, title: "Nguồn video", text, source: "audio",
  } }));
  const extract = vi.fn(async () => ({ status: "metadata_only", method: "tiktok_oembed",
    origin: "remote", tiktok_embed_url: url } as const));
  await processJob(job_id, env, { extract, transcriptFetch });
  await expect(load(api, id)).resolves.toMatchObject({
    ai_status: "completed", extraction_status: "success_partial", extraction_method: "transcriptfetch_audio", content_type: "Video",
    contents: [{ extracted_text: text, source_quality: "transcript" }],
    summary: { provider: "cloudflare", source_quality: "transcript", summary_version: 1 },
  });
  expect(transcriptFetch).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
  const duplicate = await api("/articles", "POST", { url: url + "?web_id=123456" });
  expect(duplicate.status).toBe(200);
  await expect(duplicate.json()).resolves.toMatchObject({ id, duplicate: true });
});
