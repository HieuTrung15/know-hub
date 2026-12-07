# Kiến trúc nhà cung cấp

Xem luồng request, database và job trong [Đánh giá nâng cấp](MULTI_PROVIDER_UPGRADE.md).

| Trách nhiệm | Module |
| --- | --- |
| Trích xuất hiện tại | `server/extraction` dùng bộ đọc theo nền tảng, DNS pinning, redirect có kiểm tra và giới hạn kích thước |
| Nội dung bổ sung | `processJob` chọn văn bản hoặc bản chép lời lưu cùng bài viết |
| Fallback Skimming AI | `server/providers/skimming.ts` chuẩn hóa ingest và chat. `skimming-usage.ts` lưu cache và lượt gọi |
| Chọn đường xử lý | `server/providers/orchestrator.ts` áp dụng khả năng của nguồn, quyền sử dụng và Free Only Mode |
| Nhà cung cấp tóm tắt | `server/ai/service.ts` đăng ký OpenAI, Anthropic và Workers AI, xác thực cùng schema Zod |
| Lưu kết quả | `hub_checkpoint` và `hub_finish` xác minh lease, giữ chỉnh sửa thủ công và lưu bản tóm tắt, danh mục, hashtag |

Bộ đọc nguồn chính chạy đầu tiên. Skimming chỉ chạy khi nguồn chính thấy trang công khai có metadata và không đủ văn bản. Khi Skimming trả riêng văn bản hoặc bản chép lời, pipeline lưu văn bản để nhà cung cấp tóm tắt xử lý. Khi Skimming trả bản tóm tắt có cấu trúc kèm tham chiếu khớp nguồn, pipeline lưu trực tiếp với nhãn `provider_summary`.

Để thêm nhà cung cấp tóm tắt, thêm module triển khai `AIProvider`, mục trong registry ở `server/ai/service.ts`, tên trong contract và khả năng tương ứng với chính sách chi phí. Logic lease, lưu tóm tắt và retry dùng lại. Để thêm adapter đọc HTML, đăng ký theo nền tảng trong `server/extraction/extract.ts`. Gemini là mở rộng tùy chọn.

Bản sao lưu v2 vẫn chứa tóm tắt, tham chiếu, nguồn đã trích xuất, danh mục và ghi chú. `file_id` và lượt gọi Skimming phục vụ cùng tài khoản API trên database hiện tại được giữ trong dump PostgreSQL. Khi chuyển sang dự án hoặc tài khoản Skimming khác, dùng ngân sách phù hợp với mức đã sử dụng ở tài khoản đó.
