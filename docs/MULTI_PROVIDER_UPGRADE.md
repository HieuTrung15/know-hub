# Đánh giá nâng cấp nhiều nhà cung cấp

React, Vite và TanStack Query gọi API dùng chung. Supabase Auth xác thực chủ sở hữu. PostgreSQL lưu URL, nội dung, bản tóm tắt, danh mục, hashtag và job. `hub_save` lưu URL cùng job trong một giao dịch. Lease PostgreSQL bảo vệ mỗi job khi Worker và Netlify cạnh tranh.

```text
Thư viện React → API xác thực → Supabase + job
  → Cloudflare Queue / Netlify Background Function / worker local
  → Existing Extractor hoặc nội dung do người dùng cung cấp
  → Skimming dự phòng khi có URL công khai hợp lệ
  → Workers AI hoặc nhà cung cấp local đã chọn nếu có văn bản nguồn
  → Xác thực Zod → hub_finish → Thư viện
```

- `server/extraction` đã phân biệt HTML, văn bản bài đăng, phụ đề và metadata. Node transport kiểm tra DNS, IP và redirect. Cloudflare dùng relay đã xác thực cho HTML tổng quát.
- `server/ai` đã có Cloudflare binding/REST, OpenAI và Anthropic. `ai_runs` và `ai_quota_windows` đã lưu lượt gọi và thời điểm phục hồi. Cloudflare cần xác nhận tài khoản Free ở máy chủ.
- Skimming công bố ingest website, chat theo nền tảng và phản hồi `answer` kèm `sources`. TikTok và Facebook Reels chưa có hợp đồng API phù hợp được xác minh. Adapter sẽ dùng danh sách khả năng công khai đã xác minh, giữ phân biệt văn bản nguồn và tóm tắt của Skimming. [Skimming Developer APIs](https://www.skimming.ai/developer-apis)
- Model mặc định vẫn là `@cf/openai/gpt-oss-20b`. Cloudflare tính theo neurons. Cấu hình ngân sách số lượt của ứng dụng được lưu riêng với số neurons của nhà cung cấp. [Danh mục model](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/) · [Hạn mức Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- Bộ điều phối dùng lại pipeline và kết quả Zod. Migration bổ sung trường tùy chọn và RPC duy trì ngân sách Skimming nguyên tử. Settings chỉ lấy cấu hình, trạng thái và số lượt, khóa tiếp tục nằm ở máy chủ.
- Kiểm tra với fixture HTTP, Supabase local và trình duyệt. Sao lưu trước khi áp dụng migration vào thư viện local. Kiểm tra đóng gói hai hosting ở local. Lượt gọi thật chỉ chạy khi có quyền dùng quota.

## Tệp triển khai

| Khu vực | Tệp |
| --- | --- |
| Nhà cung cấp và định tuyến | `server/providers/orchestrator.ts`, `server/providers/skimming.ts`, `server/providers/skimming-usage.ts`, `server/ai/service.ts`, `server/ai/usage.ts`, `server/extraction/extract.ts`, `server/processing.ts` |
| API, cấu hình và dữ liệu | `server/api.ts`, `server/config.ts`, `shared/contracts.ts`, `shared/library-archive.ts`, `supabase/migrations/20261205000900_multi_provider.sql`, `.env.example`, `scripts/local.ts` |
| Giao diện | `src/components/ai-settings.tsx`, `src/pages/detail.tsx`, `src/lib/library.ts` |
| Kiểm thử | `tests/unit/skimming.test.ts`, `tests/unit/extraction.test.ts`, `tests/integration/upgrade.test.ts`, `tests/e2e/library.spec.ts`, `tests/e2e/server.ts`, `tests/extraction-fixtures.ts`, `scripts/check-client-secrets.mjs` |
| Tài liệu | `README.md`, `docs/MULTI_PROVIDER_UPGRADE.md`, `docs/AI_PROVIDER_ARCHITECTURE.md`, `docs/SKIMMING_INTEGRATION.md`, `docs/CLOUDFLARE_AI.md`, `docs/FREE_TIER_LIMITS.md`, `docs/PROVIDER_TROUBLESHOOTING.md`, `docs/API.md` và hai hướng dẫn triển khai |

Database local được sao lưu rồi áp dụng migration bổ sung. Đối chiếu sau nâng cấp khớp hồ sơ và 11 bảng thư viện trong archive. Trích xuất HTTP thực tế xác nhận toàn văn website IANA và 4.710 ký tự của bài Facebook đã lưu. Hợp đồng Skimming và Cloudflare có kiểm thử giả lập. API Skimming và suy luận Workers AI bằng credential thật chưa được xác minh.
