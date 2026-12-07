# Ngân sách và hạn mức miễn phí

| Nhà cung cấp | Đơn vị và nguồn theo dõi |
| --- | --- |
| Skimming AI | Ngân sách tháng do máy chủ đặt qua `SKIMMING_MONTHLY_REQUEST_BUDGET`. Dịch vụ công bố 100 lượt mỗi tháng tại thời điểm kiểm tra. [Tài liệu gói API](https://www.skimming.ai/developer-apis) |
| Workers AI | Free allocation công bố 10.000 neurons mỗi ngày. Xem số neurons ở Cloudflare; `AI_DAILY_LIMIT` giới hạn số lượt suy luận của ứng dụng. [Hạn mức và giá](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| OpenAI và Anthropic | Dùng API đã chọn ở local khi Free Only Mode tắt. |

Skimming đếm từng request ingest hoặc chat, gồm lần gọi trả lỗi. Một bài mới có thể dùng hai lượt. Tệp tham chiếu đã cache có thể chỉ cần một lượt chat. Mốc tháng là UTC và bộ đếm chỉ theo dõi phần dùng trong PostgreSQL hiện tại. Dùng ngân sách thấp hơn nếu tài khoản hoặc khóa dùng chung có traffic từ nơi khác.

Worker ghi lượt trước khi gọi để chặn tranh chấp khi xử lý đồng thời. Khi chạm ngân sách nội bộ, job chờ đầu tháng tiếp theo. Hạn chế tốc độ từ Skimming đặt cửa sổ chờ theo `Retry-After` khi có. Lỗi tạm thời khác có backoff hữu hạn. Tài khoản và gói được quản lý tại nhà cung cấp.

Free Only Mode áp dụng cho cả kiểm tra kết nối và xử lý tệp. Cloudflare production làm mặc định. OpenAI và Anthropic chỉ chạy khi local cho phép provider trả phí và chọn provider. Một lỗi của dịch vụ miễn phí giữ job hoặc trả lỗi theo nguyên nhân hiện hành.
