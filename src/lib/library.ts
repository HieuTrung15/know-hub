
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { articleListSchema, categoriesSchema, settingsSchema, tagSchema } from "../../shared/contracts";
import type { Article, Platform } from "../../shared/contracts";
import { api } from "./client";

export const platformNames: Record<Platform, string> = { web: "Website", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", x: "X", youtube: "YouTube" };
export const readingNames = { unread: "Chưa đọc", summarized: "Đã tóm tắt", read_later: "Đọc sau", archived: "Lưu trữ" };
export const extractionNames = {
  pending: "Chờ trích xuất", success_full: "Đã trích xuất", success_partial: "Trích xuất một phần",
  metadata_only: "Chỉ có metadata", blocked: "Hạn chế truy cập", unavailable: "Nguồn không khả dụng", needs_input: "Cần thêm nội dung", failed: "Lỗi trích xuất",
};
export const aiNames = { pending: "Trong hàng đợi", processing: "Đang xử lý", retrying: "Chờ thử lại", waiting_for_quota: "Chờ hạn mức AI", completed: "AI đã xử lý", needs_input: "Cần nội dung", failed: "Lỗi xử lý" };
export const qualityNames: Record<string, string> = { full_article: "Toàn văn bài viết", partial_content: "Nội dung một phần", verified_post: "Văn bản bài đăng công khai", caption: "Caption công khai", transcript: "Bản chép lời", user_provided: "Nội dung bạn cung cấp", provider_summary: "Tóm tắt của nhà cung cấp · chưa xác minh toàn văn" };
export const sortNames = { newest: "Mới nhất", oldest: "Cũ nhất", updated: "Mới cập nhật", title: "Tiêu đề A–Z" };
const formatter = new Intl.DateTimeFormat("vi", { day: "2-digit", month: "2-digit", year: "numeric" });
export const dateLabel = (value: string) => formatter.format(new Date(value));
export const isActive = (article: Article) => ["pending", "processing", "retrying"].includes(article.ai_status);

export function useArticles(filters: Record<string, string>) {
  const search = new URLSearchParams(filters).toString();
  return useQuery({
    queryKey: ["articles", search],
    queryFn: ({ signal }) => api((filters.q ? "/search?" : "/articles?") + search, articleListSchema, { signal }),
    refetchInterval: (query) => query.state.data?.items.some(isActive) ? 4000 : filters.ai_status ? 9000 : false,
  });
}
export const useCategories = () => useQuery({ queryKey: ["categories"], queryFn: ({ signal }) => api("/categories", z.array(categoriesSchema), { signal }) });
export const useTags = () => useQuery({ queryKey: ["tags"], queryFn: ({ signal }) => api("/tags", z.array(tagSchema), { signal }) });
export const useSettings = (refetchInterval: number | false = false) => useQuery({
  queryKey: ["settings"], queryFn: ({ signal }) => api("/settings", settingsSchema, { signal }), refetchInterval,
});
