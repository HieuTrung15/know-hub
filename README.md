
# Personal AI Knowledge Hub

Thư viện cá nhân bằng tiếng Việt để lưu link ngay, xử lý nội dung ở nền và tìm lại theo từ khóa, danh mục hoặc hashtag. Link và job được ghi trong cùng giao dịch. Bạn có thể mở nguồn gốc và chỉnh sửa ghi chú, thông tin phân loại hoặc tóm tắt kể cả khi nguồn bị chặn hay dịch vụ AI chưa được cấu hình.

## Chạy local

Cần Node.js 22.13 trở lên. Trên Windows có thể chạy Supabase native trong WSL Ubuntu 24.04. Dùng cùng thư mục dự án ở cả hai terminal. Cách này dùng PostgreSQL, Supabase Auth và PostgREST thật trên máy. Tham khảo [tài liệu Supabase native](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes).

Trong PowerShell tại dự án:

```powershell
npm ci
wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 stack start --runtime native
wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 status --env | node scripts/setup-local.mjs
```

Thay đường dẫn WSL nếu repo nằm ở vị trí khác. Trên Linux hoặc macOS Apple Silicon, chạy trực tiếp phần lệnh bắt đầu từ `npx`. Script thiết lập chỉ chấp nhận Supabase loopback, tạo `.env` và ghi thông tin đăng nhập thử vào `.artifacts/local-login.txt`. Chạy một lần cho mỗi stack mới. Dùng `npx supabase@3.5.0 migration up` để áp dụng migration mới ở local. Nếu CLI chọn nhầm stack sau khi đổi thư mục hoặc nhánh Git, xem `stack list` và truyền `--stack <id>` cho `stack status` hoặc `stack restart`.

Mở hai terminal PowerShell:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

