# Xử lý lỗi nhà cung cấp

| Hiện tượng | Cách xử lý |
| --- | --- |
| Link được lưu, **Cần nội dung** | Xem trạng thái nguồn. Dùng **Thử trích xuất lại** khi nguồn đã thay đổi, hoặc bổ sung văn bản, caption hay bản chép lời được phép sử dụng. |
| Skimming chưa bật | Kiểm tra khóa backend, `SKIMMING_ENABLED`, thứ tự nguồn và nút bật trong Cài đặt. |
| Skimming trả thiếu tham chiếu | Kiểm tra link bằng **Mở nguồn gốc**. Bổ sung phần có thể đọc khi cần. |
| Skimming hết lượt | Xem số lượt tháng, lỗi gần nhất và thời điểm thử lại trong Cài đặt. |
| Cloudflare chưa kiểm tra | Kiểm tra binding hoặc REST token và cờ xác nhận tài khoản Workers Free. |
| Model không khả dụng | Kiểm tra ID model, quyền hoặc gói đang dùng và chạy **Kiểm tra kết nối AI**. |
| Đã trích xuất và thiếu tóm tắt | Kiểm tra nhà cung cấp đang chọn. Khi kết nối hoạt động, dùng **Tạo tóm tắt** để dùng nội dung đã lưu. |
| Netlify Dev nhận code cũ | Dừng worker Node độc lập dùng chung database trước khi khởi động lại Netlify Dev. |

Dùng `npm test`, `npm run test:integration` và `npm run test:e2e` cho kiểm thử local. Dùng `npm run build`, `npm run check:cloudflare` và `npm run check:netlify` để xác minh gói triển khai. Lịch sử nhà cung cấp ghi mã lỗi và thời điểm. Chỉ bật lượt thử thật khi có quyền sử dụng quota.
