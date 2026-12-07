
# Netlify

1. Kết nối GitHub khi chọn triển khai. `netlify.toml` cấu hình base ở gốc repo, lệnh `npm run build`, thư mục `dist`, Node 24 và SPA fallback.
2. Áp dụng [hướng dẫn chuyển thư viện](LIBRARY_MIGRATION.md) nếu source nằm ở local. Đặt Site URL của Supabase Auth đúng domain Netlify.
3. Đặt `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY` trong Build scope. Đặt `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_EMAIL`, `JOB_SECRET` tối thiểu 32 ký tự và `NETLIFY_JOB_ORIGIN` HTTPS trong Functions scope. Netlify có thể cung cấp `DEPLOY_URL` hoặc `URL` làm origin mặc định.
4. Functions hosted mặc định production với Workers AI REST. Đặt `AI_PROVIDER=cloudflare`, `AI_MODEL=@cf/openai/gpt-oss-20b`, `CLOUDFLARE_ACCOUNT_ID` và token giới hạn Workers AI ở `CLOUDFLARE_AI_API_TOKEN`. Xác minh tài khoản Workers Free rồi đặt `CLOUDFLARE_AI_FREE_ACCOUNT=true`. Hai giá trị xác thực Cloudflare chỉ ở Functions scope. [REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)
5. Chạy `npm run build` và `npm run check:netlify`. Netlify Dev tại localhost:8888 dùng môi trường development và cho chọn OpenAI hoặc Claude nếu đã cấu hình khóa local. Đặt `NETLIFY_JOB_ORIGIN=http://127.0.0.1:8888` khi thử. Lịch `dispatch` chỉ chạy ở bản published. [Netlify Background Functions](https://docs.netlify.com/build/functions/background-functions/) · [Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/)
6. Sau triển khai, dùng **Kiểm tra kết nối AI**, kiểm tra dữ liệu đã nhập rồi lưu một URL công khai có thân bài. Nếu job chưa chạy, xem các function `api`, `process-background`, `dispatch` và tên origin. Background function xác minh chữ ký HMAC và thời gian trước khi xử lý.

Netlify tải HTML trong background function. Khi dùng `/internal/extract` làm relay cho Cloudflare, đặt cùng `EXTRACTION_RELAY_SECRET` ở Netlify và Worker. Áp dụng migration mới sau khi sao lưu database. Nếu bật Skimming, đặt khóa và cấu hình giới hạn trong Functions scope. [Cấu hình Skimming](SKIMMING_INTEGRATION.md)

Netlify Dev hỗ trợ chép lời tệp tối đa 4 MiB với `MEDIA_TRANSCRIPTION_ENABLED=true`, `OPENAI_API_KEY` và Free Only Mode tắt. Trên production có thể dán phụ đề hoặc bản chép lời. [Netlify Functions configuration](https://docs.netlify.com/build/functions/configuration/)

Để tự động cập nhật qua GitHub, đặt production branch trong Netlify, lưu secrets theo scope và bật build của nhánh đó. Workflow GitHub trong repo kiểm tra chất lượng code và build tại chỗ.
