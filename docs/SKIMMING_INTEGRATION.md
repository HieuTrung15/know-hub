# Skimming AI

1. Tạo API key từ tài khoản Skimming AI và xác nhận gói hiện tại. [Skimming Developer APIs](https://www.skimming.ai/developer-apis)
2. Đặt khóa `SKIMMING_API_KEY` ở backend hoặc trong `.env` local, rồi khởi động lại worker.

   ```dotenv
   SKIMMING_ENABLED=true
   CONTENT_PROVIDER_PRIORITY=existing,skimming
   SKIMMING_MONTHLY_REQUEST_BUDGET=80
   SKIMMING_WEBSITE_HOSTS=example.com,www.example.com
   ```

3. Vào **Cài đặt → Nhà cung cấp và tự động hóa**. Bật Skimming nếu đã tắt trước đó. **Kiểm tra Skimming AI** dùng tối đa hai lượt cho một nguồn thử công khai.

Adapter gửi `source` đến `POST /back/source/v1/api/website` và dùng `file_id` cho chat không streaming. Route chat theo nguồn có tài liệu chính thức gồm `website`, `facebook`, `twitter` và `instagram` dưới `/back/chat/v1/api/website/`. [Ingest](https://www.skimming.ai/developer-apis/ingest-website) · [Chat website](https://www.skimming.ai/developer-apis/chat-with-website) · [Chat Facebook](https://www.skimming.ai/developer-apis/chat-with-facebook)

Fallback chỉ nhận URL đã được bộ trích xuất tải qua HTTPS công khai, khi kết quả thiếu văn bản. Website tổng quát cần hostname khớp danh sách trên và URL không có query. Với tham số nhận dạng mạng xã hội, ứng dụng giữ tham số cần cho đúng bài. Nhóm Facebook chưa xác minh được quyền công khai, Reels Facebook, TikTok và URL cần quyền truy cập nằm ngoài đường fallback. Cloudflare Workers cần relay HTML đã cấu hình cho bước kiểm tra trang công khai.

Chat dùng `answer` được xác thực Zod và tham chiếu `sources` khớp bài. Câu trả lời cho biết không đọc được nguồn, thiếu tham chiếu hoặc chỉ có metadata sẽ đưa bài về **Cần nội dung**. Bản tóm tắt Skimming được ghi là **chưa xác minh toàn văn**. Adapter giữ `file_id` để lần thử sau dùng lại.

Kiểm thử Skimming trong CI dùng HTTP fixture. Khả năng thực tế của API theo từng gói và từng URL cần được xác nhận bằng nút kiểm tra hoặc bài thử trên tài khoản có quyền dùng quota.
