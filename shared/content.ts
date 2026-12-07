export function sufficientText(text = "", minWords = 7) {
  const prose = text.replace(/https?:\/\/\S+/gi, "").trim();
  return prose.length >= 35 && (prose.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= minWords;
}

export const maxMediaBytes = 4 * 1024 * 1024;
export const mediaExtensions = ["mp3", "mp4", "m4a", "wav", "webm", "flac", "ogg", "mpeg", "mpga"];

export const captureIdentityKeys = ["id", "v", "fbid", "story_fbid", "post_id", "video_id", "article_id", "p", "thread_id"];

export function captureUrl(input: string) {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid capture URL");
  url.hash = "";
  for (const key of Array.from(url.searchParams.keys())) {
    if (!captureIdentityKeys.includes(key)) url.searchParams.delete(key);
  }
  return url.href;
}

export function urlMayGrantAccess(input: string | null | undefined) {
  if (!input) return false;
  try {
    const url = new URL(input);
    const authParam = /^(?:access_token|refresh_token|id_token|token|auth|authorization|session|session_id|sessionid|sig|signature|jwt|key|api_key|password|credential|x-amz-.+|x-goog-.+)$/i;
    return Boolean(url.username || url.password) || Array.from(url.searchParams.keys()).some((key) => authParam.test(key));
  } catch { return true; }
}
