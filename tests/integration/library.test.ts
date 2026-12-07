
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApi } from "../../server/api";
import type { Env } from "../../server/config";
import { AppError } from "../../server/errors";
import { dueJobs, processJob } from "../../server/processing";
import { mockAI, text } from "../fixtures";

const url = process.env.SUPABASE_URL ?? "";
const enabled = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) &&
  Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.VITE_SUPABASE_PUBLISHABLE_KEY);
const email = "test-" + randomUUID().slice(0, 8) + "@knowledgehub.test";
const secondEmail = "second-" + randomUUID().slice(0, 8) + "@knowledgehub.test";
const password = "test-password-" + randomUUID();
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const env: Env = {
  APP_ENV: "development", SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  ALLOWED_EMAIL: email, OPENAI_API_KEY: "fake", AI_PROVIDER: "openai", AI_DAILY_LIMIT: "40",
};
const dispatch = vi.fn(async (ids: string[]) => { expect(ids.length).toBeGreaterThan(0); });
const mock = vi.fn(mockAI);
const extract = vi.fn(async () => ({
  origin: "remote" as const, status: "success_full" as const, method: "readability", title: "Điều dưỡng và ghi chú",
  text, quality: "full_article" as const, author: "Nguyễn Minh",
}));
const api = createApi(env, { dispatch, aiFetch: mock });
let firstId = "";
let secondId = "";
let firstToken = "";
let secondToken = "";

const admin = enabled ? createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options) : null;
const first = enabled ? createClient(url, process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, options) : null;
const second = enabled ? createClient(url, process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, options) : null;

