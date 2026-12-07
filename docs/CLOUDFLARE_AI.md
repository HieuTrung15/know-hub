# Cloudflare Workers AI

Cloudflare là nhà cung cấp mặc định khi bật Free Only Mode và trên production. Xác nhận tài khoản dùng Workers Free và model còn khả dụng trước khi thiết lập. [Danh mục gpt-oss-20b](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/) · [Hạn mức và giá](https://developers.cloudflare.com/workers-ai/platform/pricing/)

```dotenv
AI_FREE_ONLY=true
SUMMARY_PROVIDER=cloudflare
CLOUDFLARE_AI_MODEL=@cf/openai/gpt-oss-20b
CLOUDFLARE_AI_FREE_ACCOUNT=true
```

- **Cloudflare Workers** dùng binding `AI` đã khai báo trong Wrangler. Đặt các biến máy chủ và cấu hình queue, cron, Supabase, relay trích xuất theo hướng dẫn. [Triển khai Cloudflare](DEPLOY_CLOUDFLARE.md)
- **Netlify và local** thêm `CLOUDFLARE_ACCOUNT_ID` và `CLOUDFLARE_AI_API_TOKEN` ở backend. Token cần quyền sử dụng Workers AI trên đúng account. [Triển khai Netlify](DEPLOY_NETLIFY.md)

**Kiểm tra kết nối AI** chạy mẫu tiếng Việt qua schema tóm tắt. **Chưa kiểm tra** biểu thị đã có cấu hình khả dụng và chưa có lượt thành công được ghi nhận. Khi model lỗi, xác minh ID và quyền truy cập ở catalog. Khi dùng hết phần miễn phí, trạng thái job chuyển sang **Chờ hạn mức AI**, tiếp tục sau 00:00 UTC và giữ văn bản đã trích xuất.
