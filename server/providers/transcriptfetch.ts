import { z } from "zod";
import { sufficientText, urlMayGrantAccess } from "../../shared/content";
import type { Env } from "../config";
import { AppError } from "../errors";
import { boundedJson } from "../extraction/extract";
import type { ExtractionResult } from "../extraction/extract";
import { normalizeUrl } from "../extraction/urls";

const root = "https://transcriptfetch.com/api/v2/transcripts";
const replySchema = z.object({
  ok: z.boolean().optional(), status: z.string().optional(),
  job_id: z.string().regex(/^[\w-]{1,120}$/).optional(),
  data: z.object({
    kind: z.literal("transcript"), platform: z.literal("tiktok"), video_id: z.string(), url: z.string().max(2048),
    title: z.string().nullish(), channel: z.string().nullish(), text: z.string().max(80_000),
    source: z.enum(["captions", "audio"]),
  }).nullish(),
});

export const transcriptFetchEnabled = (env: Env) =>
  env.TRANSCRIPTFETCH_FREE_ACCOUNT === "true" && Boolean(env.TRANSCRIPTFETCH_API_KEY?.trim());

function eligibleTikTok(input: string, existing: ExtractionResult) {
  const embed = existing.tiktok_embed_url;
  if (!embed || !["metadata_only", "needs_input", "success_partial"].includes(existing.status) ||
      existing.quality === "transcript" || [input, embed, existing.canonical_url].some(urlMayGrantAccess)) return;
  try {
    const original = normalizeUrl(input);
    const publicPost = normalizeUrl(embed);
    if (original.platform !== "tiktok" || publicPost.platform !== "tiktok" || !publicPost.platform_content_id) return;
    if (original.platform_content_id !== publicPost.platform_content_id) {
      const short = new URL(original.canonical_url);
      const supported = ["vm.tiktok.com", "vt.tiktok.com"].includes(short.hostname) ||
        (short.hostname === "www.tiktok.com" && short.pathname.startsWith("/t/"));
      if (original.platform_content_id || !supported) return;
    }
    return publicPost;
  } catch { return; }
}

const unavailable = () => new AppError("transcriptfetch_network", "Dịch vụ chép lời TikTok tạm thời không phản hồi.", 502, true);
const pending = () => new AppError("transcriptfetch_pending", "Dịch vụ đang chép lời video TikTok. Hệ thống sẽ kiểm tra lại.", 503, true);

function requestError(status: number) {
  if (status === 401 || status === 403) return new AppError("transcriptfetch_key", "TranscriptFetch từ chối khóa API hoặc quyền truy cập.", 422);
  if (status === 402) return new AppError("transcriptfetch_quota", "TranscriptFetch đã hết tín dụng. Bài vẫn được lưu.", 429);
  if (status === 409) return pending();
  if (status === 429) return new AppError("transcriptfetch_rate", "TranscriptFetch đang giới hạn lượt gọi.", 429, true);
  if (status === 408 || status >= 500) return unavailable();
  return new AppError("transcriptfetch_unavailable", "TranscriptFetch không đọc được video công khai này.", 422);
}

export async function transcriptFetch(env: Env, input: string, existing: ExtractionResult, jobId: string,
  fetcher: typeof fetch = fetch): Promise<ExtractionResult | undefined> {
  if (!transcriptFetchEnabled(env)) return;
  const post = eligibleTikTok(input, existing);
  if (!post) return;
  const deadline = AbortSignal.timeout(65_000);
  const authorization = "Bearer " + env.TRANSCRIPTFETCH_API_KEY!.trim();
  async function request(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers);
    headers.set("authorization", authorization);
    let response: Response;
    try {
      response = await fetcher(root + path, {
        ...options, headers,
        redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(path === "/video" ? 50_000 : 5_000)]),
      });
    } catch { throw unavailable(); }
    if (!response.ok) throw requestError(response.status);
    const json = await boundedJson(response, 350_000).catch(() => undefined);
    const body = replySchema.safeParse(json).data;
    if (!body) throw new AppError("transcriptfetch_response", "TranscriptFetch trả dữ liệu sai định dạng.", 502, true);
    if (body.ok === false || body.status === "failed") throw requestError(422);
    return body;
  }

  let reply = await request("/video", {
    method: "POST", headers: { "content-type": "application/json", "idempotency-key": "hub-tiktok-" + jobId },
    body: JSON.stringify({ video: post.canonical_url, mode: "auto", timestamps: false }),
  });
  const remoteJob = reply.job_id;
  for (let attempt = 0; !reply.data && remoteJob && attempt < 4 && !deadline.aborted; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 2500));
    reply = await request("/jobs/" + encodeURIComponent(remoteJob));
  }
  if (!reply.data) throw pending();

  const transcript = reply.data;
  let matches = false;
  try {
    const normalized = normalizeUrl(transcript.url);
    matches = normalized.platform === "tiktok" && normalized.platform_content_id === post.platform_content_id &&
      transcript.video_id === post.platform_content_id;
  } catch { /* Reject malformed provenance. */ }
  if (!matches) throw new AppError("transcriptfetch_source", "Bản chép lời không khớp video TikTok đã lưu.", 422);
  if (!sufficientText(transcript.text)) throw new AppError("transcriptfetch_empty", "Video chưa có lời thoại đủ để tóm tắt.", 422);
  return {
    status: "success_partial", origin: "remote", method: "transcriptfetch_" + transcript.source,
    text: transcript.text.trim(), quality: "transcript", content_type: "Video", canonical_url: post.canonical_url,
    title: transcript.title?.trim().slice(0, 500) || undefined, author: transcript.channel?.trim().slice(0, 300) || undefined,
  };
}
