
import { createClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import { errorSchema } from "../../shared/contracts";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

function browserClient() {
  if (!url || !key || key.startsWith("sb_secret_")) return null;
  if (key.includes(".")) {
    try {
      const payload = JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload.role !== "anon") return null;
    } catch { return null; }
  }
  try { return createClient(url, key); } catch { return null; }
}

export const supabase = browserClient();
export const configurationMessage = "Hãy cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY trong .env, rồi khởi động lại.";

export class RequestError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(path: string, schema: ZodType<T>, options: RequestInit = {}) {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new RequestError("Vui lòng đăng nhập lại.", 401);
  const headers = new Headers(options.headers);
  headers.set("authorization", "Bearer " + token);
  if (options.body && !(options.body instanceof FormData)) headers.set("content-type", "application/json");
  const response = await fetch("/api" + path, { ...options, headers, signal: options.signal ?? AbortSignal.timeout(55_000) });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = errorSchema.safeParse(value);
    throw new RequestError(parsed.success ? parsed.data.error.message : "Không kết nối được với máy chủ.", response.status);
  }
  return schema.parse(value);
}

export const withJson = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
