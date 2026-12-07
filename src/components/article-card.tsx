
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowUpRight, Bookmark, Camera, Globe2, MoreHorizontal, Play, RotateCw, Video } from "lucide-react";
import { Link } from "react-router-dom";
import type { Article, Platform } from "../../shared/contracts";
import { articleSchema, successSchema } from "../../shared/contracts";
import { api, withJson } from "@/lib/client";
import { aiNames, dateLabel, isActive, platformNames, readingNames } from "@/lib/library";
import { Button } from "./ui/button";

export function PlatformIcon({ platform }: { platform: Platform }) {
  const Icon = { web: Globe2, facebook: Bookmark, instagram: Camera, tiktok: Play, x: ArrowUpRight, youtube: Video }[platform];
  return <span className={"platform-icon platform-" + platform}><Icon size={18} /></span>;
}

export function ProcessingBadge({ article }: { article: Article }) {
  return <span className={"status status-" + article.ai_status}><span />{aiNames[article.ai_status]}</span>;
}

export function ArticleCard({ article }: { article: Article }) {
  const cache = useQueryClient();
  const invalidate = () => {
    void cache.invalidateQueries({ queryKey: ["articles"] });
    void cache.invalidateQueries({ queryKey: ["article", article.id] });
  };
  const edit = useMutation({ mutationFn: (reading_status: Article["reading_status"]) => api("/articles/" + article.id, articleSchema, withJson("PATCH", { reading_status })), onSuccess: invalidate });
  const action = useMutation({
    mutationFn: (operation: "retry" | "delete") => operation === "retry"
      ? api("/articles/" + article.id + "/reprocess", successSchema, withJson("POST", {}))
      : api("/articles/" + article.id, successSchema, { method: "DELETE" }),
    onSuccess: invalidate,
  });
  const detail = "/articles/" + article.id;
  return <article className="article-card">
    <div className="article-card-top">
      <PlatformIcon platform={article.platform} />
      <div className="article-source"><strong>{platformNames[article.platform]}</strong><span>{dateLabel(article.saved_at)}</span></div>
      <ProcessingBadge article={article} />
      <details className="card-menu"><summary aria-label="Thao tác bài viết"><MoreHorizontal size={20} /></summary><div className="menu-content">
        <Link to={detail + "?edit=1"}>Sửa ghi chú, danh mục, hashtag</Link>
        <button disabled={edit.isPending} onClick={() => edit.mutate(article.reading_status === "read_later" ? "unread" : "read_later")}><Bookmark size={15} />{article.reading_status === "read_later" ? "Bỏ đánh dấu đọc sau" : "Đọc sau"}</button>
        <button disabled={edit.isPending} onClick={() => edit.mutate(article.reading_status === "archived" ? "unread" : "archived")}><Archive size={15} />{article.reading_status === "archived" ? "Khôi phục bài" : "Lưu trữ"}</button>
        <button disabled={action.isPending || isActive(article)} onClick={() => action.mutate("retry")}><RotateCw size={15} />Thử xử lý lại</button>
        <button className="danger-text" disabled={action.isPending} onClick={() => { if (window.confirm("Xóa bài và toàn bộ tóm tắt, ghi chú của bài này?")) action.mutate("delete"); }}>Xóa bài</button>
      </div></details>
    </div>
    <h3><Link to={detail}>{article.title}</Link></h3>
    <p className="article-excerpt">{article.summary?.short_summary || article.description || (isActive(article) ? "Bài đang chờ xử lý nội dung." : "Chưa có tóm tắt.")}</p>
    <div className="article-labels">
      {article.category && <Link className="category-pill" to={"/library?category=" + article.category.id}>{article.category.name}</Link>}
      {article.tags.slice(0, 6).map((tag) => <Link className="tag-link" key={tag.id} to={"/library?tag=" + tag.id}>#{tag.name.replace(/\s+/g, "")}</Link>)}
    </div>
    <div className="article-card-footer"><span>{readingNames[article.reading_status]}</span><Button asChild variant="ghost" size="sm"><a href={article.original_url} target="_blank" rel="noopener noreferrer">Mở nguồn <ArrowUpRight /></a></Button></div>
    {(edit.error || action.error) && <p className="feedback error" role="alert">{(edit.error ?? action.error)?.message}</p>}
  </article>;
}
