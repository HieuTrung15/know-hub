# Kiến trúc

Vite phục vụ React. Trình duyệt đăng nhập qua Supabase Auth và gửi access token đến API cùng origin. API xác thực token với Supabase Auth, kiểm tra email và chuyển ID đã xác thực tới các RPC. PostgreSQL áp dụng RLS để bảo vệ truy cập trực tiếp. Các RPC ghi dữ liệu chỉ cấp quyền cho service role và luôn giới hạn ghi theo chủ sở hữu.

Một RPC duy nhất lưu link và job. Cloudflare Queues và Netlify Background Functions chỉ nhận UUID của job. Bộ quét định kỳ tìm job chưa được gửi, đến hạn retry hoặc hết lease. Worker local đọc cùng bảng job. Nền tảng triển khai có adapter HTTP và adapter lập lịch riêng.

Bộ phân tích HTML nhận dữ liệu qua transport có giới hạn. Node kiểm tra IP đã phân giải và dùng chính IP đó để mở kết nối TLS với hostname gốc tại mỗi redirect, kể cả khi tải track phụ đề. Edge dùng các endpoint metadata cố định và có thể gọi relay HTTPS có cùng kiểm tra IP. Bộ tóm tắt dùng JSON Schema và Zod, lưu phương pháp và mức độ nguồn. Worker ghi theo lease, ưu tiên nội dung được người dùng cung cấp và chỉ cập nhật trường chưa bị người dùng sửa.

Các adapter nền tảng nhận HTML công khai và kiểm tra dấu hiệu hạn chế truy cập. API oEmbed bổ sung metadata khi hỗ trợ. Bản xem trước của trình duyệt nhận tiêu đề, link và đoạn bôi đen qua fragment rồi yêu cầu xác nhận trước khi gọi API. Tùy chọn chép lời từ tệp gửi tệp nhỏ do người dùng chọn tới OpenAI và trả văn bản để duyệt trước khi lưu.

OpenAI, Claude và Workers AI dùng cùng contract tóm tắt. Worker gọi binding còn Netlify hosted dùng REST. AI dùng ngân sách lượt gọi phía server, và quota Workers AI được lưu đến kỳ mới theo UTC. Job dùng lại nguồn đã lưu khi tiếp tục sau lỗi AI. Bản tóm tắt hợp lệ giữ nguyên khi đổi model hoặc provider, trừ lần tạo lại chủ động.

Archive v2 xuất cây thư viện theo chủ sở hữu. CLI kiểm tra checksum và khóa ngoại trước khi gửi tới RPC import dịch vụ. Giao dịch dry-run rollback sau khi kiểm tra ràng buộc trên dự án đích.

Thứ tự triển khai và kiểm chứng gồm schema và luồng lưu, trích xuất và AI, queue và retry, giao diện tìm kiếm và PWA, rồi kiểm thử tích hợp và tạo bundle nền tảng.
