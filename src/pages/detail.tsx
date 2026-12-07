
import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, FileText, Pencil, RotateCw, Sparkles } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { articleSchema, categoriesSchema, successSchema } from "../../shared/contracts";
import type { Article, ArticleEdit, Category } from "../../shared/contracts";
import { sufficientText, urlMayGrantAccess } from "../../shared/content";
import { PlatformIcon, ProcessingBadge } from "@/components/article-card";
import { ArticleSourceForm } from "@/components/article-source-form";
import { Button } from "@/components/ui/button";
import { api, withJson } from "@/lib/client";
import { dateLabel, extractionNames, isActive, platformNames, qualityNames, readingNames, useCategories, useSettings } from "@/lib/library";

function EditForm({ article: current, categories, save, cancel, pending }: {
  article: Article; categories: Category[]; save: (changes: ArticleEdit) => void; cancel: () => void; pending: boolean;
}) {
  const [article] = useState(current);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const changes: ArticleEdit = {};
    for (const [key, initial] of [["title", article.title], ["user_notes", article.user_notes], ["short_summary", article.summary?.short_summary ?? ""]] as const) {
      const value = String(form.get(key) ?? "");
      if (value !== initial) changes[key] = value;
    }
    const category = String(form.get("category_id") ?? "") || null;
    if (category !== (article.category?.id ?? null)) changes.category_id = category;
    const tags = String(form.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean);
    if (tags.join(", ") !== article.tags.map((tag) => tag.name).join(", ")) changes.tags = tags;
    const status = String(form.get("reading_status")) as Article["reading_status"];
    if (status !== article.reading_status) changes.reading_status = status;
    if (Object.keys(changes).length === 0) cancel();
    else save(changes);
  }
  return <form className="panel edit-form" onSubmit={submit}>
    <h2>Chỉnh sửa bài viết</h2>
    <label>Tiêu đề<input defaultValue={article.title} name="title" maxLength={500} required /></label>
    <label>Tóm tắt<textarea defaultValue={article.summary?.short_summary} name="short_summary" rows={5} maxLength={10000} /></label>
    <label>Ghi chú cá nhân<textarea defaultValue={article.user_notes} name="user_notes" rows={5} maxLength={20000} /></label>
    <div className="form-row"><label>Danh mục<select name="category_id" aria-label="Danh mục" defaultValue={article.category?.id ?? ""}><option value="">Chưa chọn</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Trạng thái đọc<select defaultValue={article.reading_status} aria-label="Trạng thái đọc" name="reading_status">{Object.entries(readingNames).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div>
    <label>Hashtag, cách nhau bằng dấu phẩy<input defaultValue={article.tags.map((tag) => tag.name).join(", ")} name="tags" maxLength={1850} /></label>
    <div className="actions"><Button type="submit" disabled={pending}>{pending ? "Đang lưu…" : "Lưu thay đổi"}</Button><Button type="button" variant="outline" onClick={cancel}>Hủy</Button></div>
  </form>;
}

