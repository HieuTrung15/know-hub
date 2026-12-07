import { parseHTML } from "linkedom";
import { sufficientText } from "../../shared/content";
import { detectPlatform, normalizeUrl, safeUrl } from "./urls";

export function externalUrl(value: string | null | undefined, base: URL): string | undefined {
  if (!value) return;
  try { return safeUrl(new URL(value, base)).href; } catch { return; }
}

export function simpleText(value: unknown, max: number) {
  if (typeof value !== "string") return;
  return value.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
}

export function paragraphs(value: unknown) {
  if (typeof value !== "string") return;
  return value.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 80_000) || undefined;
}

const hiddenSelector = '[hidden], [aria-hidden="true"], [inert], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i]';
const unwanted = hiddenSelector + ', script, style, noscript, template, nav, aside, [role=complementary], [role=menu], [data-testid*=comment i], [aria-label*=comment i], [aria-label*="bình luận" i], [data-ad-preview="advertisement"], [role=dialog]';

export function visible(node: Element) {
  return !node.closest(unwanted);
}

export function visibleText(node: Element) {
  if (!visible(node)) return;
  const clone = node.cloneNode(true) as Element;
  for (const child of clone.querySelectorAll(unwanted)) child.remove();
  for (const child of clone.querySelectorAll("br,p,div,li,blockquote")) child.append("\n");
  return paragraphs(clone.textContent);
}

function identity(value: string, base: URL) {
  const url = externalUrl(value, base);
  if (!url) return;
  const normalized = normalizeUrl(url);
  return normalized.platform !== detectPlatform(base.hostname) ? undefined : normalized.platform_content_id ?? normalized.canonical_url;
}

function postIds(node: Element, base: URL) {
  return Array.from(node.querySelectorAll("a[href]")).flatMap((link) => {
    const url = externalUrl(link.getAttribute("href"), base);
    if (!url) return [];
    const normalized = normalizeUrl(url);
    return normalized.platform === detectPlatform(base.hostname) && normalized.platform_content_id ? [normalized.platform_content_id] : [];
  });
}

export function visiblePost(source: SourceDocument, selector: string) {
  const { document, url, metadata } = source;
  const nodes = Array.from(document.querySelectorAll(selector)).filter(visible);
  const target = normalizeUrl(url.href).platform_content_id;
  const items = nodes.flatMap((node) => {
    if (nodes.some((outer) => outer !== node && outer.contains(node))) return [];
    const root = node.closest('article,[role="article"]') ?? node;
    const ids = target ? postIds(root, url) : [];
    const text = visibleText(node);
    return sufficientText(text) && simpleText(text, 500) !== metadata.title ? [{ text, ids }] : [];
  });

  if (target) {
    const matched = items.filter(({ ids }) => ids.includes(target));
    if (matched.length === 1) return matched[0].text;
  }
  if (items.length !== 1 || (target && items[0].ids.length > 0)) return;
  return items[0].text;
}

export function structured(source: SourceDocument, types: string[], fields: string[]) {
  const candidates: unknown[] = [];
  for (const script of source.document.querySelectorAll('script[type="application/ld+json"]')) {
    if (!script.textContent || script.textContent.length > 300_000) continue;
    try { candidates.push(JSON.parse(script.textContent)); } catch { /* Invalid metadata. */ }
  }
  const usable = [];
  const wanted = identity(source.url.href, source.url);
  for (let index = 0; index < candidates.length && index < 100; index++) {
    const candidate = candidates[index];
    if (Array.isArray(candidate)) {
      candidates.push(...candidate.slice(0, 50));
      continue;
    }
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    if (Array.isArray(item["@graph"])) candidates.push(item["@graph"]);
    if (![item["@type"]].flat().some((type) => typeof type === "string" && types.includes(type.split("/").at(-1) ?? ""))) continue;
    if (item.isAccessibleForFree === false || item.isAccessibleForFree === "false") continue;
    const reference = item.url ?? (typeof item.mainEntityOfPage === "string" ? item.mainEntityOfPage
      : (item.mainEntityOfPage as { "@id"?: unknown } | undefined)?.["@id"]);
    const actual = typeof reference === "string" ? identity(reference, source.url) : undefined;
    if (typeof reference === "string" && (!actual || (actual !== wanted && actual !== identity(source.metadata.canonical_url, source.url)))) continue;
    for (const field of fields) {
      const text = paragraphs(item[field]);
      if (!sufficientText(text) || simpleText(text, 500) === source.metadata.title) continue;
      usable.push({ field, text, matched: Boolean(actual) });
      break;
    }
  }
  const matched = usable.filter((item) => item.matched);
  if (matched.length === 1) return matched[0];
  if (usable.length === 1) return usable[0];
}

export function readDocument(html: string, url: URL) {
  const { document } = parseHTML(html);
  const values = new Map<string, string>();
  for (const node of document.querySelectorAll("meta[content]")) {
    const key = (node.getAttribute("property") ?? node.getAttribute("name") ?? "").toLowerCase();
    const value = node.getAttribute("content");
    if (key && value && !values.has(key)) values.set(key, value);
  }
  const meta = (...keys: string[]) => keys.map((key) => values.get(key)).find(Boolean);
  const time = meta("article:published_time", "datepublished", "date") ?? document.querySelector("article time[datetime]")?.getAttribute("datetime") ?? "";
  const published = Date.parse(time);
  const canonical = externalUrl(document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? meta("og:url"), url);
  const platform = detectPlatform(url.hostname);
  const related = canonical && (platform === "web" ? new URL(canonical).hostname.replace(/^www\./, "") === url.hostname.replace(/^www\./, "")
    : detectPlatform(new URL(canonical).hostname) === platform);
  const videos = Array.from(document.querySelectorAll("video")).filter(visible);
  const track = videos.length === 1 ? Array.from(videos[0].querySelectorAll('track[kind="captions"], track[kind="subtitles"]')).filter(visible) : [];
  const selected = track.find((element) => /^vi(?:-|$)/i.test(element.getAttribute("srclang") ?? ""))
    ?? track.find((element) => element.hasAttribute("default")) ?? track[0];
  return {
    document, url, meta, platform,
    video: videos.length > 0 || /\/(?:reels?|videos?|watch|shorts|video)(?:\/|$)/i.test(url.pathname) || Boolean(meta("og:type")?.startsWith("video")),
    track: externalUrl(selected?.getAttribute("src"), url),
    metadata: {
      title: simpleText(meta("og:title", "twitter:title") ?? document.querySelector("title")?.textContent, 500),
      author: simpleText(meta("author", "article:author"), 300),
      description: simpleText(meta("og:description", "twitter:description", "description"), 1500),
      thumbnail_url: externalUrl(meta("og:image:secure_url", "og:image", "twitter:image"), url),
      published_at: Number.isNaN(published) ? undefined : new Date(published).toISOString(),
      canonical_url: related && canonical ? canonical : url.href,
    },
  };
}

export type SourceDocument = ReturnType<typeof readDocument>;
