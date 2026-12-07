
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bookmark, BookOpenText, Clipboard, Folder, Inbox, Link2, Plus, Search, SlidersHorizontal, Sparkles } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { bulkResultSchema, saveResultSchema } from "../../shared/contracts";
import type { Article } from "../../shared/contracts";
import { ArticleCard } from "@/components/article-card";
import { Button } from "@/components/ui/button";
import { api, withJson } from "@/lib/client";
import { aiNames, extractionNames, platformNames, readingNames, sortNames, useArticles, useCategories, useSettings, useTags } from "@/lib/library";

export function QuickSave() {
  const [params, setParams] = useSearchParams();
  const share = params.get("share");
  const shareToken = params.get("share_token");
  const [value, setValue] = useState(share ?? "");
  const [feedback, setFeedback] = useState("");
  const [invalid, setInvalid] = useState<string[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const shared = useRef<string | null>(null);
  const cache = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: async ({ links, token }: { links: string[]; token?: string }) => {
      if (links.length > 50) throw new Error("Mỗi lượt chỉ hỗ trợ tối đa 50 link.");
      const headers = token ? { "x-hub-share": token } : undefined;
      return links.length === 1
        ? { items: [await api("/articles", saveResultSchema, { ...withJson("POST", { url: links[0] }), headers })], invalid: [] }
        : await api("/articles/bulk", bulkResultSchema, withJson("POST", { urls: links }));
    },
    onSuccess: ({ items, invalid: skipped }) => {
      if (share) setParams({}, { replace: true });
      setValue(skipped.map((item) => item.url).join("\n"));
      setInvalid(skipped.map((item) => item.url + " — " + item.message));
      if (items.length === 1 && items[0].duplicate && !skipped.length) {
        navigate("/articles/" + items[0].id, { state: { notice: "Link này đã có trong thư viện." } });
        return;
      }
      setFeedback(items.length === 1 && !skipped.length ? "Đã lưu vào thư viện. AI đang xử lý nội dung."
        : "Đã lưu " + items.filter((item) => !item.duplicate).length + " link · " + items.filter((item) => item.duplicate).length + " trùng · " + skipped.length + " lỗi.");
      void cache.invalidateQueries({ queryKey: ["articles"] });
    },
  });
  useEffect(() => {
    if (!share) { shared.current = null; return; }
    const shareId = share + (shareToken ?? "");
    if (shared.current === shareId) return;
    shared.current = shareId;
    setValue(share);
    if (shareToken) save.mutate({ links: [share], token: shareToken });
  }, [share, shareToken, save.mutate]);
  function submit(event: FormEvent) {
    event.preventDefault();
    setFeedback("");
    setInvalid([]);
    save.mutate({ links: value.trim().split(/\s+/).filter(Boolean) });
  }
  async function clipboard() {
    try {
      const text = await navigator.clipboard.readText();
      setValue((current) => current.trim() ? current.trim() + "\n" + text.trim() : text.trim());
    } catch { setFeedback("Dán link trực tiếp vào ô nhập bằng bàn phím."); }
    input.current?.focus();
  }
  return <section className="quick-save" aria-labelledby="save-heading">
    <div className="quick-save-art" aria-hidden="true"><div /><div /><div /><span><Link2 size={40} strokeWidth={1.65} /></span></div>
    <div className="save-heading">
      <div className="hero-icon"><Link2 size={23} /></div>
      <div><h2 id="save-heading">Lưu link mới</h2><p>Dán link để lưu ngay. AI tự tóm tắt khi đọc được nội dung công khai.</p></div>
    </div>
    <form onSubmit={submit} className="save-form">
      <label className="sr-only" htmlFor="quick-links">Link cần lưu</label>
      <textarea ref={input} id="quick-links" value={value} onChange={(e) => setValue(e.target.value)} rows={1} required
        maxLength={102450} placeholder="Dán link Facebook, TikTok, Reels, X hoặc bài viết bạn muốn lưu..." />
      <Button type="button" variant="outline" className="paste-button" aria-label="Dán từ bộ nhớ tạm" onClick={() => { void clipboard(); }}><Clipboard /><span>Dán</span></Button>
      <Button type="submit" size="lg" disabled={save.isPending}><Plus />{save.isPending ? "Đang lưu…" : "Lưu link"}</Button>
    </form>
    {feedback && <p className="feedback" role="status">{feedback}</p>}
    {save.error && <p className="feedback error" role="alert">{save.error.message}</p>}
    {invalid.length > 0 && <ul className="feedback error">{invalid.map((item, index) => <li key={index}>{item}</li>)}</ul>}
  </section>;
}

