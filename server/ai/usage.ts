
import type { Database } from "../db";
import { checked, consume } from "../db";
import type { Env } from "../config";
import { dailyLimit } from "../config";
import { AppError } from "../errors";
import { quotaMessage } from "./cloudflare";
import { aiConfiguration, analyzeContent } from "./service";
import type { AIInput, LocalProvider } from "./service";

export function utcMidnight(dayOffset = 0, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset)).toISOString();
}

export async function activeQuota(db: Database, provider: string) {
  const record = checked(await db.from("ai_quota_windows").select("resume_at").eq("provider", provider)
    .gt("resume_at", new Date().toISOString()).maybeSingle());
  return record?.resume_at as string | undefined;
}

export class QuotaWait extends AppError {
  constructor(public resumeAt: string, message: string) { super("ai_quota_wait", message, 429); }
}

export const usageBucket = (name: string | null) => name === "cloudflare" ? "ai:cloudflare" : "ai";

export async function runTracked(
  db: Database, owner: string, input: AIInput, env: Env, options: {
    provider?: LocalProvider | null;
    disabled?: readonly LocalProvider[];
    fetcher?: typeof fetch;
    jobId?: string;
  } = {},
) {
  const config = aiConfiguration(env, options.provider, options.disabled);
  if (!config.name || !config.configured) throw new AppError("ai_config", "Chưa cấu hình nhà cung cấp AI được phép trên máy chủ.", 503);
  const cloudflare = config.name === "cloudflare";
  if (cloudflare) {
    const until = await activeQuota(db, config.name);
    if (until) throw new QuotaWait(until, quotaMessage);
  }
  try { await consume(db, owner, usageBucket(config.name), dailyLimit(env), true); }
  catch (error) {
    if (cloudflare && error instanceof AppError && error.code === "daily_limit") {
      throw new QuotaWait(utcMidnight(1), "Đã đạt giới hạn xử lý mỗi ngày của ứng dụng. Bài sẽ tiếp tục sau 00:00 UTC.");
    }
    throw error;
  }
  const start = Date.now();
  const base = {
    user_id: owner, job_id: options.jobId ?? null, provider: config.name,
    requested_model: config.model, kind: options.jobId ? "job" : "test",
  };
  async function record(fields: Record<string, unknown>) {
    // The durable daily meter was reserved before inference. Telemetry failure must not trigger duplicate inference.
    try { await db.from("ai_runs").insert({ ...base, model: config.model, elapsed_ms: Date.now() - start, ...fields }); } catch { /* Best-effort request metrics. */ }
  }
  let result: Awaited<ReturnType<typeof analyzeContent>>;
  try { result = await analyzeContent(input, env, options.fetcher, options.provider, options.disabled); }
  catch (error) {
    const problem = error instanceof AppError ? error : new AppError("ai_service", "Dịch vụ AI tạm thời không khả dụng.", 502, true);
    const quota = cloudflare && problem.code === "ai_quota_wait";
    if (quota) {
      const until = utcMidnight(1);
      try { await db.from("ai_quota_windows").upsert({ provider: config.name, resume_at: until }); } catch { /* Keep the job's own cooldown. */ }
      await record({ status: "quota", error_code: problem.code });
      throw new QuotaWait(until, problem.message);
    }
    await record({ status: "error", error_code: problem.code });
    throw problem;
  }
  await record({ status: "ok", model: result.model, input_tokens: result.input_tokens ?? null, output_tokens: result.output_tokens ?? null });
  return result;
}
