
import type { Env } from "../../server/config";
import { AppError } from "../../server/errors";

export const netlifyEnv = (): Env => ({
  ...process.env,
  APP_ENV: process.env.NETLIFY_DEV === "true" || process.env.CONTEXT === "dev" ? "development" : "production",
});
export const jobPath = "/internal/jobs/process-background";
const encoder = new TextEncoder();

async function signingKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function dispatchNetlify(ids: string[], env: Env) {
  const secret = env.JOB_SECRET;
  const origin = new URL(env.NETLIFY_JOB_ORIGIN ?? process.env.DEPLOY_URL ?? process.env.URL ?? "");
  if (!secret || secret.length < 32 || (origin.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(origin.hostname))) {
    throw new AppError("job_config", "Chưa cấu hình xác thực job.");
  }
  const body = JSON.stringify({ ids });
  const time = Date.now().toString();
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(time + "." + body)));
  const response = await fetch(new URL(jobPath, origin), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(2200),
    headers: { "content-type": "application/json", "x-job-time": time, "x-job-signature": Buffer.from(signature).toString("hex") }, body,
  });
  if (response.status !== 202) throw new AppError("job_dispatch", "Chưa thể chuyển job sang tiến trình nền.", 502, true);
}

export async function verifiedJobBody(request: Request, secret?: string) {
  const time = request.headers.get("x-job-time") ?? "";
  const signature = request.headers.get("x-job-signature") ?? "";
  if (request.method !== "POST" || !secret || secret.length < 32 || !/^\d{13}$/.test(time) ||
      Math.abs(Date.now() - Number(time)) > 60_000 || !/^[a-f0-9]{64}$/.test(signature) ||
      Number(request.headers.get("content-length")) > 4000 || !request.body) {
    return null;
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 4000) return null;
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    void reader.cancel().catch(() => {});
  }
  if (await crypto.subtle.verify("HMAC", await signingKey(secret), Buffer.from(signature, "hex"), encoder.encode(time + "." + body))) {
    return body;
  }
  return null;
}