function EmptyArticles({ title = "Thư viện của bạn đang trống", text = "Lưu link đầu tiên để bắt đầu xây dựng thư viện kiến thức của bạn." }: { title?: string; text?: string }) {
  return <div className="empty-state"><span className="empty-icon"><BookOpenText size={25} strokeWidth={1.6} /></span><h3>{title}</h3><p>{text}</p></div>;
}

const date = new Intl.DateTimeFormat("vi", { weekday: "long", day: "numeric", month: "long" });

function HomeGroup({ title, kind, href, icon: Icon }: { title: string; kind: "processing" | "completed" | "later"; href: string; icon: typeof Sparkles }) {
  const filter: Record<string, string> = kind === "later" ? { reading_status: "read_later" } : { ai_status: kind };
  const query = useArticles({ ...filter, exclude_archived: "true", limit: "3" });
  if (!query.data?.items.length) return null;
  return <section className="home-group">
    <div className="section-heading"><h2><Icon size={20} />{title}</h2><Link to={href}>Xem thêm <ArrowRight size={15} /></Link></div>
    <div className="article-grid">{query.data.items.map((article) => <ArticleCard key={article.id} article={article} />)}</div>
  </section>;
}

export function Home() {
  const recent = useArticles({ limit: "6", exclude_archived: "true" });
  const categories = useCategories();
  return <>
    <div className="page-heading home-heading"><p className="heading-date">{date.format(new Date())}</p><h1>Chào bạn 👋</h1><p>Lưu điều hay hôm nay, tìm lại khi cần.</p></div>
    <QuickSave />
    <section className="home-group">
      <div className="section-heading"><h2><Inbox size={20} />Lưu gần đây</h2><Link to="/library">Xem tất cả <ArrowRight size={15} /></Link></div>
      {recent.isPending ? <p className="loading" role="status">Đang tải thư viện…</p>
        : recent.error ? <p className="feedback error" role="alert">{recent.error.message} <Button variant="outline" size="sm" onClick={() => { void recent.refetch(); }}>Thử lại</Button></p>
        : recent.data.items.length ? <div className="article-grid">{recent.data.items.map((article) => <ArticleCard key={article.id} article={article} />)}</div>
          : <EmptyArticles />}
    </section>
    <HomeGroup title="Đang xử lý" kind="processing" href="/library?ai_status=processing" icon={Inbox} />
    <HomeGroup title="Vừa được tóm tắt" kind="completed" href="/library?ai_status=completed" icon={Sparkles} />
    <HomeGroup title="Dành để đọc sâu" kind="later" href="/read-later" icon={Bookmark} />
    <section className="home-group">
      <div className="section-heading"><h2><Folder size={20} />Khám phá theo danh mục</h2><Link to="/categories">Quản lý <ArrowRight size={15} /></Link></div>
      {categories.isPending ? <p className="loading" role="status">Đang tải danh mục…</p> : categories.error ? <p className="feedback error" role="alert">{categories.error.message}</p>
        : categories.data.length > 0 && <div className="topic-grid">{categories.data.slice(0, 6).map((item) => <Link to={"/library?category=" + item.id} key={item.id}><Folder size={17} />{item.name}<ArrowRight size={14} /></Link>)}</div>}
    </section>
  </>;
}

const pageSize = 18;
const titles = { unread: "Hộp đến", read_later: "Đọc sau", archived: "Lưu trữ", all: "Tất cả bài viết" };
const descriptions = { unread: "Những bài bạn chưa đọc.", read_later: "Những bài bạn muốn dành thời gian đọc kỹ.", archived: "Những bài bạn đã đưa vào lưu trữ.", all: "Tìm kiếm và sắp xếp nội dung trong thư viện." };

