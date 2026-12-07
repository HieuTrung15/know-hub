import { describe, expect, it, vi } from "vitest";
import { aiConfiguration } from "../../server/ai/service";
import { eligibleSkimmingUrl } from "../../server/providers/orchestrator";
import { skimmingProvider } from "../../server/providers/skimming";
import { result, text } from "../fixtures";

const url = "https://www.facebook.com/example/posts/123456789";
const env = { SKIMMING_API_KEY: "test-key", SKIMMING_ENABLED: "true" };
const context = () => ({ request: async <T>(_operation: string, action: () => Promise<T>) => action(),
  cached: vi.fn(async () => null as string | null), save: vi.fn(async () => {}) });
const base = { status: "metadata_only", origin: "remote", method: "facebook_public_html", public_url: url } as const;

describe("Skimming official fallback", () => {
  it("uses the matching official endpoints and saves a referenced summary without pretending it is source text", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ file_id: "known-id" }))
      .mockResolvedValueOnce(Response.json({ answer: JSON.stringify({ ...result, source_quality: "provider_summary", source_readable: true }),
        sources: [{ url }] }));
    const calls = context();
    const output = await skimmingProvider(env, fetcher).extract(url, calls);
    expect(output).toMatchObject({ file_id: "known-id", summary: { quality: "provider_summary", provider: "skimming", references: [url] } });
    expect(output?.source).toBeUndefined();
    expect(calls.save).toHaveBeenCalledWith("known-id");
    expect(fetcher.mock.calls.map(([address]) => new URL(String(address)).pathname)).toEqual([
      "/back/source/v1/api/website", "/back/chat/v1/api/website/facebook",
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({ file_id: "known-id", streaming: false });
  });
  it("reuses the saved file ID and rejects unreadable or unreferenced answers", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ answer: JSON.stringify({ ...result, source_readable: false }) }));
    const calls = context();
    calls.cached.mockResolvedValue("known-id");
    await expect(skimmingProvider(env, fetcher).extract(url, calls)).rejects.toMatchObject({ code: "skimming_no_content" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(calls.save).not.toHaveBeenCalled();
  });
  it("uses explicit source text when the ingest response supplies it", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ file_id: "known-id", transcript: text }));
    const output = await skimmingProvider(env, fetcher).extract(url, context());
    expect(output).toMatchObject({ source: { quality: "transcript", text, method: "skimming_transcript" } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([[401, "skimming_key", false], [429, "skimming_rate", true], [503, "skimming_unavailable", true]])(
    "classifies HTTP %s", async (status, code, retryable) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
      await expect(skimmingProvider(env, fetcher).extract(url, context())).rejects.toMatchObject({ code, retryable });
    },
  );
  it("requires an observed public URL and excludes a different post, protected routes, TikTok and Reels", () => {
    expect(eligibleSkimmingUrl(url, base, env)).toBe(url);
    expect(eligibleSkimmingUrl(url, { ...base, public_url: undefined }, env)).toBeUndefined();
    expect(eligibleSkimmingUrl(url, { ...base, status: "blocked" }, env)).toBeUndefined();
    for (const candidate of [url + "?access_token=mock", "https://www.facebook.com/reel/1234",
      "https://www.tiktok.com/@user/video/1234", "https://www.facebook.com/example/posts/54321"]) {
      expect(eligibleSkimmingUrl(candidate, base, env)).toBeUndefined();
    }
  });
  it("uses Workers AI in Free Only Mode and does not substitute paid AI", () => {
    expect(aiConfiguration({ AI_FREE_ONLY: "true", OPENAI_API_KEY: "test-key" }, "openai")).toMatchObject({ name: "cloudflare", configured: false });
    expect(aiConfiguration({ AI_FREE_ONLY: "true", CLOUDFLARE_AI_FREE_ACCOUNT: "true", AI: { run: async () => ({}) } }, "anthropic"))
      .toMatchObject({ name: "cloudflare", configured: true });
  });
});
