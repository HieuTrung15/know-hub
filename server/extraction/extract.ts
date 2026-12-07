import { z } from "zod";
import { extractionStates } from "../../shared/contracts";
import { sufficientText } from "../../shared/content";
import { AppError } from "../errors";
import { FacebookExtractor, GenericWebsiteExtractor, InstagramExtractor, TikTokExtractor, XExtractor, YouTubeExtractor } from "./adapters";
import { externalUrl, readDocument, visibleText } from "./document";
import type { SourceDocument } from "./document";
import { facebookPublicGroupPost } from "./facebook";
import { detectPlatform, normalizeUrl, safeUrl } from "./urls";

export const sourceQualities = ["full_article", "partial_content", "verified_post", "caption", "transcript", "user_provided"] as const;
export const extractionSchema = z.object({
  status: z.enum(extractionStates), method: z.string().max(200), origin: z.enum(["remote", "manual"]).default("remote"),
  title: z.string().max(500).optional(), description: z.string().max(1500).optional(), author: z.string().max(300).optional(),
  published_at: z.iso.datetime().optional(), thumbnail_url: z.string().max(2048).optional(), canonical_url: z.string().max(2048).optional(),
  public_url: z.string().max(2048).optional(),
  tiktok_embed_url: z.string().max(2048).optional(),
  text: z.string().max(80_000).optional(), quality: z.enum(sourceQualities).optional(), content_type: z.string().optional(),
  error: z.string().max(500).optional(),
});
export type ExtractionResult = z.infer<typeof extractionSchema>;
export type Extract = (url: string) => Promise<ExtractionResult>;
export type DocumentKind = "html" | "captions";
export type HtmlTransport = (url: URL, signal: AbortSignal, kind?: DocumentKind) => Promise<{ status: number; headers: Headers; body: string }>;
export const MAX_HTML_BYTES = 1_500_000;
export const MAX_CAPTION_BYTES = 500_000;
const redirects = new Set([301, 302, 303, 307, 308]);
const adapters = { web: GenericWebsiteExtractor, facebook: FacebookExtractor, instagram: InstagramExtractor, tiktok: TikTokExtractor, x: XExtractor, youtube: YouTubeExtractor };

export function supportedDocument(kind: DocumentKind, header: string | null) {
  const type = header?.split(";")[0].trim().toLowerCase();
  return kind === "html" ? type === "text/html" || type === "application/xhtml+xml"
    : type === "text/vtt" || type === "application/x-subrip" || type === "text/srt" || type === "text/plain";
}