export function Library({ mode }: { mode?: "unread" | "read_later" | "archived" }) {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [search, setSearch] = useState(q);
  useEffect(() => { setSearch(q); }, [q]);
  const categories = useCategories();
  const tags = useTags();
  const settings = useSettings();
  const page = Math.max(0, Math.min(5555, Number(params.get("page")) || 0));
  const sort = params.get("sort") ?? settings.data?.default_sort ?? "newest";
  const filters: Record<string, string> = { sort, limit: String(pageSize), offset: String(page * pageSize) };
  for (const key of ["q", "platform", "category", "tag", "ai_status", "extraction_status", "reading_status"]) {
    const value = params.get(key);
    if (value) filters[key] = value;
  }
  if (mode) filters.reading_status = mode;
  const from = params.get("from");
  const until = params.get("until");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from) && Number.isFinite(Date.parse(from))) filters.from = new Date(from + "T00:00").toISOString();
  if (until && /^\d{4}-\d{2}-\d{2}$/.test(until) && Number.isFinite(Date.parse(until))) {
    const end = new Date(until + "T00:00");
    end.setDate(end.getDate() + 1);
    filters.until = end.toISOString();
  }
  const articles = useArticles(filters);
  const items = articles.data?.items ?? [];
  const total = articles.data?.total ?? 0;
  const scope = mode ?? "all";
  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key !== "page") next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }
  function select(label: string, name: string, options: Record<string, string>, placeholder: string) {
    return <label>{label}<select aria-label={label} value={name === "sort" ? sort : params.get(name) ?? ""} onChange={(e) => set(name, e.target.value)}>
      {placeholder && <option value="">{placeholder}</option>}
      {Object.entries(options).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select></label>;
  }
  return <>
    <div className="page-heading"><h1>{titles[scope]}</h1><p>{descriptions[scope]}</p></div>
    <div className="panel filter-panel">
      <form className="library-search" onSubmit={(e) => { e.preventDefault(); set("q", search.trim()); }}>
        <label className="sr-only" htmlFor="library-search">Từ khóa</label><Search size={19} /><input id="library-search" value={search} maxLength={150} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tiêu đề, ghi chú, hashtag…" />
        <Button type="submit">Tìm kiếm</Button>
      </form>
      <div className="filter-row">
        {select("Nền tảng", "platform", platformNames, "Tất cả nền tảng")}
        {select("Danh mục", "category", Object.fromEntries((categories.data ?? []).map((item) => [item.id, item.name])), "Tất cả danh mục")}
        {select("Hashtag", "tag", Object.fromEntries((tags.data ?? []).map((item) => [item.id, "#" + item.name])), "Tất cả hashtag")}
        {select("Sắp xếp", "sort", sortNames, "")}
      </div>
      <details className="more-filters" open={Boolean(params.get("from") || params.get("until") || params.get("ai_status") || params.get("reading_status") || params.get("extraction_status")) || undefined}>
        <summary><SlidersHorizontal size={15} />Bộ lọc nâng cao</summary>
        <div className="filter-row">
          {!mode && select("Trạng thái đọc", "reading_status", readingNames, "Tất cả trạng thái")}
          {select("Xử lý AI", "ai_status", aiNames, "Tất cả trạng thái")}
          {select("Trích xuất", "extraction_status", extractionNames, "Tất cả trạng thái")}
          <label>Từ ngày<input type="date" value={from ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label>Đến ngày<input type="date" value={until ?? ""} onChange={(e) => set("until", e.target.value)} /></label>
        </div>
      </details>
      {(tags.error || categories.error) && <p className="feedback error" role="alert">Chưa tải được danh mục hoặc hashtag.</p>}
    </div>
    <div className="results-heading"><span>{articles.data ? total + " bài viết" : ""}</span>{params.size > 0 && <Button variant="ghost" size="sm" onClick={() => setParams({})}>Xóa bộ lọc</Button>}</div>
    {articles.isPending ? <p className="loading" role="status">Đang tải bài viết…</p> : articles.error ? <div className="feedback error" role="alert">{articles.error.message} <Button variant="outline" size="sm" onClick={() => { void articles.refetch(); }}>Thử lại</Button></div>
      : items.length === 0 ? <EmptyArticles title="Không tìm thấy bài viết" text="Thử thay đổi từ khóa hoặc bộ lọc." />
        : <div className="article-grid">{items.map((item) => <ArticleCard key={item.id} article={item as Article} />)}</div>}
    {(total > pageSize || page > 0) && <div className="pagination">
      <Button variant="outline" disabled={page === 0} onClick={() => set("page", page <= 1 ? "" : String(page - 1))}>Trang trước</Button>
      <span>Trang {page + 1} / {Math.max(1, Math.ceil(total / pageSize))}</span>
      <Button variant="outline" disabled={(page + 1) * pageSize >= total} onClick={() => set("page", String(page + 1))}>Trang sau</Button>
    </div>}
  </>;
}
