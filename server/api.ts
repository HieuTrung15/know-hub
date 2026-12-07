
import { z } from "zod";
import {
  articleEditSchema, articleListSchema, articleSchema, bulkResultSchema, bulkSchema, captureResultSchema, captureSchema, categoriesSchema,
  aiOverviewSchema, bulkProcessingSchema, categoryEditSchema, categoryNameSchema, listSchema,
  reprocessSchema, savedItemSchema, saveSchema, settingsPatchSchema, sorts, tagSchema,
} from "../shared/contracts";
import type { SavedItem } from "../shared/contracts";
import { captureUrl, sufficientText } from "../shared/content";
import { aiConfiguration, connectionSample, localProviders, summaryProviders } from "./ai/service";
import { activeQuota, runTracked, usageBucket, utcMidnight } from "./ai/usage";
import { readMedia, transcriptionEnabled, transcribeMedia } from "./ai/transcription";
import { appEnvironment, dailyLimit, freeOnly } from "./config";
import type { Env } from "./config";
import { authenticate, checked, consume, database, rpc } from "./db";
import { AppError, readJson } from "./errors";
import { normalizeUrl } from "./extraction/urls";
import { dueJobs } from "./processing";
import { contentPriority, environmentForUser, preferenceColumns, providerPreferences, skimmingState } from "./providers/orchestrator";
import { skimmingProvider } from "./providers/skimming";
import { skimmingBudget, skimmingContext, utcMonth } from "./providers/skimming-usage";
import { transcriptFetchEnabled } from "./providers/transcriptfetch";

export type Dispatch = (jobIds: string[]) => Promise<void>;
type ApiDependencies = { dispatch: Dispatch; aiFetch?: typeof fetch; skimmingFetch?: typeof fetch };

export const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};
const shareCookie = "hub_share";
const shareHeader = "x-hub-share";
const shareCookieOptions = "; HttpOnly; SameSite=Strict; Secure; Path=/api/articles";

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { ...securityHeaders, "Cache-Control": "no-store", ...headers } });
}

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError("validation", "Dữ liệu không hợp lệ. Hãy kiểm tra các trường đã nhập.");
  return result.data;
}

const requireRecord = <T>(record: T | null) => {
  if (record === null) throw new AppError("not_found", "Không tìm thấy mục này.", 404);
  return record;
};

const readPreferences = async (db: ReturnType<typeof database>, owner: string) =>
  providerPreferences.extend({ default_sort: z.enum(sorts) })
    .parse(checked(await db.from("user_settings").select(preferenceColumns).eq("user_id", owner).single()));

async function dispatchJobs(dependencies: ApiDependencies, ids: string[]) {
  if (!ids.length) return;
  try { await dependencies.dispatch(ids); } catch { /* A scheduled dispatch will pick up committed jobs. */ }
}