function extractDocument(source: SourceDocument): ExtractionResult {
  const title = source.metadata.title ?? "";
  const gateTitle = /^(?:log in|login|sign in|access denied|attention required|just a moment|verify you are human|đăng nhập)(?:$|\s*[.|:!?-]|\s+to\s+)/i;
  const challenge = source.document.querySelector('#challenge-form, form[action*="/cdn-cgi/challenge-platform/"]');
  if (/(?:^|\/)(?:login|checkpoint|captcha|signin)(?:\/|\.php|$)/i.test(source.url.pathname) || gateTitle.test(title) || challenge) {
    return { ...source.metadata, origin: "remote", status: "blocked", method: "access_restricted", error: "Nguồn yêu cầu đăng nhập hoặc xác minh quyền truy cập." } as const;
  }
  const result = adapters[source.platform](source);
  if (result.text && source.platform === "web") return result;
  const main = source.document.querySelector('main,[role="main"],body');
  const message = main ? (visibleText(main) ?? "").slice(0, 3000) : "";
  const gate = /(?:must (?:log|sign) in to (?:see|view)|(?:join|be a member of) (?:this|the) group to (?:see|view)|this is a private group|please log in to (?:continue|see)|đăng nhập để (?:tiếp tục|xem)|tham gia nhóm để xem|đây là nhóm riêng tư)/i;
  const unavailable = /^(?:this (?:post|video|content) (?:is no longer available|isn't available)|(?:bài viết|nội dung|video) (?:này )?không còn khả dụng)(?:$|[.!|\s])/i;
  if (gate.test(title) || (!result.text && gate.test(message))) {
    return { ...source.metadata, origin: "remote", status: "blocked", method: "access_restricted", error: "Nguồn hiển thị yêu cầu đăng nhập hoặc quyền thành viên để đọc nội dung." } as const;
  }
  if (unavailable.test(title) || (!result.text && unavailable.test(message))) {
    return { ...source.metadata, origin: "remote", status: "unavailable", method: "source_unavailable", error: "Nguồn báo rằng bài viết hoặc video hiện không khả dụng." } as const;
  }
  if (source.platform === "facebook" && !result.text) {
    const post = facebookPublicGroupPost(source);
    if (post) {
      const [text, hasVideo] = post;
      return { ...result, text, status: "success_partial", quality: "verified_post",
        method: "facebook_public_post_data", content_type: hasVideo ? "Video" : "Bài đăng", error: undefined };
    }
  }
  return result;
}

export function parsePublicHtml(html: string, url: URL): ExtractionResult {
  return extractDocument(readDocument(html, url));
}

async function fetchDocument(transport: HtmlTransport, input: string, kind: DocumentKind, timeout: AbortSignal) {
  let url = safeUrl(input);
  for (let hop = 0; hop <= 4; hop++) {
    let response;
    try { response = await transport(url, timeout, kind); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("source_network", "Không kết nối được với nguồn hoặc quá thời gian tải.", 502, true);
    }
    if (!redirects.has(response.status)) return { url, response };
    const location = response.headers.get("location");
    if (!location || hop === 4) break;
    try { url = safeUrl(new URL(location, url)); }
    catch { throw new AppError("source_unsafe", "Nguồn chuyển hướng đến địa chỉ không được hỗ trợ."); }
  }
  throw new AppError("source_redirect", "Nguồn chuyển hướng quá nhiều hoặc thiếu đích.");
}

async function facebookPermalink(source: SourceDocument, transport: HtmlTransport, timeout: AbortSignal) {
  const canonical = new URL(source.metadata.canonical_url);
  if (canonical.href === source.url.href || !canonical.pathname.startsWith("/groups/")) return;
  const target = normalizeUrl(source.url.href).platform_content_id;
  if (!target?.startsWith("post:") || normalizeUrl(canonical.href).platform_content_id !== target) return;
  try {
    const { url, response } = await fetchDocument(transport, canonical.href, "html", timeout);
    if (response.status !== 200 || !supportedDocument("html", response.headers.get("content-type")) ||
        normalizeUrl(url.href).platform_content_id !== target) return;
    const candidate = readDocument(response.body, url);
    const result = extractDocument(candidate);
    if (result.text) return { source: candidate, result };
  } catch { /* Keep the original extraction result if the optional permalink is unavailable. */ }
}

const timing = /^\s*(?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3}(?:\s+.*)?$/;

export function parseCaptions(input: string) {
  const cues = new Set<string>();
  for (const chunk of input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = chunk.split("\n");
    const time = lines.findIndex((line, index) => index < 2 && timing.test(line));
    if (time < 0) continue;
    const cue = lines.slice(time + 1).join(" ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    if (cue) cues.add(cue);
  }
  const text = Array.from(cues).join("\n").slice(0, 80_000);
  return sufficientText(text) ? text : undefined;
}

export function htmlExtractor(transport: HtmlTransport): Extract {
  return async (input) => {
    const timeout = AbortSignal.timeout(9000);
    const { url, response } = await fetchDocument(transport, input, "html", timeout);
    const status = response.status;
    const initial = { origin: "remote", method: "http_" + status, canonical_url: url.href } as const;
    if ([401, 403, 451].includes(status)) return { ...initial, status: "blocked", error: "Nguồn từ chối quyền truy cập công khai (HTTP " + status + ")." };
    if ([404, 410].includes(status)) return { ...initial, status: "unavailable", error: "Không tìm thấy nội dung tại nguồn (HTTP " + status + ")." };
    if (status === 429 || status >= 500) throw new AppError("source_unavailable", "Nguồn đang giới hạn truy cập hoặc tạm thời lỗi (HTTP " + status + ").", 502, true);
    if (status !== 200 || !supportedDocument("html", response.headers.get("content-type"))) {
      return { ...initial, status: "needs_input", method: "unsupported_type", error: "Định dạng nguồn chưa được hỗ trợ. Hãy dán nội dung." };
    }
    let source = readDocument(response.body, url);
    let result = extractDocument(source);
    if (source.platform === "facebook" && source.url.pathname.startsWith("/groups/") &&
        (result.status === "metadata_only" || result.status === "needs_input")) {
      const recovered = await facebookPermalink(source, transport, timeout);
      if (recovered) ({ source, result } = recovered);
    }
    if (result.status !== "blocked" && result.status !== "unavailable") result = { ...result, public_url: source.url.href };
    if (!source.track || ["blocked", "unavailable"].includes(result.status) || result.quality === "transcript") return result;
    try {
      const { response: captions } = await fetchDocument(transport, source.track, "captions", timeout);
      if (captions.status === 200 && supportedDocument("captions", captions.headers.get("content-type"))) {
        const text = parseCaptions(captions.body);
        if (text) return { ...result, content_type: "Video", status: "success_partial", method: "public_caption_track", quality: "transcript", text, error: undefined };
      }
    } catch { /* Optional track unavailable. Keep the actual article or metadata. */ }
    return result.text ? result : { ...result, error: "Trang có khai báo phụ đề, nhưng không tải được bản phụ đề công khai hợp lệ." };
  };
}

function officialEndpoint(url: URL) {
  const platform = detectPlatform(url.hostname);
  const identity = normalizeUrl(url.href).platform_content_id;
  const path = url.pathname;
  switch (platform) {
    case "facebook":
      if (path.startsWith("/share/") || !identity) return;
      return { platform, endpoint: new URL("https://graph.facebook.com/v27.0/" + (identity.startsWith("video:") ? "oembed_video" : "oembed_post")), video: identity.startsWith("video:") };
    case "instagram":
      if (!identity) return;
      return { platform, endpoint: new URL("https://graph.facebook.com/v27.0/instagram_oembed"), video: /^\/(?:reels?|tv)\//.test(path) };
    case "tiktok":
      if (!identity) return;
      return { platform, endpoint: new URL("https://www.tiktok.com/oembed"), video: true };
    case "x":
      if (!identity) return;
      return { platform, endpoint: new URL("https://publish.x.com/oembed"), video: false };
    case "youtube":
      if (!identity) return;
      return { platform, endpoint: new URL("https://www.youtube.com/oembed"), video: true };
  }
}

export async function boundedJson(response: Response, limit = 100_000): Promise<unknown> {
  if (!response.body || Number(response.headers.get("content-length")) > limit) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode());
      bytes += chunk.value.byteLength;
      if (bytes > limit) return;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally { void reader.cancel().catch(() => {}); }
}

export async function officialMetadata(input: string, fetcher: typeof fetch = fetch): Promise<ExtractionResult | null> {
  const url = safeUrl(input);
  const service = officialEndpoint(url);
  if (!service) return null;
  const { platform, endpoint, video } = service;
  endpoint.searchParams.set("url", url.href);
  if (platform === "youtube") endpoint.searchParams.set("format", "json");
  if (platform === "facebook" || platform === "instagram") endpoint.searchParams.set("omitscript", "true");
  if (platform === "x") {
    endpoint.searchParams.set("omit_script", "1");
    endpoint.searchParams.set("hide_thread", "true");
    endpoint.searchParams.set("dnt", "true");
  }
  try {
    const response = await fetcher(endpoint, { redirect: "error", signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    const schema = z.object({
      type: z.enum(["rich", "video", "photo", "link"]), title: z.string().max(500).optional(),
      author_name: z.string().max(300).optional(), thumbnail_url: z.string().optional(),
      embed_product_id: z.string().optional(),
    });
    const data = schema.parse(await boundedJson(response));
    const identity = platform === "tiktok" ? normalizeUrl(url.href) : undefined;
    return {
      origin: "remote", method: platform + "_oembed", status: "metadata_only", canonical_url: url.href,
      title: data.title || undefined, author: data.author_name, thumbnail_url: externalUrl(data.thumbnail_url, endpoint),
      tiktok_embed_url: data.type === "video" && identity?.platform_content_id && data.embed_product_id === identity.platform_content_id
        ? identity.canonical_url : undefined,
      content_type: video || data.type === "video" ? "Video" : "Bài đăng",
      error: "API nhúng chỉ trả về thông tin giới thiệu. Hãy bổ sung văn bản hoặc bản chép lời nếu có.",
    };
  } catch { return null; }
}
