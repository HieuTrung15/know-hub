
import { createServer } from "node:http";
import { createApi, shareRedirect } from "../server/api";
import { concurrency } from "../server/config";
import type { Env } from "../server/config";
import { checked, database } from "../server/db";
import { extractWithNode } from "../server/extraction/node-transport";
import { dueJobs, processJob } from "../server/processing";
import type { ProcessingDependencies } from "../server/processing";

try { process.loadEnvFile(process.env.HUB_ENV_FILE ?? ".env"); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

export function startLocal(env: Env, port: number, dependencies: ProcessingDependencies = { extract: extractWithNode }) {
  const width = concurrency(env);
  const complete = async (ids: string[]) => {
    const batch = await Promise.allSettled(ids.map((id) => processJob(id, env, dependencies)));
    if (batch.some((item) => item.status === "rejected")) console.error("Một job local đang chờ khôi phục.");
  };
  let active = false;
  const email = env.ALLOWED_EMAIL?.trim().toLowerCase();
  async function tick() {
    if (active || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !email) return;
    active = true;
    try {
      const owner = checked(await database(env).from("profiles").select("id").eq("email", email).maybeSingle());
      if (owner) await complete(await dueJobs(env, width, owner.id));
    } catch { console.error("Worker local chưa kết nối được Supabase."); }
    finally { active = false; }
  }
  const timer = setInterval(tick, 1500);
  const handler = createApi(env, { dispatch: async () => {}, aiFetch: dependencies.aiFetch, skimmingFetch: dependencies.skimmingFetch });
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(key, value);
        if (Array.isArray(value)) for (const item of value) headers.append(key, item);
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1:" + port);
      const method = req.method ?? "GET";
      const body = ["GET", "HEAD"].includes(method) ? undefined : req as unknown as ReadableStream;
      const request = new Request(url, { method, headers, body, duplex: "half" } as RequestInit);
      const response = url.pathname === "/share" ? shareRedirect(request) : await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end("Local API error");
    }
  });
  server.on("close", () => clearInterval(timer));
  server.listen(port, "127.0.0.1", () => console.log("Local API http://127.0.0.1:" + port));
  return server;
}

if (!process.env.HUB_LOCAL_IMPORT) startLocal(process.env as Env, Number(process.env.HUB_API_PORT ?? 8788));
