
import { createClient } from "@supabase/supabase-js";
import type { Env } from "./config";
import { AppError } from "./errors";

export function database(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError("database_config", "Chưa cấu hình Supabase trên máy chủ.", 503);
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, options) => fetch(input, { ...options, signal: options?.signal ?? AbortSignal.timeout(8000) }) },
  });
}
export type Database = ReturnType<typeof database>;

function databaseError(code: string, message: string) {
  if (code === "23505") return new AppError("conflict", "Tên danh mục đã tồn tại.", 409);
  if (code === "23503") return new AppError("category_conflict", "Danh mục không hợp lệ hoặc đang được bài viết sử dụng.", 409);
  if (code === "22023") return new AppError("invalid_category", "Vui lòng nhập danh mục hợp lệ.");
  if (code === "40P01" || code === "40001") return new AppError("write_conflict", "Dữ liệu vừa thay đổi. Vui lòng thử lại.", 409, true);
  if (code === "PGRST202" || code === "42P01") return new AppError("database_schema", "Cần áp dụng migration cho Supabase.", 503);
  if (code || message) return new AppError("database_error", "Không thể truy cập dữ liệu. Vui lòng thử lại.", 503, true);
  return new AppError("database_error", "Không thể đọc phản hồi từ cơ sở dữ liệu.", 503, true);
}

export function checked<T>(result: { data: T; error: { code: string; message: string } | null }) {
  if (result.error) throw databaseError(result.error.code, result.error.message);
  return result.data;
}

export async function rpc<T>(db: Database, name: string, parameters: Record<string, unknown>): Promise<T> {
  return checked(await db.rpc(name, parameters)) as T;
}

export async function authenticate(request: Request, env: Env, db: Database) {
  const auth = request.headers.get("authorization");
  if (!auth || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/i.test(auth) || auth.length > 7000) {
    throw new AppError("unauthorized", "Vui lòng đăng nhập.", 401);
  }
  const { data, error } = await db.auth.getUser(auth.slice(7));
  if (error && (!error.status || error.status >= 500)) {
    throw new AppError("auth_unavailable", "Dịch vụ đăng nhập tạm thời không khả dụng.", 503);
  }
  if (error || !data.user?.email) throw new AppError("unauthorized", "Phiên đăng nhập hết hạn hoặc không hợp lệ.", 401);
  const allowed = env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (!allowed) throw new AppError("access_config", "Chưa cấu hình địa chỉ email được phép truy cập.", 503);
  if (data.user.email.toLowerCase() !== allowed) throw new AppError("forbidden", "Email này chưa được cấp quyền vào thư viện.", 403);
  const user = { id: data.user.id, email: data.user.email };
  await rpc(db, "hub_init", { owner: user.id, email_address: user.email.toLowerCase() });
  return user;
}

export async function consume(db: Database, owner: string, bucket: string, allowance: number, daily = false) {
  if (!await rpc<boolean>(db, "hub_meter", { owner, bucket, allowance, daily })) {
    throw new AppError(daily ? "daily_limit" : "rate_limit",
      daily ? "Đã đạt giới hạn AI hôm nay (UTC). Bạn có thể thử lại vào ngày mai." : "Quá nhiều thao tác. Vui lòng thử lại sau một phút.", 429);
  }
}
