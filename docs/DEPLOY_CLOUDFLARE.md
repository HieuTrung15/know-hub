
# Cloudflare Workers

`wrangler.jsonc` thiết lập Workers Static Assets, SPA, Queue, cron và Workers AI binding `AI`. Production mặc định dùng `APP_ENV=production`, `AI_PROVIDER=cloudflare` và `AI_MODEL=@cf/openai/gpt-oss-20b`. Xem catalog trước khi thay model. Test kết nối kiểm tra được quyền tài khoản và khả năng chạy model thực tế. [Workers AI model catalog](https://developers.cloudflare.com/workers-ai/models/) · [GPT-OSS 20B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/)

1. Xác nhận tài khoản ở **Workers Free** và chọn miền `workers.dev`. Cài Node rồi chạy `npm ci`.
2. Chọn dự án Supabase, áp dụng migration và hoàn tất [sao lưu, Auth mapping và import](LIBRARY_MIGRATION.md) nếu dữ liệu nằm ở local. Cập nhật Supabase Auth Site URL và URL chuyển hướng.
3. Đặt `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY` khi build. Đặt `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_EMAIL` và `CLOUDFLARE_AI_FREE_ACCOUNT=true` ở Worker runtime. Binding gọi `env.AI.run()` bằng quyền của tài khoản Worker.
4. Tạo Queue tên `knowledge-hub-jobs` trước khi triển khai. Nếu đổi tên, sửa cả producer lẫn consumer. Cron khôi phục job đến hạn.
5. Để tải HTML hoặc track phụ đề công khai từ URL tùy ý, cấu hình `EXTRACTION_RELAY_URL` đến `/internal/extract` trong Netlify Functions hoặc relay HTTPS tin cậy có DNS pinning. Đặt cùng `EXTRACTION_RELAY_SECRET` ngẫu nhiên dài ít nhất 32 ký tự ở hai đầu. Worker vẫn dùng oEmbed và xử lý nguồn đã trích xuất khi không có relay.
6. Kiểm tra bundling rồi mới chạy lệnh triển khai khi chủ dự án cho phép.

```text
npm run build
npm run check:cloudflare

npx wrangler login
npx wrangler queues create knowledge-hub-jobs
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put ALLOWED_EMAIL
npx wrangler secret put CLOUDFLARE_AI_FREE_ACCOUNT
npx wrangler deploy
```

Giữ tài khoản ở Workers Free để Cloudflare từ chối các lượt vượt cấp miễn phí. Biến `CLOUDFLARE_AI_FREE_ACCOUNT` là xác nhận của người vận hành, còn Cloudflare thực thi hạn mức theo gói tài khoản. Dùng dashboard để kiểm tra neurons. Ứng dụng có giới hạn lượt gọi, đầu vào, đầu ra, timeout và concurrency riêng. Khi Cloudflare trả 3036, bài và văn bản đã trích xuất được giữ, job chờ 00:00 UTC và tiếp tục với cùng provider. [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Workers AI errors](https://developers.cloudflare.com/workers-ai/platform/errors/)

Áp dụng migration nhiều nhà cung cấp sau khi sao lưu database. Để bật Skimming dự phòng, đặt `SKIMMING_API_KEY` bằng secret, bật `SKIMMING_ENABLED` và cấu hình ngân sách tháng. Giữ relay HTML để worker xác minh URL công khai trước khi chuyển sang Skimming. [Cấu hình Skimming](SKIMMING_INTEGRATION.md)

Nội dung bổ sung thủ công hoặc URL có dấu hiệu chứa thông tin truy cập cần xác nhận theo từng bài. Trên production, mặc định giữ các nguồn đó trong thư viện. Nếu cần gửi một nguồn như vậy, bật `AI_ALLOW_USER_CONTENT_IN_PRODUCTION=true` ở runtime rồi xác nhận ở nút **Tạo tóm tắt**. Chép lời tệp là thao tác riêng do người dùng chủ động, chỉ xuất hiện nếu bật `MEDIA_TRANSCRIPTION_ENABLED` và cung cấp khóa OpenAI.

Để tự động triển khai qua GitHub, kết nối repo trong Workers Builds, chọn nhánh production, đặt lệnh build `npm run build` và lệnh deploy `npx wrangler deploy`. Khóa build và Worker runtime có scope riêng. Workflow GitHub trong repo chỉ chạy kiểm thử.

Sau khi triển khai, đăng nhập và xác nhận tóm tắt chuyển từ local vẫn hiển thị. Chạy **Kiểm tra kết nối AI**. Lưu link mới có toàn văn công khai, theo dõi từ hàng đợi đến tóm tắt và kiểm tra provider/model ở chi tiết bài. Kiểm tra API trả 401 khi thiếu token. Với job chờ, xem lần retry, quota dashboard, queue và cron. [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) · [Cloudflare Queues](https://developers.cloudflare.com/queues/)
