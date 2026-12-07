
# Đánh giá và kế hoạch nâng cấp

## Hiện trạng

Netlify Dev phục vụ ứng dụng ở localhost:8888. Frontend dùng React, Vite, TypeScript, React Router, TanStack Query và Tailwind. Vite dùng publishable key Supabase để đăng nhập. API TypeScript kiểm tra JWT và email cho phép rồi gọi RPC qua service role. Chính sách RLS và khóa ngoại giữ quyền sở hữu theo Supabase Auth.

Đây là trường hợp B. Frontend và API cùng trỏ đến Supabase PostgreSQL native trong WSL trên máy local. Dữ liệu thư viện nằm ở PostgreSQL, với 1 hồ sơ, 1 bài, 1 bản ghi nội dung, 0 tóm tắt, 10 danh mục, 0 hashtag và 1 job lúc kiểm tra. Bài hiện cần người dùng cung cấp thêm nội dung. Tại thời điểm kiểm tra, không có khóa OpenAI, Anthropic hoặc Workers AI REST trong môi trường local. Kết nối thật chưa thể xác minh. CodeGraph MCP không có trong phiên này.

Luồng POST /api/articles lưu link và tạo job trong một giao dịch. Bộ tải HTTPS ghim địa chỉ IP và dùng adapter theo nền tảng, giữ nội dung gốc, phụ đề hoặc metadata. Node local quét PostgreSQL. Cloudflare Queues và Netlify Background Functions dùng cùng worker với lease và retry. AI hiện dùng OpenAI hoặc Anthropic qua Zod. Hash hiện chỉ tránh gọi lại khi provider/model trùng. Export hiện phục vụ người đọc và import UI chỉ đọc URL.

## Thay đổi

1. Tách adapter OpenAI, Anthropic và Workers AI sau một contract. Worker dùng binding, Netlify dùng REST. Production mặc định Workers AI miễn phí và từ chối chuyển sang provider trả phí.
2. Thêm trạng thái đợi quota, thời điểm hết hạn UTC, giới hạn lần gọi đồng thời và thống kê kiểm tra model. Bỏ qua bài đã có bản tóm tắt hợp lệ theo mặc định, kể cả khi đổi model.
3. Bổ sung archive JSON có kiểm tra quan hệ, thao tác dry-run và import nguyên tử. Auth được tạo hoặc di chuyển riêng. Archive giữ UUID của bản ghi thư viện và ánh xạ quyền sở hữu theo người nhận đã xác minh.
4. Bổ sung tình trạng AI, tùy chọn provider local và công cụ xử lý hàng loạt có giới hạn. Cập nhật hướng dẫn Cloudflare/Netlify, bộ đánh giá tiếng Việt và kiểm thử.
5. Lưu backup database trước migration, áp dụng migration bổ sung và kiểm tra trên Supabase local. Dùng mock cho CI và chỉ gọi provider thật khi chủ dự án cấp quyền sử dụng quota.
