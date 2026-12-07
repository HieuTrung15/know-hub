
import ipaddr from "ipaddr.js";
import type { Platform } from "../../shared/contracts";

const tracking = new Set(["fbclid", "gclid", "dclid", "msclkid", "igsh", "igshid", "mc_cid", "mc_eid", "twclid", "ttclid", "yclid"]);
const internal = /(?:^|\.)(?:localhost|local|internal|lan|home|corp|test|invalid|onion|example)$/i;
const hostMatches = (host: string, root: string) => host === root || host.endsWith("." + root);

export function publicIp(value: string): boolean {
  try {
    const address = ipaddr.process(value);
    if (address.range() !== "unicast") return false;
    if (address.kind() === "ipv6") {
      const [first] = address.toByteArray();
      return first >= 0x20 && first <= 0x3f;
    }
    return true;
  } catch {
    return false;
  }
}

export function safeUrl(input: string | URL): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new Error("Đường dẫn không hợp lệ."); }
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.href.length > 2048) {
    throw new Error("Chỉ hỗ trợ đường dẫn HTTPS công khai, không kèm thông tin đăng nhập.");
  }
  if (!host.includes(".") || internal.test(host) || ipaddr.isValid(host.replace(/^\[|\]$/g, ""))) {
    throw new Error("Không thể sử dụng địa chỉ nội bộ hoặc địa chỉ IP trực tiếp.");
  }
  url.hostname = host;
  return url;
}

export function detectPlatform(host: string): Platform {
  if (["facebook.com", "fb.watch", "fb.com"].some((name) => hostMatches(host, name))) return "facebook";
  if (hostMatches(host, "instagram.com")) return "instagram";
  if (hostMatches(host, "tiktok.com")) return "tiktok";
  if (hostMatches(host, "x.com") || hostMatches(host, "twitter.com")) return "x";
  if (hostMatches(host, "youtube.com") || hostMatches(host, "youtu.be")) return "youtube";
  return "web";
}

export function normalizeUrl(input: string) {
  const url = safeUrl(input.trim());
  const original_url = input.trim();
  const platform = detectPlatform(url.hostname);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_") || tracking.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  const parts = url.pathname.split("/").filter(Boolean);
  let identity: string | undefined;
  let canonical = url.href;
  if (platform === "youtube") {
    const id = hostMatches(url.hostname, "youtu.be") ? parts[0]
      : ["shorts", "embed", "live"].includes(parts[0]) ? parts[1] : url.pathname === "/watch" ? url.searchParams.get("v") : null;
    if (id && /^[\w-]{11}$/.test(id)) {
      identity = id;
      canonical = "https://www.youtube.com/watch?v=" + id;
    }
  }
  if (platform === "instagram" && ["p", "reel", "reels", "tv"].includes(parts[0]) && /^[\w-]{2,80}$/.test(parts[1] ?? "")) {
    identity = parts[1];
    const collection = ["reel", "reels"].includes(parts[0]) ? "reel" : parts[0];
    canonical = "https://www.instagram.com/" + collection + "/" + identity + "/";
  }
  if (platform === "x") {
    const id = parts[parts.indexOf("status") + 1];
    if (parts.includes("status") && /^\d{1,30}$/.test(id ?? "")) {
      identity = id;
      canonical = "https://x.com/i/status/" + id;
    }
  }
  if (platform === "tiktok" && /^@[\w.-]+$/.test(parts[0] ?? "") && parts[1] === "video" && /^\d{1,30}$/.test(parts[2] ?? "")) {
    identity = parts[2];
    canonical = "https://www.tiktok.com/" + parts[0] + "/video/" + identity;
  }
  if (platform === "facebook" && hostMatches(url.hostname, "facebook.com")) {
    const videoId = parts[0] === "reel" ? parts[1] : parts.includes("videos") ? parts[parts.indexOf("videos") + 1] : url.pathname === "/watch/" || url.pathname === "/watch" ? url.searchParams.get("v") : null;
    const postPath = parts.findIndex((part) => part === "posts" || part === "permalink");
    const postId = postPath >= 0 ? parts[postPath + 1]
      : ["/story.php", "/permalink.php"].includes(url.pathname) ? url.searchParams.get("story_fbid") : null;
    if (videoId && /^\d{1,30}$/.test(videoId)) {
      identity = "video:" + videoId;
      canonical = "https://www.facebook.com/watch/?v=" + videoId;
    } else if (postId && /^(?:\d+|pfbid[\w-]+)$/.test(postId)) {
      identity = "post:" + postId;
      url.hostname = "www.facebook.com";
      canonical = url.href;
    }
  }
  return { original_url, canonical_url: canonical, platform, platform_content_id: identity ?? null, title: url.hostname.replace(/^www\./, "") };
}
