import { Readability } from "@mozilla/readability";
import { sufficientText } from "../../shared/content";
import { paragraphs, simpleText, structured, visiblePost, visibleText } from "./document";
import type { SourceDocument } from "./document";
import type { ExtractionResult } from "./extract";

const posts = ["SocialMediaPosting", "DiscussionForumPosting"];

function social(source: SourceDocument, name: string, selector: string, types: string[], video = source.video): ExtractionResult {
  const marked = structured(source, types, ["transcript", "articleBody", "text", "caption"]);
  const text = marked?.text ?? (selector ? visiblePost(source, selector) : undefined);
  const quality = marked?.field === "transcript" ? "transcript" : marked?.field === "caption" || (video && !marked) ? "caption" : "verified_post";
  return {
    ...source.metadata, origin: "remote", content_type: video ? "Video" : "Bài đăng",
    status: text ? "success_partial" : source.metadata.title || source.metadata.description ? "metadata_only" : "needs_input",
    method: marked ? name + "_json_ld" : text ? name + "_visible_post" : name + "_public_html",
    text, quality: text ? quality : undefined,
    error: text ? undefined : video
      ? "Nguồn chỉ cung cấp thông tin giới thiệu, chưa có phụ đề hoặc bản chép lời công khai."
      : "Nguồn chưa cung cấp thân bài trong HTML công khai. Bạn có thể bổ sung phần văn bản đọc được.",
  };
}

export function FacebookExtractor(source: SourceDocument) {
  return social(source, "facebook", '[data-ad-comet-preview="message"],[data-ad-preview="message"],[data-testid="post_message"],[itemprop="articleBody"]',
    [...posts, "VideoObject"]);
}

export function InstagramExtractor(source: SourceDocument) {
  return social(source, "instagram", 'article [data-testid="caption"],article [itemprop="caption"]', [...posts, "ImageObject", "VideoObject"]);
}

export function TikTokExtractor(source: SourceDocument) {
  return social(source, "tiktok", '[data-e2e="video-desc"],[data-e2e="browse-video-desc"],[itemprop="caption"]', [...posts, "VideoObject"], true);
}

export function XExtractor(source: SourceDocument) {
  return social(source, "x", 'article [data-testid="tweetText"],[role="article"] [data-testid="tweetText"]', posts);
}

export function YouTubeExtractor(source: SourceDocument) {
  return social(source, "youtube", "", ["VideoObject"], true);
}

export function GenericWebsiteExtractor(source: SourceDocument): ExtractionResult {
  const { document, metadata } = source;
  const transcript = structured(source, ["VideoObject", "AudioObject", "PodcastEpisode"], ["transcript"]);
  const marked = structured(source, ["Article", "NewsArticle", "BlogPosting", "TechArticle"], ["articleBody"]);
  const article = document.querySelector('main article, [role="main"] article, article');
  const articleText = article ? visibleText(article) : undefined;
  const limited = Boolean(document.querySelector('[itemprop="isAccessibleForFree"][content="false"]'))
    || Array.from(document.querySelectorAll('script[type="application/ld+json"]')).some((node) => /"isAccessibleForFree"\s*:\s*(?:false|"false")/.test(node.textContent ?? ""));
  if (limited && !transcript && !sufficientText(articleText, 12)) {
    return { ...metadata, origin: "remote", method: "access_restricted", status: "blocked", error: "Nguồn yêu cầu quyền truy cập toàn văn và không cung cấp đoạn đọc thử đủ nội dung." };
  }
  let readable: ReturnType<Readability["parse"]> = null;
  if (!transcript && !marked && !limited) {
    try { readable = new Readability(document.cloneNode(true) as Document, { charThreshold: 200 }).parse(); } catch { /* Try visible article markup. */ }
  }
  const text = transcript?.text ?? (limited ? articleText : marked?.text) ?? (sufficientText(articleText, 12) ? articleText : paragraphs(readable?.textContent));
  const enough = sufficientText(text, 12) && simpleText(text, 500) !== metadata.title;
  const full = enough && !transcript && !limited && (Boolean(marked) || (text?.length ?? 0) >= 700);
  return {
    ...metadata, title: metadata.title ?? simpleText(readable?.title, 500), author: metadata.author ?? simpleText(readable?.byline, 300),
    origin: "remote", method: transcript ? "media_json_ld" : marked ? "article_json_ld" : "readability",
    status: full ? "success_full" : enough ? "success_partial" : metadata.title || metadata.description ? "metadata_only" : "needs_input",
    content_type: source.video ? "Video" : undefined,
    text: enough ? text : undefined, quality: enough ? transcript ? "transcript" : full ? "full_article" : "partial_content" : undefined,
    error: enough ? undefined : source.video ? "Trang video chưa cung cấp phụ đề hoặc bản chép lời công khai." : "Không đủ nội dung từ trang để tóm tắt.",
  };
}