export function shareRedirect(request: Request) {
  const requestUrl = new URL(request.url);
  let candidate = "";
  for (const field of ["url", "text", "title"]) {
    const value = requestUrl.searchParams.get(field)?.slice(0, 5000) ?? "";
    const link = value.match(/https:\/\/[^\s<>"']+/i)?.[0];
    if (!link) continue;
    try { candidate = normalizeUrl(link).original_url; break; } catch { /* Try the next share field. */ }
  }
  const params = new URLSearchParams();
  const headers = new Headers({ ...securityHeaders, "Cache-Control": "no-store" });
  if (candidate) {
    params.set("share", candidate);
    const site = request.headers.get("sec-fetch-site");
    if (site === "none" || site === "same-origin") {
      const nonce = crypto.randomUUID();
      params.set("share_token", nonce);
      headers.set("Set-Cookie", shareCookie + "=" + nonce + shareCookieOptions + "; Max-Age=300");
    }
  }
  headers.set("Location", params.size ? "/?" + params.toString() : "/");
  return new Response(null, { status: 303, headers });
}

export function createApi(env: Env, dependencies: ApiDependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      const [, prefix, resource, rawId, action, extra] = url.pathname.replace(/\/$/, "").split("/");
      const method = request.method;
      if (extra || prefix !== "api") throw new AppError("not_found", "Không tìm thấy đường dẫn.", 404);
      const db = database(env);
      const user = await authenticate(request, env, db);
      const owner = user.id;
      const named = rawId === "bulk" || rawId === "test-ai" || rawId === "test-skimming";
      const route = method + " " + resource + (named ? "/" + rawId : rawId ? "/:id" : "") + (action ? "/" + action : "");
      const id = rawId && !named ? parse(z.uuid(), rawId) : undefined;

      switch (route) {
        case "POST capture": {
          const { url: link, title, text } = parse(captureSchema, await readJson(request));
          if (!sufficientText(text)) throw new AppError("needs_input", "Hãy chọn một đoạn đủ nội dung để tóm tắt.", 422);
          let entry;
          try { entry = normalizeUrl(captureUrl(link)); }
          catch { throw new AppError("invalid_url", "Cần URL HTTPS công khai hợp lệ."); }
          await consume(db, owner, "save", 16);
          const result = requireRecord(await rpc<(SavedItem & { captured: boolean }) | null>(db, "hub_capture", { owner, entry: { ...entry, title }, selection: text }));
          if (result.job_id) await dispatchJobs(dependencies, [result.job_id]);
          return json(captureResultSchema.parse({ ...result, message: result.captured ? "Đã lưu đoạn bạn chọn và xếp hàng tóm tắt."
            : "Bài đã có nội dung bạn cung cấp. Mở bài để chỉnh sửa nếu cần." }), result.duplicate ? 200 : 201);
        }
        case "POST articles":
        case "POST articles/bulk": {
          const bulk = route.endsWith("/bulk");
          const shareNonce = request.headers.get(shareHeader);
          if (shareNonce) {
            const cookie = request.headers.get("cookie")?.split(";").map((part) => part.trim()) ?? [];
            if (bulk || !z.uuid().safeParse(shareNonce).success || !cookie.includes(shareCookie + "=" + shareNonce)) {
              throw new AppError("share_expired", "Phiên chia sẻ đã hết hạn. Bấm Lưu link để tiếp tục.", 403);
            }
          }
          const input = await readJson(request);
          const urls = bulk ? parse(bulkSchema, input).urls : [parse(saveSchema, input).url];
          const invalid: { url: string; message: string }[] = [];
          const entries = urls.flatMap((link) => {
            try { return [normalizeUrl(link)]; } catch (error) {
              invalid.push({ url: link, message: error instanceof Error ? error.message : "Đường dẫn không hợp lệ." });
              return [];
            }
          });
          if (!bulk && !entries.length) throw new AppError("invalid_url", invalid[0].message);
          await consume(db, owner, "save", 16);
          const items = entries.length ? z.array(savedItemSchema).parse(await rpc(db, "hub_save", { owner, entries })) : [];
          await dispatchJobs(dependencies, items.flatMap((item) => item.job_id ? [item.job_id] : []));
          const added = items.filter((item) => !item.duplicate).length;
          if (!bulk) {
            const item = items[0];
            const headers = shareNonce ? { "Set-Cookie": shareCookie + "=" + shareCookieOptions + "; Max-Age=0" } : undefined;
            return json({ ...item, message: item.duplicate ? "Link này đã có trong thư viện." : "Đã lưu vào thư viện. AI đang xử lý nội dung." }, item.duplicate ? 200 : 201, headers);
          }
          const message = "Đã lưu " + added + " link, trùng " + (items.length - added) + ", không hợp lệ " + invalid.length + ".";
          return json(bulkResultSchema.parse({ items, invalid, message }), added ? 201 : 200);
        }
        case "GET articles":
        case "GET search": {
          const filters = parse(listSchema, Object.fromEntries(url.searchParams));
          if (filters.from && filters.until && Date.parse(filters.from) >= Date.parse(filters.until)) {
            throw new AppError("invalid_dates", "Ngày bắt đầu phải trước ngày kết thúc.");
          }
          return json(articleListSchema.parse(await rpc(db, "hub_list", { owner, filters })));
        }
        case "GET articles/:id":
        case "GET articles/:id/status": {
          const article = articleSchema.parse(requireRecord(await rpc(db, "hub_detail", { owner, entry_id: id })));
          return json(action ? {
            id: article.id, extraction_status: article.extraction_status, extraction_method: article.extraction_method,
            extraction_error: article.extraction_error, ai_status: article.ai_status, job: article.job,
          } : article);
        }
        case "PATCH articles/:id": {
          const changes = parse(articleEditSchema, await readJson(request));
          await consume(db, owner, "write", 50);
          return json(articleSchema.parse(requireRecord(await rpc(db, "hub_edit", { owner, entry_id: id, changes }))));
        }
        case "DELETE articles/:id": {
          await consume(db, owner, "write", 50);
          const item = checked(await db.from("articles").delete().eq("id", id).eq("user_id", owner).select("id").maybeSingle());
          requireRecord(item);
          return json({ message: "Đã xóa bài đã lưu." });
        }
        case "POST articles/:id/reprocess": {
          const { force, mode } = parse(reprocessSchema, await readJson(request));
          if (mode === "summarize") {
            const article = articleSchema.parse(requireRecord(await rpc(db, "hub_detail", { owner, entry_id: id })));
            if (!article.contents?.some((entry) => sufficientText(entry.extracted_text ?? "") && (entry.content_origin === "manual" || entry.source_quality))) {
              throw new AppError("needs_input", "Thêm văn bản hoặc bản chép lời trước khi tạo tóm tắt.", 422);
            }
          }
          await consume(db, owner, "retry", 12);
          const job = requireRecord(await rpc<{ job_id: string; existing: boolean } | null>(db, "hub_enqueue", { owner, entry_id: id, force, job_mode: mode }));
          await dispatchJobs(dependencies, [job.job_id]);
          const message = mode === "extract" ? "Đã xếp hàng trích xuất lại từ link gốc." : mode === "summarize"
            ? "Đã xếp hàng tạo tóm tắt từ nội dung đã lưu." : "Bài đã được đưa vào hàng đợi xử lý.";
          return json({ ...job, message }, 202);
        }
        case "POST articles/:id/transcribe": {
          const owned = checked(await db.from("articles").select("id").eq("id", id).eq("user_id", owner).maybeSingle());
          requireRecord(owned);
          const preferences = await readPreferences(db, owner);
          if (freeOnly(environmentForUser(env, preferences)) || !transcriptionEnabled(env)) {
            throw new AppError("media_disabled", "Chép lời bằng OpenAI chỉ khả dụng khi chế độ miễn phí tắt và máy chủ đã bật dịch vụ.", 503);
          }
          await consume(db, owner, "transcribe", 3);
          const file = await readMedia(request);
          await consume(db, owner, "ai", dailyLimit(env), true);
          return json(await transcribeMedia(file, env, dependencies.aiFetch));
        }
        case "GET categories":
          return json(z.array(categoriesSchema).parse(checked(await db.from("categories").select("id,name,slug").eq("user_id", owner).order("name"))));
        case "POST categories":
        case "PATCH categories/:id":
        case "DELETE categories/:id": {
          const data = method === "POST" ? parse(categoryNameSchema, await readJson(request))
            : method === "PATCH" ? parse(categoryEditSchema, await readJson(request)) : {};
          const operation = method === "POST" ? "create" : method === "DELETE" ? "delete" : "target_id" in data ? "merge" : "rename";
          await consume(db, owner, "write", 50);
          const category = requireRecord(await rpc(db, "hub_category", { owner, operation, category_uuid: id ?? null, data }));
          return json(operation === "create" || operation === "rename" ? categoriesSchema.parse(category) : category, method === "POST" ? 201 : 200);
        }
        case "GET tags":
          return json(z.array(tagSchema).parse(checked(await db.from("tags").select("id,name,normalized_name").eq("user_id", owner).order("normalized_name"))));
        case "GET settings": {
          const settings = await readPreferences(db, owner);
          const environment = appEnvironment(env);
          const effective = environmentForUser(env, settings);
          const disabled = settings.disabled_summary_providers;
          const config = aiConfiguration(effective, settings.ai_provider_override, disabled);
          const skimming = skimmingState(effective, settings);
          const [usageResult, lastResult, overview, quota, requests, history, skimmingQuota, summaryHistory, processingHistory] = await Promise.all([
            db.from("usage_buckets").select("total").eq("user_id", owner).eq("kind", usageBucket(config.name)).eq("period_start", utcMidnight()).maybeSingle(),
            db.from("ai_runs").select("status").eq("user_id", owner).eq("provider", config.name ?? "").eq("requested_model", config.model)
              .order("created_at", { ascending: false }).limit(1).maybeSingle(),
            rpc(db, "hub_ai_overview", { owner }),
            config.name === "cloudflare" ? activeQuota(db, config.name) : undefined,
            db.from("skimming_requests").select("id", { count: "exact", head: true }).gte("created_at", utcMonth()),
            db.from("skimming_requests").select("operation,status,error_code,created_at").eq("user_id", owner)
              .order("created_at", { ascending: false }).limit(10),
            activeQuota(db, "skimming"),
            db.from("ai_runs").select("provider,kind,status,error_code,created_at").eq("user_id", owner)
              .order("created_at", { ascending: false }).limit(10),
            db.from("processing_history").select("status,attempt,error_message,created_at,processing_jobs!inner(user_id)")
              .eq("processing_jobs.user_id", owner).order("created_at", { ascending: false }).limit(10),
          ]);
          const stats = aiOverviewSchema.parse(overview);
          const last = checked(lastResult);
          const connection_status = !config.configured ? "unconfigured" : quota ? "quota" : last?.status === "quota" ? "unchecked" : last?.status ?? "unchecked";
          const recent = checked(history) ?? [];
          checked(requests);
          const used = requests.count ?? 0;
          const monthlyBudget = skimmingBudget(env);
          const resume = skimmingQuota ?? (used >= monthlyBudget ? utcMonth(1) : null);
          const skimmingStatus = !skimming.configured ? "unconfigured" : resume ? "quota"
            : recent.find((item) => item.operation === "chat" && item.status !== "reserved")?.status
              ?? recent.find((item) => item.status === "error")?.status ?? "unchecked";
          return json({ ...settings, email: user.email, environment, provider: config.name ?? "invalid", model: config.model, ai_configured: config.configured,
            available_providers: environment === "development" ? localProviders(effective, disabled) : [], connection_status,
            quota_resume_at: quota ?? stats.next_quota_at, ai_overview: stats,
            daily_limit: dailyLimit(env), daily_usage: checked(usageResult)?.total ?? 0,
            media_transcription_enabled: !freeOnly(effective) && transcriptionEnabled(env),
            automation: {
              free_only: freeOnly(effective), free_only_required: freeOnly(env), priority: contentPriority(env),
              summary_quota_resume_at: quota ?? null,
              tiktok_transcription_enabled: config.configured && config.name === "cloudflare" && transcriptFetchEnabled(env),
              disabled_summary_providers: disabled, summary_providers: summaryProviders(effective, disabled),
              skimming: { ...skimming, monthly_budget: monthlyBudget, monthly_used: used, status: skimmingStatus, resume_at: resume, history: recent },
              summary_history: (checked(summaryHistory) ?? []).map(({ kind, provider, ...item }) => ({ ...item, operation: provider + " · " + kind })),
              processing_history: (checked(processingHistory) ?? []).map(({ processing_jobs: _job, ...item }) => item),
            } });
        }
        case "PATCH settings": {
          const settings = parse(settingsPatchSchema, await readJson(request));
          const existing = await readPreferences(db, owner);
          const effective = environmentForUser(env, { ...existing, ...settings });
          if ("ai_provider_override" in settings && (appEnvironment(env) !== "development" ||
              (settings.ai_provider_override && !localProviders(effective, settings.disabled_summary_providers ?? existing.disabled_summary_providers).includes(settings.ai_provider_override)))) {
            throw new AppError("ai_config", "Chỉ đổi được nhà cung cấp đã cấu hình ở local.", 403);
          }
          if (settings.ai_free_only === false && freeOnly(env)) throw new AppError("ai_config", "Máy chủ yêu cầu chế độ chỉ dùng gói miễn phí.", 403);
          if (settings.skimming_enabled && !skimmingState(env, existing).permitted) {
            throw new AppError("skimming_config", "Máy chủ chưa cho phép Skimming AI.", 403);
          }
          await consume(db, owner, "write", 50);
          checked(await db.from("user_settings").update(settings).eq("user_id", owner).select("user_id").single());
          return json(settings);
        }
        case "POST settings/test-ai": {
          await consume(db, owner, "test_ai", 3);
          const settings = await readPreferences(db, owner);
          await runTracked(db, owner, connectionSample, environmentForUser(env, settings), {
            provider: settings.ai_provider_override, disabled: settings.disabled_summary_providers, fetcher: dependencies.aiFetch,
          });
          return json({ message: "Kết nối AI thành công." });
        }
        case "POST settings/test-skimming": {
          const settings = await readPreferences(db, owner);
          if (!skimmingState(env, settings).enabled) throw new AppError("skimming_config", "Skimming AI chưa được bật hoặc chưa có khóa.", 503);
          await consume(db, owner, "test_skimming", 3);
          // Fixed public material, independent of the user's saved articles.
          const sample = "https://www.iana.org/help/example-domains";
          await skimmingProvider(env, dependencies.skimmingFetch).extract(sample, skimmingContext(db, env, owner, sample), { requireChat: true });
          return json({ message: "Skimming AI đã đọc và tóm tắt nguồn thử." });
        }
        case "POST processing/bulk": {
          const { action, limit } = parse(bulkProcessingSchema, await readJson(request));
          const settings = await readPreferences(db, owner);
          const effective = environmentForUser(env, settings);
          if (!aiConfiguration(effective, settings.ai_provider_override, settings.disabled_summary_providers).configured &&
              !skimmingState(effective, settings).enabled) {
            throw new AppError("ai_config", "Cấu hình nhà cung cấp AI trước khi xử lý hàng loạt.", 503);
          }
          await consume(db, owner, "bulk_ai", 3);
          const ids = await rpc<string[]>(db, "hub_bulk_jobs", { owner, operation: action, batch_size: limit });
          const due = action === "pending" && ids.length < limit ? await dueJobs(env, limit - ids.length, owner) : [];
          const queued = [...new Set([...ids, ...due])];
          await dispatchJobs(dependencies, queued);
          return json({ queued: queued.length, message: queued.length ? "Đã chuyển " + queued.length + " bài vào hàng đợi xử lý." : "Chưa có bài phù hợp để xếp hàng." }, 202);
        }
        case "GET export": {
          await consume(db, owner, "export", 3);
          const archive = url.searchParams.get("format") === "archive";
          const dump = await rpc(db, archive ? "hub_archive_export" : "hub_export", { owner });
          const filename = archive ? "knowledge-hub-library.v2.json" : "knowledge-hub.json";
          return json(dump, 200, { "Content-Disposition": 'attachment; filename="' + filename + '"' });
        }
        default:
          throw new AppError("not_found", "Không tìm thấy đường dẫn.", 404);
      }
    } catch (error) {
      const problem = error instanceof AppError ? error : new AppError("internal", "Máy chủ chưa thể xử lý yêu cầu. Vui lòng thử lại.", 500);
      return json({ error: { code: problem.code, message: problem.message } }, problem.status);
    }
  };
}

export type { SavedItem };
