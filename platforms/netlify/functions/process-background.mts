
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { concurrency } from "../../../server/config";
import { extractWithNode } from "../../../server/extraction/node-transport";
import { processJob } from "../../../server/processing";
import { netlifyEnv, verifiedJobBody } from "../runtime";

export const config: Config = {
  path: "/internal/jobs/process-background",
  background: true, method: "POST", rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ["ip"] },
};
const payload = z.object({ ids: z.array(z.uuid()).min(1).max(50) }).strict();

export default async function handler(request: Request) {
  const env = netlifyEnv();
  const body = await verifiedJobBody(request, env.JOB_SECRET);
  if (!body) return;
  let data: unknown;
  try { data = JSON.parse(body); } catch { return; }
  const result = payload.safeParse(data);
  if (!result.success) return;
  const width = concurrency(env);
  // Large batches are drained by the scheduled dispatcher to keep each invocation bounded.
  const jobs = result.data.ids.slice(0, width * 3);
  for (let offset = 0; offset < jobs.length; offset += width) {
    const batch = await Promise.allSettled(jobs.slice(offset, offset + width).map((id) => processJob(id, env, { extract: extractWithNode })));
    if (batch.some((item) => item.status === "rejected")) throw new Error("Background processing could not complete.");
  }
}
