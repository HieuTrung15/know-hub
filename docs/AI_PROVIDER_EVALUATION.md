
# Đánh giá nhà cung cấp AI

## Bộ dữ liệu và kết quả hiện tại

Bộ fixture có 20 nội dung tiếng Việt do nhóm viết cho kiểm thử, gồm tình huống tài liệu, học tập, công nghệ và đời sống. Mỗi mẫu có văn bản gốc và các ý làm chuẩn đối chiếu. Các tình huống là dữ liệu tổng hợp, không chứa nội dung thư viện riêng tư. [Bộ fixture](../tests/fixtures/ai-evaluation.ts)

Lần kiểm tra local ngày 05/12/2026 đã đọc bộ 20 mẫu và chạy lệnh khảo sát không gọi provider. Các test hợp đồng dùng phản hồi giả lập để kiểm tra JSON/schema, quota và lỗi model. Môi trường chưa có credentials thật của cả ba provider. Do đó chưa có điểm chất lượng, độ trễ mạng hay chi phí thực đo.

| Nhà cung cấp | Chất lượng tiếng Việt | JSON, độ trễ và chi phí thực tế |
| --- | --- | --- |
| OpenAI | Chưa chấm | Chưa đo |
| Anthropic Claude | Chưa chấm | Chưa đo |
| Cloudflare Workers AI | Chưa chấm | Chưa đo |
| Gemini | Chưa tích hợp | Chưa đo |

## Cách chạy so sánh

Khảo sát model sẽ dùng và xác nhận số ca trước khi gọi. Khi chủ dự án cấp quyền dùng quota, cung cấp credentials trong môi trường máy chủ và chạy lại với hai điều kiện opt-in.

```powershell
npm run ai:evaluate -- --providers openai,cloudflare
$env:RUN_PAID_AI_TEST = '1'
npm run ai:evaluate -- --run --providers openai,cloudflare --count 20 --output .artifacts/provider-evaluation.json
Remove-Item Env:RUN_PAID_AI_TEST
```

Đổi `openai` thành `anthropic` nếu local dùng Claude. Cloudflare qua REST cần account ID, token máy chủ và `CLOUDFLARE_AI_FREE_ACCOUNT=true` sau khi xác minh tài khoản ở Workers Free. Model ghi trong JSON là model provider báo khi có sẵn. Chạy một ca với `--count 1` để thử trước. Nếu hết quota hoặc credential/model sai, công cụ dừng provider gặp lỗi.

Đối chiếu từng tóm tắt với văn bản gốc, chấm độ chính xác và ngôn ngữ từ 0–2, ghi nội dung suy diễn nếu có. JSON ghi tỉ lệ bắt được từ khóa của các ý chính và hashtag, khớp category, số điểm chính, số phản hồi đúng schema, độ trễ và token khi provider trả về. Các chỉ số từ khóa có thể bỏ sót diễn đạt tương đương. Chất lượng tiếng Việt và tính đúng của sự kiện cần đọc đối chiếu. Đối chiếu vai trò reviewer nhất quán giữa các provider, và kiểm tra neurons hoặc chi phí thực trong dashboard theo thời điểm gọi. [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
