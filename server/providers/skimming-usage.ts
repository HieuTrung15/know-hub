import { QuotaWait } from "../ai/usage";
import { boundedInteger } from "../config";
import type { Env } from "../config";
import { checked, rpc } from "../db";
import type { Database } from "../db";
import { AppError } from "../errors";
import { SkimmingRate } from "./skimming";
import type { ContentRequestContext, SkimmingOperation } from "./skimming";

export const skimmingBudget = (env: Env) => boundedInteger(env.SKIMMING_MONTHLY_REQUEST_BUDGET, 80, 1, 1000);
export function utcMonth(offset = 0, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString();
}

type JobRef = { id: string; articleId: string };
type Reservation = { id?: string; resume_at?: string; reason?: "budget" | "provider" };

export function skimmingContext(db: Database, env: Env, owner: string, url: string, job?: JobRef): ContentRequestContext {
  return {
    async cached() {
      if (!job) return null;
      const cache = checked(await db.from("skimming_sources").select("file_id").eq("article_id", job.articleId)
        .eq("user_id", owner).eq("source_url", url).maybeSingle());
      return cache?.file_id ?? null;
    },
    async save(fileId) {
      if (!job) return;
      checked(await db.from("skimming_sources").upsert({
        article_id: job.articleId, user_id: owner, source_url: url, file_id: fileId,
      }, { onConflict: "article_id" }));
    },
    async request<T>(operation: SkimmingOperation, action: () => Promise<T>) {
      const limit = await rpc<Reservation>(db, "hub_skimming_reserve", {
        owner, article_uuid: job?.articleId ?? null, job_uuid: job?.id ?? null, operation, allowance: skimmingBudget(env),
      });
      if (!limit.id) throw new QuotaWait(limit.resume_at ?? utcMonth(1), limit.reason === "budget"
        ? "Đã đạt ngân sách Skimming AI trong tháng của ứng dụng."
        : "Skimming AI đang chờ hạn mức hoặc hết thời gian giới hạn tốc độ.");
      const id = limit.id;
      async function record(status: "ok" | "error", error?: AppError) {
        try {
          await db.from("skimming_requests").update({ status, error_code: error?.code ?? null }).eq("id", id).eq("user_id", owner);
        } catch { /* A reserved request always counts even when the response cannot be recorded. */ }
      }
      try {
        const data = await action();
        await record("ok");
        return data;
      } catch (error) {
        const problem = error instanceof AppError ? error : new AppError("skimming_unavailable", "Skimming AI tạm thời gián đoạn.", 502, true);
        await record("error", problem);
        const cooldown = problem instanceof SkimmingRate ? problem.resumeAt : problem.code === "skimming_quota" ? utcMonth(1) : undefined;
        if (cooldown) {
          try { await rpc(db, "hub_skimming_pause", { resume: cooldown }); } catch { /* The current job still honors its wait time. */ }
          if (!(problem instanceof SkimmingRate)) throw new QuotaWait(cooldown, problem.message);
          throw problem;
        }
        if (job && operation === "chat" && problem.code === "skimming_unsupported") {
          await db.from("skimming_sources").delete().eq("article_id", job.articleId).eq("user_id", owner).eq("source_url", url);
        }
        throw problem;
      }
    },
  };
}
