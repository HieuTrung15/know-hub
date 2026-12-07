import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Clipboard } from "lucide-react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { captureResultSchema } from "../../shared/contracts";
import { captureIdentityKeys, captureUrl, sufficientText } from "../../shared/content";
import { Button } from "@/components/ui/button";
import { api, withJson } from "@/lib/client";

export function captureBookmarklet(origin: string) {
  const destination = JSON.stringify(new URL("/capture", origin).href);
  const keys = JSON.stringify(captureIdentityKeys);
  return "javascript:(()=>{const text=window.getSelection()?.toString().trim();" +
    "if(!text){alert('Hãy bôi đen nội dung muốn lưu rồi bấm bookmark.');return;}" +
    "if(location.protocol!=='https:'){alert('Hãy mở bài viết qua HTTPS.');return;}" +
    "const source=new URL(location.href);source.hash='';source.username='';source.password='';" +
    "for(const key of Array.from(source.searchParams.keys())){if(!" + keys + ".includes(key))source.searchParams.delete(key);}" +
    "const url=new URL(" + destination + ");" +
    "url.hash=new URLSearchParams({url:source.href.slice(0,2048),title:document.title.slice(0,500),text:text.slice(0,8000)}).toString();" +
    "window.open(url.href,'_blank','noopener,noreferrer');})();void 0";
}

export function CaptureBookmark() {
  const [notice, setNotice] = useState("");
  const bookmark = captureBookmarklet(window.location.origin);
  return <section className="panel management">
    <h2><Bookmark size={19} />Lưu đoạn đã chọn từ trình duyệt</h2>
    <p>Kéo nút bên dưới vào thanh dấu trang. Khi đang đọc, bôi đen phần bạn muốn lưu và bấm dấu trang. Knowledge Hub mở bản xem trước để bạn xác nhận.</p>
    <div className="actions mt-3">
      <Button asChild variant="outline"><a draggable ref={(node) => { node?.setAttribute("href", bookmark); }}
        onClick={(event) => { event.preventDefault(); setNotice("Hãy kéo nút này vào thanh dấu trang của trình duyệt."); }}><Bookmark />Lưu vào Knowledge Hub</a></Button>
      <Button variant="ghost" onClick={async () => {
        try { await navigator.clipboard.writeText(bookmark); setNotice("Đã sao chép. Dán vào ô URL của dấu trang mới."); }
        catch { setNotice("Không thể sao chép tự động. Hãy kéo nút vào thanh dấu trang."); }
      }}><Clipboard />Sao chép mã dấu trang</Button>
    </div>
    {notice && <p className="feedback" role="status">{notice}</p>}
  </section>;
}

export function CapturePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [initial] = useState(() => new URLSearchParams(location.hash.slice(1)));
  const [url, setUrl] = useState(() => {
    try { return captureUrl(initial.get("url") ?? "").slice(0, 2048); } catch { return ""; }
  });
  const [title, setTitle] = useState(initial.get("title")?.slice(0, 500) || "Đoạn đã chọn");
  const [text, setText] = useState(initial.get("text")?.slice(0, 8000) ?? "");
  useEffect(() => { if (location.hash) navigate("/capture", { replace: true }); }, [location.hash, navigate]);

  const save = useMutation({
    mutationFn: () => api("/capture", captureResultSchema, withJson("POST", { url, title, text })),
    onSuccess: ({ id, message }) => {
      void cache.invalidateQueries({ queryKey: ["articles"] });
      void cache.invalidateQueries({ queryKey: ["article", id] });
      navigate("/articles/" + id, { replace: true, state: { notice: message } });
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate();
  }
  return <>
    <div className="page-heading"><h1>Lưu đoạn đã chọn</h1><p>Xem lại văn bản trước khi lưu và gửi cho AI.</p></div>
    <form className="panel edit-form management" onSubmit={submit}>
      <label>URL nguồn<input type="url" maxLength={2048} value={url} onChange={(e) => setUrl(e.target.value)} required /></label>
      <label>Tiêu đề<input maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
      <label>Đoạn trích<textarea value={text} maxLength={8000} rows={9} onChange={(e) => setText(e.target.value)} required /></label>
      <div className="actions"><Button type="submit" disabled={save.isPending || !sufficientText(text)}>Lưu đoạn trích và xử lý</Button>
        <Button asChild variant="ghost"><Link to="/settings">Hủy</Link></Button></div>
      {save.error && <p className="feedback error" role="alert">{save.error.message}</p>}
    </form>
  </>;
}