export function ArticleDetail() {
  const id = useParams().id!;
  const cache = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const editing = params.get("edit") === "1";
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["article", id],
    queryFn: ({ signal }) => api("/articles/" + id, articleSchema, { signal }),
    refetchInterval: (current) => current.state.data && isActive(current.state.data) ? 3000 : false,
  });
  const categories = useCategories();
  const settings = useSettings();
  function update() {
    void cache.invalidateQueries({ queryKey: ["article", id] });
    void cache.invalidateQueries({ queryKey: ["articles"] });
    void cache.invalidateQueries({ queryKey: ["tags"] });
  }
  const edit = useMutation({
    mutationFn: (change: ArticleEdit) => api("/articles/" + id, articleSchema, withJson("PATCH", change)),
    onSuccess: (data) => { cache.setQueryData(["article", id], data); update(); setParams({}, { replace: true }); setMessage("Đã lưu thay đổi."); },
  });
  const process = useMutation({
    mutationFn: async (action: { mode: "auto" | "extract" | "summarize"; force?: boolean; change?: ArticleEdit }) => {
      if (action.change) await api("/articles/" + id, articleSchema, withJson("PATCH", action.change));
      return api("/articles/" + id + "/reprocess", successSchema, withJson("POST", { mode: action.mode, force: action.force ?? false }));
    },
    onSuccess: (data) => setMessage(data.message),
    onSettled: update,
  });
  const remove = useMutation({
    mutationFn: () => api("/articles/" + id, successSchema, { method: "DELETE" }),
    onSuccess: () => { update(); navigate("/library"); },
  });
  const accept = useMutation({
    mutationFn: async (name: string) => {
      const current = categories.data?.find((category) => category.name.toLowerCase() === name.toLowerCase());
      const category = current ?? await api("/categories", categoriesSchema, withJson("POST", { name }));
      return api("/articles/" + id, articleSchema, withJson("PATCH", { category_id: category.id }));
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ["categories"] }); update(); setMessage("Đã áp dụng danh mục."); },
  });
  if (query.isPending) return <p className="loading" role="status">Đang tải bài viết…</p>;
  if (query.error) return <div className="panel"><Link className="back-link" to="/library"><ArrowLeft size={16} /> Thư viện</Link><p className="feedback error" role="alert">{query.error.message}</p></div>;
  const article = query.data;
  const notice = message || (location.state as { notice?: string } | null)?.notice;
  const manual = article.contents?.find((entry) => entry.content_origin === "manual");
  const quality = article.summary?.source_quality ?? article.source_quality;
  const currentContent = manual?.extracted_text ? manual : article.contents?.find((entry) => entry.content_origin === "remote");
  const sourceChanged = Boolean(currentContent?.content_hash && article.summary?.content_hash && currentContent.content_hash !== article.summary.content_hash);
  const canGenerate = article.contents?.some((entry) => sufficientText(entry.extracted_text ?? "") && (entry.content_origin === "manual" || entry.source_quality));
  const needsConsent = settings.data?.provider === "cloudflare" && (
    sufficientText(manual?.extracted_text ?? "") || [article.original_url, article.extracted_canonical_url].some(urlMayGrantAccess)
  );
  const running = process.isPending || article.ai_status === "pending" || article.ai_status === "processing" || article.ai_status === "waiting_for_quota";
  const extractionError = (article.job?.error_stage === "extraction" ? article.job.last_error : null) ?? article.extraction_error;
  const aiError = article.job?.error_stage === "ai" || (article.ai_status === "failed" && !extractionError) ? article.job?.last_error : null;
  return <div className="detail">
    <Link className="back-link" to="/library"><ArrowLeft size={17} /> Tất cả bài viết</Link>
    <header className="detail-heading">
      <div className="detail-meta"><PlatformIcon platform={article.platform} /><span>{platformNames[article.platform]}</span>{article.author && <span>{article.author}</span>}<span>Lưu {dateLabel(article.saved_at)}</span>{article.published_at && <span>Đăng {dateLabel(article.published_at)}</span>}</div>
      <h1>{article.title}</h1>
      <a className="source-url" href={article.original_url} target="_blank" rel="noopener noreferrer">{article.original_url}</a>
      <div className="actions"><Button asChild><a href={article.original_url} target="_blank" rel="noopener noreferrer">Mở nguồn gốc <ArrowUpRight /></a></Button>
        <Button variant="outline" onClick={() => setParams({ edit: "1" })}><Pencil />Sửa bài</Button>
        <Button variant="outline" disabled={running} onClick={() => process.mutate({ mode: "extract" })}><RotateCw />Thử trích xuất lại</Button>
        {canGenerate && <Button variant="outline" disabled={running} onClick={() => {
          if (needsConsent && !window.confirm("Bạn có quyền gửi nội dung này cho Cloudflare Workers AI và muốn tiếp tục?")) return;
          process.mutate({ mode: "summarize", force: Boolean(article.summary) || Boolean(needsConsent) });
        }}><Sparkles />{article.summary ? "Tạo lại tóm tắt" : "Tạo tóm tắt"}</Button>}
      </div>
    </header>
    {notice && <p className="feedback" role="status">{notice}</p>}
    {(edit.error || process.error || remove.error || accept.error) && <p className="feedback error" role="alert">{(edit.error ?? process.error ?? remove.error ?? accept.error)?.message}</p>}
    {editing && <EditForm key={article.id} article={article} categories={categories.data ?? []} save={(changes) => edit.mutate(changes)} cancel={() => setParams({})} pending={edit.isPending} />}
    <div className="detail-grid">
      <div>
        <section className="panel reading-panel">
          <h2><Sparkles size={21} />Tóm tắt</h2>
          {article.summary?.summary_title && article.summary.summary_title !== article.title && <h3>{article.summary.summary_title}</h3>}
          {article.summary?.short_summary ? <><p className="preserve-lines">{article.summary.short_summary}</p>{article.summary.is_user_edited && <small>Bạn đã chỉnh sửa bản tóm tắt này.</small>}</>
            : <p>{isActive(article) ? "Bài đã lưu và đang chờ kết quả." : "Chưa có bản tóm tắt cho bài này."}</p>}
          {sourceChanged && <p className="feedback">Nội dung nguồn đã thay đổi sau lần tóm tắt. Bạn có thể chọn tạo lại.</p>}
          {extractionError && <p className="feedback" role="status">{extractionError}</p>}
          {article.platform === "tiktok" && article.ai_status === "needs_input" && !canGenerate &&
            settings.data?.automation && !settings.data.automation.tiktok_transcription_enabled &&
            <p>Chép lời TikTok tự động cần cấu hình TranscriptFetch và Workers AI trên máy chủ.</p>}
          {aiError && <p className="feedback error" role="status">{aiError}</p>}
          {canGenerate && settings.data && !settings.data.ai_configured && !aiError && <p className="feedback" role="status">Máy chủ chưa có khóa AI. <Link className="back-link" to="/settings">Xem cài đặt AI</Link></p>}
          {(article.summary?.key_points.length ?? 0) > 0 && <><h3>Ý chính</h3><ul>{article.summary?.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul></>}
          {article.summary?.main_takeaway && <div className="takeaway"><h3>Điều cần nhớ</h3><p>{article.summary.main_takeaway}</p></div>}
        </section>
        <section className="panel reading-panel"><h2><FileText size={20} />Ghi chú cá nhân</h2><p className="preserve-lines">{article.user_notes || "Bạn chưa thêm ghi chú cho bài này."}</p></section>
        <ArticleSourceForm key={article.id + (manual?.extracted_at ?? "")} article={article} canTranscribe={settings.data?.media_transcription_enabled ?? false}
          saving={process.isPending} save={(change) => process.mutate({ mode: "auto", change })} />
      </div>
      <aside className="panel article-facts">
        <h2>Thông tin bài</h2>
        <dl>
          <dt>Trạng thái AI</dt><dd><ProcessingBadge article={article} /></dd>
          <dt>Trích xuất</dt><dd>{extractionNames[article.extraction_status]}</dd>
          {article.extraction_method && <><dt>Nhà cung cấp nguồn</dt><dd>
            {article.extraction_method.startsWith("skimming_") ? "Skimming AI" :
              article.extraction_method.startsWith("transcriptfetch_") ? "TranscriptFetch" : "Trích xuất công khai"}
          </dd></>}
          {article.extraction_method && <><dt>Phương pháp</dt><dd className="text-xs">{article.extraction_method}</dd></>}
          <dt>Nguồn tóm tắt</dt><dd>{quality ? qualityNames[quality] ?? quality : "Chưa có"}</dd>
          {article.summary?.provider && <><dt>AI đã dùng</dt><dd>{article.summary.provider === "skimming" ? "Skimming AI" : article.summary.provider}{article.summary.model && " · " + article.summary.model}</dd>
            <dt>Phiên bản tóm tắt</dt><dd>{article.summary.summary_version} · {dateLabel(article.summary.generated_at)}</dd></>}
          {article.summary?.source_references?.some((url) => url.startsWith("https://")) && <><dt>Tham chiếu tóm tắt</dt><dd>
            {article.summary.source_references.filter((url) => url.startsWith("https://")).map((url, index) =>
              <a className="tag-link" key={url} href={url} target="_blank" rel="noopener noreferrer">Nguồn {index + 1} </a>)}
          </dd></>}
          <dt>Trạng thái đọc</dt><dd>{readingNames[article.reading_status]}</dd>
          {article.content_type && <><dt>Loại nội dung</dt><dd>{article.content_type}</dd></>}
          <dt>Danh mục</dt><dd>{article.category ? <Link to={"/library?category=" + article.category.id} className="category-pill">{article.category.name}</Link> : "Chưa phân loại"}</dd>
          <dt>Hashtag</dt><dd>{article.tags.length ? article.tags.map((tag) => <Link className="tag-link" key={tag.id} to={"/library?tag=" + tag.id}>#{tag.name.replace(/\s+/g, "")} </Link>) : "Chưa có"}</dd>
        </dl>
        {article.suggested_category && <Button variant="outline" size="sm" disabled={accept.isPending} onClick={() => accept.mutate(article.suggested_category!)}>Áp dụng {article.suggested_category}</Button>}
        <Button variant="ghost" className="danger-text" disabled={remove.isPending} onClick={() => { if (window.confirm("Xóa bài và toàn bộ tóm tắt, ghi chú của bài này?")) remove.mutate(); }}>Xóa bài viết</Button>
      </aside>
    </div>
  </div>;
}
