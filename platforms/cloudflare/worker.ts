
import type { ExportedHandler, Fetcher, Queue } from "@cloudflare/workers-types";
import { z } from "zod";
import { createApi, shareRedirect } from "../../server/api";
import type { Env } from "../../server/config";
import { AppError } from "../../server/errors";
import { extractionSchema, officialMetadata } from "../../server/extraction/extract";
import type { Extract } from "../../server/extraction/extract";
import { safeUrl } from "../../server/extraction/urls";
import { dueJobs, processJob } from "../../server/processing";

interface WorkerEnv extends Env {
  ASSETS: Fetcher;
  JOBS: Queue<{ id: string }>;
}

export function edgeExtractor(env: Env): Extract {
  return async (url) => {
    if (!env.EXTRACTION_RELAY_URL || !env.EXTRACTION_RELAY_SECRET || env.EXTRACTION_RELAY_SECRET.length < 32) {
      return (await officialMetadata(url)) ?? {
        status: "needs_input", origin: "remote", method: "edge_manual",
        error: "Máy chủ chưa cấu hình relay trích xuất HTML. Hãy dán nội dung để AI xử lý.",
      };
    }
    const endpoint = safeUrl(env.EXTRACTION_RELAY_URL);
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(16_000),
      headers: { "content-type": "application/json", authorization: "Bearer " + env.EXTRACTION_RELAY_SECRET },
      body: JSON.stringify({ url }),
    });
    if (!response.ok) {
      const issue = z.object({ code: z.string().max(80), error: z.string().max(500) })
        .safeParse(await response.json().catch(() => null));
      const retry = response.status >= 500 || response.status === 429;
      throw new AppError(issue.success ? issue.data.code : "source_relay",
        issue.success ? issue.data.error : "Relay không thể tải nguồn.", 502, retry);
    }
    return extractionSchema.parse(await response.json());
  };
}

const worker: ExportedHandler<WorkerEnv, { id: string }> = {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/share") return shareRedirect(request as unknown as Request) as never;
    if (path.startsWith("/api/")) {
      const api = createApi(env, { dispatch: async (ids) => { await env.JOBS.sendBatch(ids.map((id) => ({ body: { id } }))); } });
      return await api(request as unknown as Request) as never;
    }
    const response = await env.ASSETS.fetch(request);
    const secured = new Response(response.body as unknown as ReadableStream, response as unknown as Response);
    secured.headers.set("X-Content-Type-Options", "nosniff");
    secured.headers.set("X-Frame-Options", "DENY");
    secured.headers.set("Referrer-Policy", "no-referrer");
    return secured as never;
  },
  async queue(batch, env) {
    const extract = edgeExtractor(env);
    await Promise.all(batch.messages.map(async (message) => {
      const id = z.uuid().safeParse(message.body?.id);
      if (!id.success) { message.ack(); return; }
      try {
        await processJob(id.data, env, { extract });
        message.ack();
      } catch {
        message.retry({ delaySeconds: 60 });
      }
    }));
  },
  async scheduled(_event, env) {
    const ids = await dueJobs(env);
    if (ids.length) await env.JOBS.sendBatch(ids.map((id) => ({ body: { id } })));
  },
};

export default worker;
