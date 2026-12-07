
import { describe, expect, it, vi } from "vitest";
import { htmlExtractor, parsePublicHtml } from "../../server/extraction/extract";
import { text } from "../fixtures";

const response = (body: string) => ({ status: 200, headers: new Headers({ "Content-Type": "text/html" }), body });

describe("public content extraction", () => {
  it("extracts a finished public HTML article and metadata", () => {
    const html = '<!doctype html><html><head><title>Nguồn thử nghiệm</title><meta name="author" content="Mai"></head><body><nav>Home</nav><article><h1>Nguồn thử nghiệm</h1>' +
      Array.from({ length: 8 }, () => "<p>" + text + "</p>").join("") + "</article></body></html>";
    const result = parsePublicHtml(html, new URL("https://example.org/notes"));
    expect(result).toMatchObject({ title: "Nguồn thử nghiệm", author: "Mai", status: "success_full", quality: "full_article" });
    expect(result.text).toContain(text);
    expect(result.text).not.toContain("Home");
  });
  it("extracts a public short post from structured post markup", () => {
    const data = JSON.stringify({ "@type": "SocialMediaPosting", articleBody: text });
    const result = parsePublicHtml('<script type="application/ld+json">' + data + "</script>", new URL("https://x.com/i/status/12"));
    expect(result).toMatchObject({ status: "success_partial", quality: "verified_post", text });
  });
  it.each([
    ["https://www.facebook.com/reel/12345", 'data-ad-preview="message"', "facebook_visible_post"],
    ["https://www.instagram.com/reel/abcde/", 'data-testid="caption"', "instagram_visible_post"],
    ["https://www.tiktok.com/@creator/video/12345", 'data-e2e="video-desc"', "tiktok_visible_post"],
  ])("keeps the public caption distinct from a transcript at %s", (url, marker, method) => {
    const result = parsePublicHtml("<article><p " + marker + ">" + text + "</p></article>", new URL(url));
    expect(result).toMatchObject({ status: "success_partial", method, quality: "caption", text });
  });
  it("does not treat a title, metadata or YouTube description as a transcript", () => {
    for (const url of ["https://example.org/notes", "https://www.youtube.com/watch?v=abcdefghijk"]) {
      const result = parsePublicHtml('<html><head><title>Tiêu đề</title><meta property="og:description" content="' + text + '"></head></html>', new URL(url));
      expect(result.status).toBe("metadata_only");
      expect(result.text).toBeUndefined();
    }
  });
  it("reports blocked content and tolerates malformed HTML", () => {
    expect(parsePublicHtml("<title>Log in | Facebook", new URL("https://www.facebook.com/login.php")).status).toBe("blocked");
    expect(parsePublicHtml("!<<", new URL("https://example.org/")).status).toBe("needs_input");
  });
  it("revalidates each redirect before passing the target to the transport", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ status: 302, headers: new Headers({ location: "/article" }), body: "" })
      .mockResolvedValueOnce(response("<title>Public</title>"));
    await expect(htmlExtractor(fetcher)("https://example.org/")).resolves.toMatchObject({ status: "metadata_only" });
    expect((fetcher.mock.calls[1][0] as URL).pathname).toBe("/article");
    fetcher.mockClear().mockResolvedValueOnce({ status: 302, headers: new Headers({ location: "https://127.0.0.1/" }), body: "" });
    await expect(htmlExtractor(fetcher)("https://example.org/")).rejects.toMatchObject({ code: "source_unsafe" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("stops long redirect chains and temporary network errors cleanly", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 302, headers: new Headers({ location: "/again" }), body: "" });
    await expect(htmlExtractor(fetcher)("https://example.org/")).rejects.toMatchObject({ code: "source_redirect" });
    expect(fetcher).toHaveBeenCalledTimes(5);
    await expect(htmlExtractor(vi.fn().mockRejectedValue(new DOMException("Timeout", "TimeoutError")))("https://example.org/"))
      .rejects.toMatchObject({ code: "source_network", retryable: true });
  });
  it("reports binary and inaccessible responses", async () => {
    await expect(htmlExtractor(async () => ({ status: 200, headers: new Headers({ "content-type": "application/pdf" }), body: "" }))("https://example.org/file"))
      .resolves.toMatchObject({ status: "needs_input" });
    await expect(htmlExtractor(async () => ({ status: 403, headers: new Headers(), body: "" }))("https://x.com/i/status/12"))
      .resolves.toMatchObject({ status: "blocked" });
  });
});