function request(path: string, method = "GET", body?: unknown, token = firstToken, handler = api) {
  return handler(new Request("http://localhost/api" + path, {
    method, headers: { authorization: token ? "Bearer " + token : "", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

describe.runIf(enabled)("local Supabase Auth, SQL transactions and job worker", () => {
  beforeAll(async () => {
    for (const account of [{ email, client: first! }, { email: secondEmail, client: second! }]) {
      const user = await admin!.auth.admin.createUser({ email: account.email, password, email_confirm: true });
      if (user.error) throw user.error;
      if (account.email === email) firstId = user.data.user.id;
      else secondId = user.data.user.id;
      const session = await account.client.auth.signInWithPassword({ email: account.email, password });
      if (session.error) throw session.error;
      if (account.email === email) firstToken = session.data.session.access_token;
      else secondToken = session.data.session.access_token;
    }
  });
  afterAll(async () => {
    if (firstId) await admin!.auth.admin.deleteUser(firstId);
    if (secondId) await admin!.auth.admin.deleteUser(secondId);
  });

  it("saves immediately, deduplicates concurrent requests and protects data with RLS", async () => {
    expect((await request("/articles", "GET", undefined, "")).status).toBe(401);
    expect((await request("/articles", "GET", undefined, secondToken)).status).toBe(403);
    const link = "https://example.org/concurrent?id=7";
    const responses = await Promise.all([
      request("/articles", "POST", { url: link + "&utm_source=feed" }),
      request("/articles", "POST", { url: link }),
    ]);
    const items = await Promise.all(responses.map(async (res) => {
      const result = await res.json();
      expect([200, 201], JSON.stringify(result)).toContain(res.status);
      return result;
    }));
    expect(items[0].id).toBe(items[1].id);
    expect(items.filter((item) => item.duplicate)).toHaveLength(1);
    const saved = items.find((item) => item.job_id);
    expect(await dueJobs(env)).toContain(saved.job_id);
    expect(extract).not.toHaveBeenCalled();

    const profileRead = await second!.from("articles").select("id").eq("id", saved.id);
    expect(profileRead.error).toBeNull();
    expect(profileRead.data).toEqual([]);
    expect((await first!.from("articles").update({ title: "Direct edit" }).eq("id", saved.id)).error).toBeTruthy();
    expect((await second!.rpc("hub_detail", { owner: firstId, entry_id: saved.id })).error).toBeTruthy();
    const secondApi = createApi({ ...env, ALLOWED_EMAIL: secondEmail }, { dispatch });
    expect((await request("/articles/" + saved.id, "GET", undefined, secondToken, secondApi)).status).toBe(404);

    await Promise.all([processJob(saved.job_id, env, { extract, aiFetch: mock }), processJob(saved.job_id, env, { extract, aiFetch: mock })]);
    const detail = await (await request("/articles/" + saved.id)).json();
    expect(detail).toMatchObject({ ai_status: "completed", extraction_status: "success_full", reading_status: "summarized", job: { attempts: 1 } });
    expect(detail.summary).toMatchObject({ output_tokens: 60, source_quality: "full_article" });

    const reprocess = await (await request("/articles/" + saved.id + "/reprocess", "POST", {})).json();
    await processJob(reprocess.job_id, env, { extract, aiFetch: mock });
    expect(mock).toHaveBeenCalledTimes(1);
    const edited = await request("/articles/" + saved.id, "PATCH", { user_notes: "Muốn xem lại về trí nhớ.", short_summary: "Tóm tắt do tôi sửa.", title: "Điều dưỡng", tags: ["#Ví dụ", "ví DỤ"], reading_status: "read_later" });
    expect(await edited.json()).toMatchObject({ tags: [{ normalized_name: "vídụ" }], reading_status: "read_later" });
    const forced = await (await request("/articles/" + saved.id + "/reprocess", "POST", { force: true })).json();
    await processJob(forced.job_id, env, { extract, aiFetch: mock });
    const preserved = await (await request("/articles/" + saved.id)).json();
    expect(preserved).toMatchObject({ title: "Điều dưỡng", summary: { short_summary: "Tóm tắt do tôi sửa.", is_user_edited: true }, reading_status: "read_later", tags: [{ normalized_name: "vídụ" }] });
    for (const keyword of ["điều dưỡng", "dieu duong", "tri nho", "nguyen minh", "vi du"]) {
      const search = await request("/search?q=" + encodeURIComponent(keyword) + "&reading_status=read_later");
      expect(await search.json(), keyword).toMatchObject({ total: 1, items: [{ id: saved.id }] });
    }
    const dump = await request("/export");
    expect(dump.headers.get("Content-Disposition")).toContain("knowledge-hub.json");
    expect(await dump.json()).toMatchObject({ articles: [{ id: saved.id }] });
  });

  it("handles missing AI and retryable errors without losing the link", async () => {
    const result = await request("/articles/bulk", "POST", { urls: ["https://example.org/no-key", "http://example.org/invalid", "https://example.org/retry"] });
    const payload = await result.json();
    expect(payload.invalid).toHaveLength(1);
    const missing = payload.items.find((item: { url: string }) => item.url.endsWith("/no-key"));
    const temporary = payload.items.find((item: { url: string }) => item.url.endsWith("/retry"));
    const configuredWithoutKey: Env = { ...env, OPENAI_API_KEY: "" };
    await processJob(missing.job_id, configuredWithoutKey, { extract });
    const detail = await (await request("/articles/" + missing.id)).json();
    expect(detail).toMatchObject({ original_url: "https://example.org/no-key", extraction_status: "success_full", ai_status: "failed", summary: null });
    await processJob(temporary.job_id, env, { extract: async () => { throw new AppError("network", "Lỗi tạm thời.", 502, true); } });
    const waiting = await (await request("/articles/" + temporary.id + "/status")).json();
    expect(waiting).toMatchObject({ ai_status: "retrying", job: { attempts: 1, last_error: "Lỗi tạm thời." } });
    expect(await dueJobs(env)).not.toContain(temporary.job_id);
    const updated = await request("/articles/" + missing.id, "PATCH", { manual_content: text, manual_kind: "transcript" });
    expect(updated.status).toBe(200);
    const retry = await (await request("/articles/" + missing.id + "/reprocess", "POST", {})).json();
    await processJob(retry.job_id, env, { extract, aiFetch: mock });
    expect(await (await request("/articles/" + missing.id)).json()).toMatchObject({ ai_status: "completed", source_quality: "transcript", summary: { source_quality: "transcript" } });
  });

  it("validates ownership, category rename, move, merge and deletion", async () => {
    const source = await (await request("/categories", "POST", { name: "Ghi chép" })).json();
    const target = await (await request("/categories", "POST", { name: "Tri thức" })).json();
    expect((await request("/categories", "POST", { name: "Tri thuc" })).status).toBe(409);
    const original = await (await request("/articles", "POST", { url: "https://example.org/categories" })).json();
    expect((await request("/articles/" + original.id, "PATCH", { category_id: source.id })).status).toBe(200);
    expect((await request("/categories/" + source.id, "DELETE")).status).toBe(409);
    expect((await request("/categories/" + source.id, "PATCH", { name: "Ghi nhanh" })).status).toBe(200);
    expect((await (await request("/search?q=ghi+nhanh")).json()).total).toBe(1);
    expect((await request("/categories/" + source.id, "PATCH", { target_id: target.id })).status).toBe(200);
    expect(await (await request("/articles/" + original.id)).json()).toMatchObject({ category: { id: target.id } });
    expect((await request("/articles/" + original.id, "DELETE")).status).toBe(200);
    expect((await request("/categories/" + target.id, "DELETE")).status).toBe(200);
  });
});
