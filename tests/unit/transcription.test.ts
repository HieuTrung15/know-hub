
import { describe, expect, it, vi } from "vitest";
import { maxMediaBytes } from "../../shared/content";
import { readMedia, transcribeMedia } from "../../server/ai/transcription";
import { text } from "../fixtures";

function upload(name: string, type: string, bytes = 8) {
  const data = new FormData();
  data.set("media", new File([new Uint8Array(bytes)], name, { type }));
  return new Request("http://localhost/api/articles/test/transcribe", { method: "POST", body: data });
}

describe("user-selected file transcription", () => {
  it("rejects oversized multipart bodies and invalid media formats", async () => {
    await expect(readMedia(upload("too-large.mp4", "video/mp4", maxMediaBytes + 1))).rejects.toMatchObject({ code: "media_size" });
    await expect(readMedia(upload("page.mp3", "text/html"))).rejects.toMatchObject({ code: "media_format" });
    await expect(readMedia(upload("page.svg", "image/svg+xml"))).rejects.toMatchObject({ code: "media_format" });
  });
  it("requires server opt-in, then sends only the selected file to transcription", async () => {
    const file = await readMedia(upload("audio.mp3", "audio/mpeg"));
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => String(url) === "data:," ? new Response() : Response.json({ text }));
    await expect(transcribeMedia(file, { OPENAI_API_KEY: "mock" }, fetcher)).rejects.toMatchObject({ code: "media_disabled" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(transcribeMedia(file, { OPENAI_API_KEY: "mock", MEDIA_TRANSCRIPTION_ENABLED: "true" }, fetcher)).resolves.toEqual({ text });
    const sent = fetcher.mock.calls.find(([url]) => String(url).includes("/audio/transcriptions"));
    expect(sent).toBeDefined();
    const body = sent?.[1]?.body;
    expect(body instanceof FormData && body.get("model")).toBe("gpt-transcribe");
  });
});
