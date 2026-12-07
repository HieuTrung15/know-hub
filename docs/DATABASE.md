
# Supabase và PostgreSQL

## Thiết lập dự án

Local dùng `supabase stack start --runtime native` như hướng dẫn trong README. Khi có dự án Supabase riêng, áp dụng SQL trong `supabase/migrations` theo thứ tự qua CLI hoặc SQL Editor. Điền URL, publishable key và secret hoặc legacy service role key vào môi trường phù hợp. Supabase Auth phải bật đăng nhập email, tắt đăng ký công khai và tạo tài khoản đã xác nhận email. Đặt cùng email trong `ALLOWED_EMAIL`. Khi đổi tên miền frontend, cập nhật Site URL và URL chuyển hướng trong Auth. [Thiết lập Supabase Auth](https://supabase.com/docs/guides/auth/passwords)

## Bảng dữ liệu

| Bảng | Dữ liệu |
| --- | --- |
| `profiles`, `user_settings` | Liên kết Supabase Auth, email và thứ tự sắp xếp mặc định |
| `articles` | Nguồn gốc, URL chuẩn, nền tảng, metadata, trạng thái đọc, phương pháp và lỗi trích xuất gần nhất |
| `article_contents` | Hai phiên bản gần nhất theo nguồn remote và dữ liệu dán thủ công, SHA-256 và provenance |
| `article_summaries` | Bản tóm tắt hiện thời, ý chính, takeaway, mô hình và token |
| `categories`, `tags`, `article_tags` | Danh mục, hashtag chuẩn hóa và các liên kết chủ sở hữu |
| `processing_jobs`, `processing_history` | Job lưu bền vững, lease, bước gây lỗi, deadline retry và lịch sử chạy |
| `usage_buckets` | Hạn mức thao tác theo phút và lượt gọi AI theo ngày UTC |

Các bảng của ứng dụng bật RLS. Tài khoản xác thực chỉ có quyền SELECT trên dữ liệu thuộc sở hữu. Quyền ghi và thực thi RPC cấp cho service role. API kiểm tra JWT, email và chủ sở hữu trước khi gọi RPC. Khóa ngoại ghép ID và chủ sở hữu ngăn gán danh mục hoặc hashtag từ tài khoản khác.

Chỉ mục GIN lưu `tsvector` dùng từ điển `simple` và `unaccent`. Query dùng `plainto_tsquery` với cùng chuẩn hóa. Cả “điều dưỡng” lẫn “dieu duong” truy vấn cùng token. Chỉ mục cập nhật khi tiêu đề, tác giả, ghi chú, bản tóm tắt, danh mục hoặc hashtag thay đổi. Tìm kiếm dùng khớp từ khoá nguyên từ.

Chỉ mục duy nhất theo user và canonical URL, cùng chỉ mục ID nội dung theo nền tảng nếu xác định được, ngăn lưu trùng. Một bài chỉ có một job hoạt động. Lease có thời hạn và chỉ tiến trình giữ lease hiện tại được lưu kết quả. Tinh chỉnh `PROCESSING_CONCURRENCY` để giới hạn số lease hoạt động. Retry tối đa 4 lần chạy, chờ 60, 120 rồi 240 giây trước các lần chạy tiếp theo.

Dữ liệu được lưu trong Supabase. Về sao lưu toàn bộ, dùng bản sao lưu dự án hoặc Supabase CLI để dump schema và dữ liệu theo hướng dẫn chính thức. Tài khoản Auth, role, secrets và migrations có vòng đời riêng khi khôi phục. [Hướng dẫn sao lưu và phục hồi](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
