
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const status = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
const values = Object.fromEntries(Array.from(status.matchAll(/^([A-Z][A-Z0-9_]+)=([^\r\n]*)/gm), ([, name, value]) =>
  [name, value.trim().replace(/^['"]|['"]$/g, "")]));
const url = values.API_URL ?? values.SUPABASE_URL ?? values.PROJECT_URL;
const publishable = values.PUBLISHABLE_KEY ?? values.ANON_KEY;
const service = values.SECRET_KEY ?? values.SERVICE_ROLE_KEY;
if (!url || !publishable || !service || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("Cần biến môi trường từ lệnh supabase status --env của Supabase local.");
}

await mkdir(".artifacts", { recursive: true });
const owner = "owner@knowledgehub.test";
const loginFile = ".artifacts/local-login.txt";
try {
  await readFile(loginFile);
  throw new Error("Tài khoản local đã được cấu hình. Mở .artifacts/local-login.txt để đăng nhập.");
} catch (error) { if (error.code !== "ENOENT") throw error; }
try {
  await readFile(".env");
  throw new Error("Đã có .env. Hãy dùng các giá trị hiện tại hoặc di chuyển tệp trước khi khởi tạo mới.");
} catch (error) { if (error.code !== "ENOENT") throw error; }
const password = randomBytes(24).toString("base64url");
const client = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const result = await client.auth.admin.createUser({ email: owner, password, email_confirm: true });
if (result.error) throw new Error("Không thể tạo tài khoản local: " + result.error.message);
const template = await readFile(".env.example", "utf8");
const local = {
  VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: publishable,
  SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: service, ALLOWED_EMAIL: owner,
};
const env = template.replace(/^([A-Z][A-Z0-9_]+)=$/gm, (line, name) => name in local ? name + "=" + local[name] : line);
await writeFile(".env", env, { mode: 0o600, flag: "wx" });
await writeFile(loginFile, "Email: " + owner + "\nMật khẩu: " + password + "\n", { mode: 0o600, flag: "wx" });
console.log("Đã tạo cấu hình local và tài khoản. Thông tin đăng nhập nằm ở .artifacts/local-login.txt.");
