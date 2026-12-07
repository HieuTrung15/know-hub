
import { describe, expect, it, vi } from "vitest";
import { htmlExtractor, officialMetadata, parsePublicHtml } from "../../server/extraction/extract";
import { captionedVideo, facebookPermalinkData, hydratedPost, makeExtractionTransport, previewOnly, privatePost, sharedPost, uncaptionedVideo } from "../extraction-fixtures";
import { captureUrl } from "../../shared/content";

describe("platform extraction regressions", () => {
  it("follows a public Facebook share redirect and reads the visible post without comments", async () => {
    const result = await htmlExtractor(makeExtractionTransport())(sharedPost);
    expect(result).toMatchObject({ status: "success_partial", method: "facebook_visible_post", quality: "verified_post" });
    expect(result.text).toContain("Nhóm phát triển");
    expect(result.text).not.toContain("bình luận");
  });
  it("distinguishes a denied group from an accessible metadata shell", async () => {
    const extract = htmlExtractor(makeExtractionTransport());
    await expect(extract(previewOnly)).resolves.toMatchObject({ status: "metadata_only", method: "facebook_public_html" });
    await expect(extract(privatePost)).resolves.toMatchObject({ status: "blocked", method: "access_restricted" });
  });
  it("uses the text of the matching Facebook group post delivered in logged-out page data", async () => {
    const result = await htmlExtractor(makeExtractionTransport())(hydratedPost);
    expect(result).toMatchObject({ status: "success_partial", method: "facebook_public_post_data",
      quality: "verified_post", content_type: "Bài đăng" });
    expect(result.text).toContain("Nhóm phát triển");
  });
  it("falls back to the declared permalink when the share response only has metadata", async () => {
    const permalink = "https://www.facebook.com/groups/123456789/posts/456789012/";
    const transport = vi.fn(async (url: URL) => ({
      status: 200, headers: new Headers({ "content-type": "text/html" }),
      body: url.href === hydratedPost ? '<title>Facebook</title><link rel="canonical" href="' + permalink + '">' :
        '<title>Bài Facebook công khai</title>' + facebookPermalinkData("456789012"),
    }));
    await expect(htmlExtractor(transport)(hydratedPost)).resolves.toMatchObject({
      status: "success_partial", method: "facebook_public_post_data", canonical_url: permalink,
    });
    expect(transport.mock.calls.map(([url]) => url.href)).toEqual([hydratedPost, permalink]);
  });
  it("does not fall back to a permalink for a different Facebook post", async () => {
    const transport = vi.fn(async () => ({
      status: 200, headers: new Headers({ "content-type": "text/html" }),
      body: '<title>Facebook</title><link rel="canonical" href="' + privatePost + '">',
    }));
    await expect(htmlExtractor(transport)(hydratedPost)).resolves.toMatchObject({ status: "metadata_only" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("ignores wrong posts, unrecognized preloads, and pages with access gates", () => {
    const url = new URL(hydratedPost);
    const page = "<title>Bài Facebook</title>";
    const wrong = facebookPermalinkData("987654321");
    const otherQuery = facebookPermalinkData("456789012", undefined, "LoggedInFeedQuery");
    const correct = facebookPermalinkData("456789012");
    expect(parsePublicHtml(page + wrong + otherQuery, url)).toMatchObject({ status: "metadata_only" });
    expect(parsePublicHtml(page + correct + '<main>You must join this group to see posts.</main>', url)).toMatchObject({ status: "blocked" });
    expect(parsePublicHtml(page + correct + facebookPermalinkData("456789012",
      "Hai bản dữ liệu trả về văn bản khác nhau; không thể xác định văn bản nào là nguồn phù hợp."), url)).toMatchObject({ status: "metadata_only" });
  });
  it("downloads a declared public track and never promotes video description to transcript", async () => {
    const extract = htmlExtractor(makeExtractionTransport());
    await expect(extract(captionedVideo)).resolves.toMatchObject({ status: "success_partial", quality: "transcript", method: "public_caption_track" });
    await expect(extract(uncaptionedVideo)).resolves.toMatchObject({ status: "metadata_only" });
  });
  it("classifies a removed source independently of login", async () => {
    const result = await htmlExtractor(async () => ({ status: 410, headers: new Headers(), body: "" }))("https://example.org/removed");
    expect(result.status).toBe("unavailable");
  });
  it("treats successful Meta oEmbed as metadata and strips embed HTML from processing", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ type: "rich", html: '<blockquote>Private-looking markup</blockquote>' }));
    const result = await officialMetadata("https://www.facebook.com/example/posts/123456789", fetcher);
    expect(result).toMatchObject({ status: "metadata_only", method: "facebook_oembed" });
    expect(result?.text).toBeUndefined();
    expect(String(fetcher.mock.calls[0][0])).toContain("graph.facebook.com/v27.0/oembed_post");
  });
  it("ignores hidden post content and unrelated post cards", () => {
    const hidden = '<div role="article" hidden><div data-ad-preview="message">Đây là một bài khác đủ dài để AI có thể hiểu được và tạo tóm tắt.</div></div>';
    expect(parsePublicHtml("<title>Post title</title>" + hidden, new URL(previewOnly)).status).toBe("metadata_only");
    const unrelated = '<div role="article"><a href="/example/posts/999999999">Post</a><div data-ad-preview="message">Đây là một bài khác đủ dài để AI có thể hiểu được và tạo tóm tắt.</div></div>';
    expect(parsePublicHtml("<title>Post title</title>" + unrelated, new URL(previewOnly)).status).toBe("metadata_only");
  });
  it("keeps only content identifier parameters in the browser capture URL", () => {
    expect(captureUrl("https://www.facebook.com/story.php?story_fbid=42&id=53&access_token=fake&session=fake#id_token=fake"))
      .toBe("https://www.facebook.com/story.php?story_fbid=42&id=53");
    expect(() => captureUrl("https://user:password@example.org/post")).toThrow();
  });
  it("does not use challenge text or an article body marked as restricted", () => {
    const url = new URL("https://example.org/news");
    expect(parsePublicHtml('<title>Just a moment...</title><form id="challenge-form">Please confirm you can access the page.</form>', url).status).toBe("blocked");
    const markup = JSON.stringify({ "@type": "NewsArticle", isAccessibleForFree: false,
      articleBody: "Đây là một bản tin có nội dung đủ dài nhưng bên xuất bản yêu cầu quyền đọc toàn văn." });
    expect(parsePublicHtml('<title>Bản tin</title><script type="application/ld+json">' + markup + "</script><main>Đăng ký để xem bài.</main>", url))
      .toMatchObject({ status: "blocked", method: "access_restricted" });
  });
});
