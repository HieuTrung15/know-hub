
# API

Các route dưới `/api` nhận access token từ Supabase trong header `Authorization: Bearer <access_token>`. Máy chủ kiểm tra email được phép. Với route nhận JSON, gửi `Content-Type: application/json`. Lỗi có dạng `{"error":{"code":"validation","message":"..."}}`. Contract Zod nằm tại `shared/contracts.ts`.

| Phương thức và route | Dữ liệu và kết quả |
| --- | --- |
| `POST /api/articles` | `{url}`. Trả ID bài và job, cờ trùng cùng thông báo. Mã 201 khi thêm mới và 200 khi trùng. |
| `POST /api/articles/bulk` | `{urls:[]}` với tối đa 50 link. Trả `items`, `invalid`, `message`. |
| `POST /api/capture` | `{url,title,text}` với tối đa 8.000 ký tự văn bản người dùng chọn. Lưu và xếp hàng trong một giao dịch. Với bài đã có nội dung thủ công, trả bài đó và `captured:false`. |
| `GET /api/articles`, `GET /api/search` | Trả `items`, `total`. |
| `GET /api/articles/:id` | Bài, summary, category, tags, job và nội dung nguồn. |
| `PATCH /api/articles/:id` | Các trường tùy chọn `title`, `short_summary`, `category_id`, `tags`, `reading_status`, `user_notes`, `manual_content`, `manual_kind`. |
| `DELETE /api/articles/:id` | Xóa bài cùng các bản ghi phụ thuộc. |
| `POST /api/articles/:id/reprocess` | `{mode:"extract"}` tải lại link và tự tóm tắt khi có đủ nguồn. `{mode:"summarize"}` dùng văn bản đã lưu. Mặc định `auto` ưu tiên nội dung người dùng cung cấp. `force:true` yêu cầu gọi lại AI. Trả 202 khi xếp hàng. |
| `POST /api/articles/:id/transcribe` | `multipart/form-data` với trường `media`, giới hạn 4 MiB và yêu cầu bật tính năng tại máy chủ. Trả `{text}` để duyệt trước khi lưu. |
| `GET /api/articles/:id/status` | Trạng thái trích xuất, trạng thái AI và job gần nhất. |
| `GET /api/categories`, `POST /api/categories` | Danh sách hoặc tạo với `{name}`. |
| `PATCH /api/categories/:id` | Đổi tên với `{name}` hoặc hợp nhất vào `{target_id}`. |
| `DELETE /api/categories/:id` | Xóa danh mục chưa được dùng, trả 409 khi vẫn còn bài. |
| `GET /api/tags` | Danh sách hashtag chuẩn hóa. |
| `GET /api/settings`, `PATCH /api/settings` | Môi trường, provider, model, kết nối, quota và lịch sử job. PATCH nhận `default_sort`, `ai_provider_override`, `ai_free_only`, `skimming_enabled` và `disabled_summary_providers`. Đổi nhà cung cấp ưu tiên chỉ áp dụng ở local với cấu hình server đã có. |
| `POST /api/settings/test-ai` | Gọi thử Structured Outputs bằng dữ liệu cố định. |
| `POST /api/settings/test-skimming` | Kiểm tra ingest và chat Skimming bằng một nguồn cố định công khai. Tính từng request vào ngân sách tháng. |
| `POST /api/processing/bulk` | `{action:"pending"|"failed",limit:25}`. Chỉ xếp hàng bài phù hợp thuộc tài khoản đang đăng nhập. Bài có tóm tắt hợp lệ hoặc chờ quota vẫn được giữ. |
| `GET /api/export` | Tải JSON cho người đọc. `?format=archive` xuất đầy đủ archive v2 để chuyển dự án. |
| `GET /share` | Điều hướng PWA đến màn hình lưu với URL trích từ `url`, `text` hoặc `title`. |

Bộ lọc chung có `q`, `platform`, `category` (UUID), `tag` (UUID), `reading_status`, `ai_status`, `extraction_status`, `from`, `until` (ISO 8601 có múi giờ), `exclude_archived`, `sort`, `limit` và `offset`. Cận `from` bao gồm thời điểm đã gửi, cận `until` loại trừ thời điểm đã gửi. `limit` mặc định 24 và tối đa 100.

Rate limit ghi được đồng bộ trong PostgreSQL theo user và loại thao tác. Một yêu cầu ghi hết hạn mức nhận mã 429. Đăng nhập dùng cơ chế rate limit của Supabase Auth.
