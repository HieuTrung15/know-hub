
# Trích xuất nội dung và tóm tắt

## Kết quả điều tra Facebook

Link chia sẻ trong báo cáo trả HTTP 302 đến một URL bài viết trong nhóm Facebook. Đích trả HTTP 200 với Open Graph, nhưng phần HTML công khai mà worker nhận được thiếu phần tử bài viết, văn bản bài đăng có đánh dấu và JSON-LD. Meta oEmbed trả HTTP 400, mã 100 cho đích này. Mã đó cho biết yêu cầu không hợp lệ, chưa xác định bài đã bị xóa hoặc nhóm là riêng tư. Lần tải mẫu vẫn được phân loại `metadata_only`.

Trước thay đổi, adapter Facebook chỉ đọc JSON-LD. Worker hoàn tất với `needs_input` ngay khi không có thân bài, trước bước kiểm tra khóa AI. Thử hợp đồng OpenAI và Anthropic với văn bản mẫu và phản hồi giả lập cho kết quả đúng schema. Cấu hình local đã được kiểm tra riêng và thiếu khóa OpenAI.

## Các nguồn và cách dùng

| Nguồn | Nguồn văn bản đủ điều kiện | Khi không có văn bản |
| --- | --- | --- |
| Website | HTML bài viết, Readability, JSON-LD hoặc track phụ đề công khai | Giữ metadata hoặc chỉ rõ nguồn bị chặn, nguồn thất lạc hay lỗi tải |
| Facebook | Markup bài đăng công khai, JSON-LD đúng bài, track phụ đề nếu có | Meta oEmbed hỗ trợ metadata của URL được chấp nhận |
| Instagram | Caption công khai có đánh dấu rõ hoặc JSON-LD | Meta oEmbed hỗ trợ metadata |
| TikTok | Caption công khai trong HTML hoặc JSON-LD, phụ đề công khai khi trang khai báo track | oEmbed hỗ trợ metadata |
| X | Văn bản của bài trong HTML công khai hoặc JSON-LD | oEmbed hỗ trợ metadata |
| YouTube | Văn bản transcript được công bố hợp lệ hoặc do người dùng cung cấp | oEmbed hỗ trợ metadata. API tải caption yêu cầu quyền được YouTube cấp cho người có thể chỉnh sửa video |

Meta Graph v27 có oEmbed tokenless cho nội dung đủ điều kiện. HTML nhúng và mô tả trang được giữ ở mức metadata. Các adapter phân biệt caption, transcript, văn bản bài đăng công khai và toàn văn. [Meta oEmbed Post](https://developers.facebook.com/docs/graph-api/reference/oembed-post/) · [TikTok oEmbed](https://developers.tiktok.com/docs/en/embed-videos) · [X oEmbed](https://docs.x.com/x-for-websites/oembed-api) · [YouTube Captions](https://developers.google.com/youtube/v3/guides/implementation/captions)

## Chép lời TikTok tự động

Khi TikTok oEmbed xác nhận đúng ID video công khai và bộ trích xuất thiếu văn bản, Knowledge Hub có thể gửi URL đã chuẩn hóa đến API TranscriptFetch. API đọc phụ đề hoặc chép lời từ âm thanh. Ứng dụng kiểm tra ID trong kết quả, lưu bản chép lời rồi tạo tóm tắt qua Workers AI. Với tác vụ chậm, ứng dụng gửi khóa idempotency theo job và kiểm tra trạng thái trên cùng máy chủ API. [TikTok Embed Player](https://developers.tiktok.com/docs/en/embed-player) · [TranscriptFetch TikTok API](https://transcriptfetch.com/docs/tiktok/transcript)

Tạo API key trong tài khoản TranscriptFetch Free, giữ khóa ở backend, rồi khởi động lại dự án. Kiểm tra số tín dụng thực tế trên trang nhà cung cấp. [Tạo API key](https://transcriptfetch.com/help/api-keys) · [Hạn mức và giá](https://transcriptfetch.com/pricing)

```dotenv
TRANSCRIPTFETCH_API_KEY=
TRANSCRIPTFETCH_FREE_ACCOUNT=true
```

Workers AI phải được cấu hình bằng binding hoặc REST và chọn làm nhà cung cấp tóm tắt. Sau khi bật, link mới tự đi qua hàng đợi. Với link đã lưu, bấm **Thử trích xuất lại** một lần. Nguồn yêu cầu quyền, khóa API sai, hết tín dụng hoặc video không có đủ lời thoại vẫn hiển thị lý do trong chi tiết bài. [Cấu hình Workers AI](CLOUDFLARE_AI.md)

Worker local và Netlify tải HTML và các track khai báo trên trang theo chính sách từ chối mạng nội bộ, DNS pinning, timeout và giới hạn kích thước. Cloudflare gọi các endpoint oEmbed cố định và dùng relay HTTPS để tải HTML hoặc track của URL tùy ý. Relay đi kèm nằm trong Netlify Functions.

## Lưu đoạn chọn và chép lời từ tệp

Tại **Cài đặt**, kéo **Lưu vào Knowledge Hub** vào thanh dấu trang. Bôi đen văn bản bạn được phép sử dụng rồi bấm dấu trang. Thông tin đi qua fragment URL đến màn hình xem trước cùng origin đã cấu hình. Sau đăng nhập, màn hình xem trước gỡ fragment khỏi thanh địa chỉ. Bấm lưu mới gửi văn bản đến API. Bookmarklet chỉ lấy tiêu đề, tối đa 8.000 ký tự đã chọn và URL đã lọc để bỏ fragment cùng các tham số ngoài danh sách ID nội dung. Nếu trình duyệt chặn bookmarklet, dùng ô **Bổ sung nội dung**. Một extension có thể bổ sung thao tác nhanh hơn sau này.

Chép lời tệp là tính năng tùy chọn. Máy chủ sử dụng OpenAI Transcriptions khi `MEDIA_TRANSCRIPTION_ENABLED=true` và có `OPENAI_API_KEY`. Nó chuyển tiếp tệp người dùng chọn, tối đa 4 MiB, qua HTTPS và trả văn bản. Nhấn **Lưu nội dung và xử lý** mới ghi bản chép lời vào thư viện. Máy chủ không lưu tệp media. Nhà cung cấp tóm tắt vẫn có thể là Anthropic. [OpenAI File Transcription](https://developers.openai.com/api/docs/guides/speech-to-text)

Chạy migration `20261205000600_extraction_actions.sql` khi cập nhật dữ liệu cũ. Migration thêm phương pháp, lỗi lần trích xuất gần nhất và chế độ job. Tóm tắt, hashtag được chỉnh sửa và ghi chú được giữ khi đổi trạng thái hoặc thử lại.
