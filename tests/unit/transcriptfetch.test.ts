import { describe, expect, it, vi } from "vitest";
import { officialMetadata } from "../../server/extraction/extract";
import { normalizeUrl } from "../../server/extraction/urls";
import { transcriptFetch } from "../../server/providers/transcriptfetch";
import { text } from "../fixtures";

const id = "7711012962370112820";
const video = "https://www.tiktok.com/@lap_trinh_vn/video/" + id;
const env = { TRANSCRIPTFETCH_API_KEY: "test-credential", TRANSCRIPTFETCH_FREE_ACCOUNT: "true" };
const metadata = { origin: "remote", status: "metadata_only", method: "tiktok_oembed", tiktok_embed_url: video } as const;
const result = { ok: true, data: { kind: "transcript", video_id: id, url: video, platform: "tiktok", source: "audio", text } };

describe("automatic TikTok transcripts", () => {
  it("only attests a TikTok video when official oEmbed identifies the same video", async () => {
    const metadataFor = (embed_product_id: string) => officialMetadata(video, async () => Response.json({ type: "video", embed_product_id }));
    expect((await metadataFor(id))?.tiktok_embed_url).toBe(video);
    expect((await metadataFor("99999"))?.tiktok_embed_url).toBeUndefined();
    expect(normalizeUrl(video + "?is_from_webapp=1&sender_device=pc&web_id=999").canonical_url).toBe(video);
  });
  it("normalizes an audio transcript and uses the same idempotency key for a retry", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(result));
    for (let i = 0; i < 2; i++) {
      await expect(transcriptFetch(env, video, metadata, "job-123", fetcher)).resolves
        .toMatchObject({ quality: "transcript", content_type: "Video", method: "transcriptfetch_audio", text });
    }
    const posts = fetcher.mock.calls.filter((args) => args[1]?.method === "POST");
    expect(posts.map(([, request]) => new Headers(request?.headers).get("idempotency-key"))).toEqual(["hub-tiktok-job-123", "hub-tiktok-job-123"]);
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ video, mode: "auto", timestamps: false });
  });
  it("polls an async job on the fixed API host and keeps original captions as a transcript", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true, status: "processing", job_id: "asr_123", poll_url: "https://example.org/ignore" }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ ...result, status: "completed", job_id: "asr_123", data: { ...result.data, source: "captions" } }));
    await expect(transcriptFetch(env, video, metadata, "job-123", fetcher)).resolves.toMatchObject({ quality: "transcript", method: "transcriptfetch_captions" });
    expect(String(fetcher.mock.calls[1][0])).toBe("https://transcriptfetch.com/api/v2/transcripts/jobs/asr_123");
  });
  it("keeps protected, unverified, private-parameter, and unsupported sources out of the API", async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const input of [
      [env, video, { ...metadata, status: "blocked" }],
      [env, video, { ...metadata, tiktok_embed_url: undefined }],
      [env, video + "?access_token=example", metadata],
      [env, "https://www.tiktok.com/@other/video/987654", metadata],
      [{ ...env, TRANSCRIPTFETCH_FREE_ACCOUNT: "false" }, video, metadata],
    ] as const) {
      await expect(transcriptFetch(input[0], input[1], input[2], "job-123", fetcher)).resolves.toBeUndefined();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("blocks processing with no credits and rejects another video's transcript", async () => {
    const noCredits = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 402 }));
    await expect(transcriptFetch(env, video, metadata, "job-123", noCredits)).rejects.toMatchObject({ code: "transcriptfetch_quota", retryable: false });
    expect(noCredits).toHaveBeenCalledTimes(1);
    const wrongId = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...result, data: { ...result.data, video_id: "1234567" } }));
    await expect(transcriptFetch(env, video, metadata, "job-123", wrongId)).rejects.toMatchObject({ code: "transcriptfetch_source" });
  });
});
