
import { text } from "./fixtures";

export const publicPost = "https://www.facebook.com/example/posts/123456789";
export const sharedPost = "https://www.facebook.com/share/p/example/";
export const previewOnly = "https://www.facebook.com/groups/123456789/posts/234567890/";
export const privatePost = "https://www.facebook.com/groups/123456789/posts/345678901/";
export const hydratedPost = "https://www.facebook.com/groups/123456789/permalink/456789012/";
export const publicArticle = "https://example.org/public-article";
export const skimmingArticle = "https://docs.example.com/provider-summary";
export const captionedVideo = "https://example.org/captioned";
export const uncaptionedVideo = "https://www.youtube.com/watch?v=abcdefghijk";
export const retryUrl = "https://example.org/source-retry";
export const aiFailure = "https://example.org/provider-failure";
export const captionUrl = "https://example.org/vi.vtt";

const page = (title: string, body: string, extra = "") =>
  "<!doctype html><html><head><title>" + title + "</title>" + extra + "</head><body>" + body + "</body></html>";
const article = (title: string) => page(title, "<nav>Đăng ký</nav><article><h1>" + title + "</h1>" +
  Array.from({ length: 6 }, (_, i) => "<p>Phần " + (i + 1) + ". " + text + "</p>").join("") + "</article>");
const response = (body: string, type = "text/html", status = 200) => ({ status, headers: new Headers({ "content-type": type }), body });
const meta = '<meta property="og:description" content="' + text + '">';

export function facebookPermalinkData(id: string, message = text, query = "adp_GroupsCometLoggedOutPermalinkQueryRelayPreloader_fixture") {
  const story = {
    __typename: "Story", post_id: id,
    permalink_url: "https://www.facebook.com/groups/123456789/posts/" + id + "/",
    comet_sections: { content: { story: { post_id: id, message: { text: message } } } },
  };
  const prefetched = ["RelayPrefetchedStreamCache", "next", [], [
    query, { __bbox: { result: { data: { node_v2: story } } } },
  ]];
  const data = { require: [["ScheduledServerJSWithCSS", "handle", [], [{ __bbox: { require: [prefetched] } }]]] };
  return '<script type="application/json" data-sjs>' + JSON.stringify(data) + '</script>';
}

export function makeExtractionTransport() {
  let retried = false;
  return async (url: URL) => {
    switch (url.href) {
      case sharedPost: return { status: 302, headers: new Headers({ location: publicPost }), body: "" };
      case publicPost: return response(page("Bài Facebook công khai", '<main><div role="article"><div data-ad-comet-preview="message">' + text +
        '</div><div aria-label="Bình luận"><div data-ad-comet-preview="message">Không lấy bình luận.</div></div></div></main>'));
      case previewOnly: return response(page("Bài Facebook chỉ có metadata", "", meta));
      case hydratedPost: return response(page("Bài Facebook tải qua trình duyệt", '<div id="root"></div>',
        '<meta property="og:type" content="video.other">' + meta + facebookPermalinkData("456789012")));
      case privatePost: return response(page("Bài nhóm bị hạn chế", "<main><h1>You must join this group to see posts.</h1></main>", meta));
      case publicArticle: return response(article("Toàn văn công khai"));
      case skimmingArticle: return response(page("Bài có tóm tắt Skimming", "", meta));
      case captionedVideo: return response(page("Video có phụ đề", '<main><video><track kind="captions" srclang="vi" src="/vi.vtt"></video></main>'));
      case captionUrl: return response("WEBVTT\n\n00:00:00.000 --> 00:00:09.000\n" + text + "\n\n", "text/vtt");
      case uncaptionedVideo: return response(page("Video không có phụ đề", "", meta));
      case aiFailure: return response(article("Bài cần thử lại AI"));
      case retryUrl: {
        const result = retried ? response(article("Đã trích xuất khi thử lại")) : response(page("Nguồn đang thử lại", "", meta));
        retried = true;
        return result;
      }
      default: return response(page("Bài đọc thử", "", meta));
    }
  };
}