Mở [ứng dụng local](http://127.0.0.1:5173) và đăng nhập. Worker ở terminal API vẫn chạy khi đóng trình duyệt. Sau khi khởi động lại, worker tiếp tục các job đến hạn trong PostgreSQL. Dùng `npm run build` rồi `npm run preview` để kiểm tra bản build và service worker trên local.

Khi chuyển sang Netlify Dev trên cổng 8888, dừng tiến trình `npm run dev:api` cũ nếu cả hai dùng chung cơ sở dữ liệu. Hai worker cùng lấy job từ một hàng đợi, nên một tiến trình cũ có thể nhận job trước bản vừa cập nhật.

## Cấu hình AI

Mẫu `.env.example` bật chế độ chỉ dùng hạn mức miễn phí và chọn Workers AI. Cấu hình Workers AI ở máy chủ, hoặc chọn OpenAI hay Claude ở local bằng cách tắt `AI_FREE_ONLY` và đặt `SUMMARY_PROVIDER` tương ứng. `AI_PROVIDER` vẫn được đọc khi không đặt `SUMMARY_PROVIDER`. Xem [Kiến trúc nhà cung cấp](docs/AI_PROVIDER_ARCHITECTURE.md), [Skimming AI](docs/SKIMMING_INTEGRATION.md), [Workers AI](docs/CLOUDFLARE_AI.md), [Hạn mức](docs/FREE_TIER_LIMITS.md) và [Xử lý lỗi](docs/PROVIDER_TROUBLESHOOTING.md).

- **OpenAI** đặt `AI_PROVIDER=openai`, `AI_MODEL=gpt-5-mini` hoặc ID hỗ trợ Structured Outputs mà tài khoản có quyền sử dụng, và đặt `OPENAI_API_KEY` bằng khóa của dự án OpenAI API. [Structured Outputs qua Responses API](https://developers.openai.com/api/docs/guides/structured-outputs)
- **Anthropic** đặt `AI_PROVIDER=anthropic`, `AI_MODEL=claude-sonnet-4-6` hoặc ID Claude hỗ trợ Structured Outputs, và đặt `ANTHROPIC_API_KEY` bằng khóa Anthropic API. [Structured Outputs qua Messages API](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- Giữ khóa ở môi trường máy chủ và khởi động lại tiến trình API sau khi sửa `.env`. Vào **Cài đặt → Kiểm tra kết nối AI** để chạy một yêu cầu thử, có thể phát sinh phí.
- `AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS`, `AI_DAILY_LIMIT` và `PROCESSING_CONCURRENCY` điều chỉnh độ dài, chi phí và số job có thể chạy song song. Hạn mức ngày tính theo UTC và bao gồm lần gọi đã gửi nhưng trả lỗi.
- Trên [Netlify Dev local](http://localhost:8888), dùng **Cài đặt → Cấu hình và xử lý AI** để chọn OpenAI hoặc Claude đã cấu hình, kiểm tra kết nối, rồi bấm **Xử lý bài đang chờ** hoặc **Thử lại bài lỗi**. Mỗi lượt nhận tối đa 25 bài và có xác nhận vì các lượt local dùng hạn mức của khóa API.
- Production dùng Workers AI. Cấu hình binding trên Cloudflare hoặc REST server-side trên Netlify và xác nhận tài khoản **Workers Free**. Khi quota hết, bài chuyển sang **Chờ hạn mức AI** và tiếp tục sau 00:00 UTC. Theo dõi số neurons trong dashboard Cloudflare. [Workers AI Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## Sử dụng và sao lưu

- Trên trang **Tổng quan**, dán một hoặc nhiều URL HTTPS, mỗi link một dòng. Ứng dụng lưu link và tự tạo tóm tắt khi đọc được nội dung nguồn. Với URL trùng đơn lẻ, ứng dụng mở lại bài đã lưu.
- Với link bài trong nhóm Facebook, bộ trích xuất có thể đọc văn bản mà trang permalink gửi công khai cho trình duyệt để hiển thị bài. Tóm tắt được ghi nguồn là **Văn bản bài đăng công khai**. Nếu trang yêu cầu quyền hoặc chỉ có metadata, ứng dụng giữ link và hiển thị lý do.
- Tại **Cài đặt → Nhập link**, dán văn bản hoặc chọn tệp TXT, Netscape Bookmarks HTML, JSON là mảng URL hoặc JSON xuất từ ứng dụng. Mỗi lượt nhập tối đa 50 link. Kết quả hiển thị link trùng và lỗi. Phần chưa nhập sẽ giữ lại cho lượt sau.
- Khi nguồn thiếu nội dung, vào chi tiết bài, chọn loại văn bản, phụ đề hoặc bản chép lời rồi bấm **Lưu nội dung và xử lý**.
- **Thử trích xuất lại** tải lại link gốc. **Tạo tóm tắt** dùng phần văn bản đã có trong thư viện. Chi tiết bài hiển thị kết quả trích xuất và lỗi AI riêng.
- Dùng **Cài đặt → Lưu đoạn đã chọn từ trình duyệt** để tạo bookmarklet. Trên trang bạn được phép đọc, bôi đen văn bản rồi bấm bookmark. Duyệt URL, tiêu đề và đoạn trích trước khi lưu.
- Để bật **Chép lời từ tệp**, đặt `MEDIA_TRANSCRIPTION_ENABLED=true` và `OPENAI_API_KEY` trên máy chủ. Mặc định dùng `gpt-transcribe`, có thể đổi qua `OPENAI_TRANSCRIPTION_MODEL`. Tính năng hỗ trợ tệp âm thanh hoặc video do bạn chọn, tối đa 4 MiB. Mở bài, tải tệp, kiểm tra bản chép lời và bấm **Lưu nội dung và xử lý**. [OpenAI File Transcription](https://developers.openai.com/api/docs/guides/speech-to-text)
- **Cài đặt → Xuất thư viện** tải JSON riêng gồm bài, văn bản nguồn, tóm tắt, ghi chú, danh mục, hashtag và cài đặt. Nhập JSON từ giao diện chỉ khôi phục link. Khi thư viện vượt giới hạn kích thước phản hồi của hosting, hoặc khi cần phục hồi dữ liệu đầy đủ, dùng bản sao lưu PostgreSQL hoặc bản sao lưu từ Supabase. Kiểm tra khôi phục trên một cơ sở dữ liệu riêng trước khi ghi đè dữ liệu đang dùng. [Sao lưu cơ sở dữ liệu Supabase](https://supabase.com/docs/guides/platform/backups)
- **Tải sao lưu đầy đủ** xuất archive v2. Dùng `npm run library` để sao lưu với SHA-256, kiểm tra, chuyển Markdown, nhập thử, nhập thực tế và so sánh với đích. Tóm tắt nhập từ local vẫn giữ provider và model ban đầu. [Hướng dẫn chuyển thư viện](docs/LIBRARY_MIGRATION.md)
- PWA có thể nhận link qua menu Share trên trình duyệt và thiết bị hỗ trợ Web Share Target. Trên thiết bị khác, dùng sao chép và dán. Thư viện cần mạng để đọc và ghi dữ liệu.

## Xác minh

```text
npm run typecheck
npm test
npm run test:integration
npm run test:e2e
npm run test:secrets
npm run build
npm run check:cloudflare
npm run check:netlify
```

Kiểm thử tích hợp và E2E dùng Supabase local. E2E Windows mặc định dùng Edge đã cài. Trên Linux hoặc macOS, chạy `npx playwright install chromium` trước. Unit tests và E2E dùng provider giả lập. Muốn gọi API AI thật, đặt `RUN_PAID_AI_TEST=1` rõ ràng rồi chạy `node --env-file=.env --import tsx scripts/test-real-ai.ts`.

Hai lệnh `check:*` kiểm tra đóng gói trên máy. Cloudflare còn có thể kiểm tra bằng `npm run dev:cloudflare`. Đọc hướng dẫn nền tảng để cấu hình queue, cron và secrets trước khi chọn triển khai.

### Kết quả kiểm tra local ngày 05/12/2026

| Kiểm tra | Kết quả |
| --- | --- |
| Unit tests | 57 đạt, gồm trích xuất, OpenAI, Claude, Workers AI binding/REST giả lập, lỗi model và quota |
| Supabase tích hợp | 6 đạt với Auth và PostgreSQL thật, gồm RLS, chuyển archive, bảo toàn tóm tắt, xử lý hàng loạt và tiếp tục sau quota |
| Playwright trên Edge | 2 luồng đạt. Kiểm tra giao diện và dữ liệu PostgreSQL cho Facebook công khai, Facebook metadata, nhóm hạn chế, video, lỗi AI, retry, bookmarklet, upload và dữ liệu được chỉnh sửa |
| Build và adapter | Build Vite, bundle Wrangler dry run có AI binding, 4 gói Netlify Functions và kiểm tra frontend loại 7 dấu hiệu secret |
| Netlify Dev | API ở localhost:8888 trả môi trường development và trạng thái chưa có credentials |
| Chuyển dữ liệu | Dry-run kiểm tra trên Supabase local biệt lập. Import khớp dữ liệu khi đối chiếu và lần chạy lại thêm 0 bản ghi |

Kiểm tra trình duyệt dùng provider giả lập. Các lượt gọi AI bằng khóa thật, menu Share của hệ điều hành mobile và các bản chạy hosted nằm ngoài đợt xác minh local này.

## Mã nguồn và vận hành

| Vị trí | Vai trò |
| --- | --- |
| `src/` | React, Vite, Router, TanStack Query, Tailwind và component shadcn/ui |
| `shared/` | Zod và contract dùng chung |
| `server/` | API, auth, trích xuất, client AI và vòng đời job |
| `platforms/` | Worker Cloudflare và Netlify Functions |
| `supabase/` | Schema, khóa, RLS, tìm kiếm và giao dịch job |
| `public/` | PWA, icon và trang báo ngoại tuyến |
| `tests/` | Unit, tích hợp với Supabase và Playwright |
| `.github/workflows/` | CI chạy lại kiểm thử và kiểm tra đóng gói trên GitHub |

Tài liệu chi tiết gồm [đánh giá nâng cấp](docs/UPGRADE_PLAN.md), [đánh giá nhà cung cấp AI](docs/AI_PROVIDER_EVALUATION.md), [kiến trúc](docs/ARCHITECTURE.md), [trích xuất](docs/EXTRACTION.md), [API](docs/API.md), [cơ sở dữ liệu và Supabase](docs/DATABASE.md), [Cloudflare](docs/DEPLOY_CLOUDFLARE.md) và [Netlify](docs/DEPLOY_NETLIFY.md).

## Giới hạn và hướng phát triển

Link xã hội phụ thuộc nội dung công khai mà nguồn trả về. Video có bản chép lời trong dữ liệu cấu trúc hoặc track phụ đề công khai có thể được xử lý tự động. Cloudflare cần relay ghim IP để tự tải HTML tùy ý. Link rút gọn chưa được phân giải có thể được lưu riêng với đích nếu người dùng dán cả hai URL.

Phiên bản 2 có thể thêm tìm kiếm ngữ nghĩa tùy chọn, nhập và phục hồi toàn bộ bản xuất JSON, bản mở rộng trình duyệt cho trải nghiệm lưu bằng một nút và tích hợp nguồn transcript được cấp quyền.
