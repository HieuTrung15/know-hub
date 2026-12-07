
import type { ExtractionResult } from "./extract";

export function mergeMetadata(result: ExtractionResult, official: ExtractionResult | null): ExtractionResult {
  if (!official) return result;
  return {
    ...result, status: "metadata_only", method: result.method + "+" + official.method,
    title: official.title ?? result.title, author: official.author ?? result.author,
    thumbnail_url: official.thumbnail_url ?? result.thumbnail_url,
    tiktok_embed_url: official.tiktok_embed_url,
    content_type: result.content_type ?? official.content_type, error: result.error ?? official.error,
  };
}
