# Hướng dẫn Knowledge Hub

**Knowledge Hub** là thư viện cá nhân bằng tiếng Việt để lưu liên kết, tóm tắt nội dung và tìm lại theo từ khóa, danh mục hoặc hashtag. Ứng dụng lưu liên kết ngay khi bạn gửi. Việc trích xuất và tóm tắt diễn ra ở nền.

## 1. Cài đặt và chạy trên Windows

### Cài lần đầu

Cần Node.js từ 22.13 trên Windows, npm, WSL với Ubuntu 24.04 và Node.js/npm trong Ubuntu để chạy Supabase CLI. Node.js 24 là phiên bản dùng cho Netlify trong dự án. Hướng dẫn dưới đây dùng đường dẫn `D:\know-hub`. Nếu bạn đặt dự án ở chỗ khác, đổi cả đường dẫn PowerShell lẫn đường dẫn WSL. [Cài WSL](https://learn.microsoft.com/en-us/windows/wsl/install) · [Chạy Supabase native](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)

Chạy trong PowerShell từ thư mục dự án. Dòng cuối chỉ dùng khi tạo cấu hình và tài khoản cho stack mới.

```powershell
Set-Location D:\know-hub
npm ci
wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 stack start --runtime native
wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 status --env | node scripts/setup-local.mjs
```

Script tạo `.env` từ mẫu và lưu thông tin đăng nhập local vào `.artifacts/local-login.txt`. Với máy đã có `.env` và tài khoản local, dùng cấu hình hiện tại và chuyển sang bước chạy. Sau khi cập nhật mã nguồn có migration mới, chạy `wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 migration up` để cập nhật Supabase local.

### Chạy hằng ngày

1. Nếu Supabase local đã dừng, dùng khối lệnh bên dưới. `f6822b0f` là ID stack của workspace này. Trên máy khác, chạy `stack list` và thay ID bằng stack của bạn.

   ```powershell
   wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 stack list
   wsl -d Ubuntu-24.04 --cd /mnt/d/know-hub -- npx --yes supabase@3.5.0 stack restart --stack f6822b0f
   ```

2. Tại `D:\know-hub`, mở hai terminal PowerShell. Chạy mỗi lệnh ở một terminal và giữ cả hai mở.

   | Terminal | Lệnh | Vai trò |
   | --- | --- | --- |
   | Backend | `npm run dev:api` | API và worker nền ở cổng `8788` |
   | Frontend | `npm run dev` | Giao diện Vite ở cổng `5173` |

3. Mở ứng dụng và đăng nhập bằng tài khoản local. Sau khi sửa khóa AI trong `.env`, nhấn **Ctrl+C** tại terminal backend rồi chạy lại `npm run dev:api`. Nếu đổi URL hoặc khóa công khai Supabase, khởi động lại cả frontend. [Mở Knowledge Hub ở cổng 5173](http://localhost:5173)

### Chạy với Netlify Dev ở cổng 8888

Dùng cách này khi cần chạy thử Netlify Functions trên máy. Dừng hai tiến trình Node và Vite ở chế độ trên trước khi chuyển sang Netlify Dev. Hai worker dùng cùng hàng đợi nếu cùng trỏ vào một Supabase.

```powershell
Set-Location D:\know-hub
$env:NETLIFY_JOB_ORIGIN = 'http://127.0.0.1:8888'
$env:JOB_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:HUB_VITE_CACHE_DIR = '.artifacts/vite-netlify'
npm exec --yes --package=netlify-cli -- netlify dev --offline --port 8888 --command 'npm run dev -- --port 5176 --strictPort --bypass-lock' --target-port 5176 --framework '#custom'
```

Giữ terminal mở và dùng cổng 8888 để truy cập. Sau khi sửa `.env`, dừng Netlify Dev bằng **Ctrl+C** rồi chạy lại khối lệnh. Lịch quét job của Netlify có trên bản published. Khi thử local và gặp job cần chạy lại, dùng nút xử lý lại trên giao diện. [Mở Knowledge Hub ở cổng 8888](http://localhost:8888)

## 2. Cấu hình AI và sử dụng

### Chọn nhà cung cấp

Khai báo trong `.env` ở thư mục gốc. Các giá trị trống bên dưới dành cho thông tin tài khoản của bạn. Chỉ dùng cờ xác nhận gói miễn phí khi tài khoản tương ứng đang ở gói Free.

```dotenv
AI_FREE_ONLY=true
SUMMARY_PROVIDER=cloudflare
CLOUDFLARE_AI_FREE_ACCOUNT=true
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_AI_API_TOKEN=
CLOUDFLARE_AI_MODEL=@cf/openai/gpt-oss-20b
```

Cloudflare Workers AI tóm tắt qua REST khi chạy local hoặc trên Netlify. Cloudflare Worker dùng binding `AI`. Sau khi nạp cấu hình, vào **Cài đặt → Cấu hình và xử lý AI → Kiểm tra kết nối AI**. Thao tác kiểm tra gọi nhà cung cấp đã chọn. [Lấy Account ID và Workers AI API Token](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)

| Công cụ | Cách dùng trong dự án |
| --- | --- |
| **TranscriptFetch** | Dự phòng cho video TikTok đủ điều kiện khi nguồn thiếu văn bản. Thêm `TRANSCRIPTFETCH_API_KEY` và `TRANSCRIPTFETCH_FREE_ACCOUNT=true`, chọn Workers AI rồi khởi động lại. [Tạo API key](https://transcriptfetch.com/help/api-keys) |
| **Skimming AI** | Dự phòng cho các nguồn công khai được hỗ trợ khi chỉ có metadata hoặc chưa đủ văn bản. Thêm `SKIMMING_API_KEY` và `SKIMMING_ENABLED=true`. Có thể giới hạn website bằng `SKIMMING_WEBSITE_HOSTS` và ngân sách bằng `SKIMMING_MONTHLY_REQUEST_BUDGET`. [Thiết lập Skimming](SKIMMING_INTEGRATION.md) |
| **OpenAI hoặc Anthropic** | Tùy chọn phát triển local. Đặt `AI_FREE_ONLY=false`, chọn `SUMMARY_PROVIDER=openai` hoặc `anthropic` và điền `OPENAI_API_KEY` hoặc `ANTHROPIC_API_KEY`. Các lời gọi dùng hạn mức của tài khoản đã chọn. |

Frontend dùng `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY`. Giữ `SUPABASE_SERVICE_ROLE_KEY` và token của các nhà cung cấp ở phía máy chủ. Dùng `.env.example` khi chia sẻ cấu hình mẫu.

### Lưu và xử lý một bài

1. Tại **Tổng quan**, dán một hoặc nhiều URL HTTPS rồi bấm **Lưu link**. Bạn có thể mở nguồn gốc và bổ sung ghi chú ngay.
2. Trong trang chi tiết, xem riêng trạng thái trích xuất và trạng thái AI. Với TikTok, ứng dụng ưu tiên văn bản công khai. Khi thiếu văn bản, URL có đúng ID do TikTok oEmbed xác nhận có thể được chuyển đến TranscriptFetch. Knowledge Hub kiểm tra lại ID bản chép lời, lưu văn bản rồi gọi Workers AI.
3. Với bài ở trạng thái **Cần nội dung**, thử **Thử trích xuất lại** hoặc dán nội dung, caption hay bản chép lời bạn được phép sử dụng vào **Bổ sung nội dung**. **Tạo tóm tắt** dùng lại văn bản đã lưu. Nếu giao diện yêu cầu xác nhận gửi nội dung thủ công cho Workers AI, xác nhận ở bước này. [Quy tắc trích xuất theo nền tảng](EXTRACTION.md)

Nếu nguồn chỉ trả metadata, trạng thái bài cho biết nguồn còn thiếu. Khi đã hết hạn mức Workers AI, bài có thể chờ tới kỳ tiếp theo. Với các lỗi tạm thời, worker hẹn thời điểm thử lại. [Xử lý lỗi nhà cung cấp](PROVIDER_TROUBLESHOOTING.md)

## 3. Thiết kế hệ thống

```mermaid
flowchart TD
    UI["Trình duyệt · React PWA"] -->|"Đăng nhập"| AUTH["Supabase Auth"]
    UI -->|"URL và access token"| API["API TypeScript"]
    API <-->|"Lưu bài, đọc dữ liệu và trạng thái"| DB[("Supabase PostgreSQL")]
    API -->|"Gửi ID job trên Cloudflare hoặc Netlify"| WORKER["Worker xử lý nền"]
    DB -->|"Job đến hạn"| WORKER
    WORKER -->|"Lấy văn bản"| SOURCE["HTML công khai, phụ đề hoặc nhà cung cấp nguồn"]
    WORKER -->|"Tóm tắt văn bản"| AI["Workers AI, OpenAI hoặc Anthropic"]
    WORKER -->|"Lưu nội dung, tóm tắt hoặc lỗi"| DB
```

1. **Lưu và chống trùng.** API kiểm tra phiên Supabase Auth, email được cấp quyền và chuẩn hóa URL. PostgreSQL chống trùng theo chủ sở hữu, dựa vào URL chuẩn hoặc ID nội dung nếu nền tảng cung cấp. Bài và job được tạo trong cùng giao dịch.
2. **Xử lý nền.** Worker nhận job từ hàng đợi hoặc đọc job đến hạn trong PostgreSQL. Một job đang hoạt động có quyền xử lý theo thời hạn, gọi là *lease*, để các worker xử lý song song vẫn tránh cùng ghi kết quả một bài. Nội dung đã lưu được dùng lại khi chỉ cần thử lại bước AI.
3. **Trích xuất và tóm tắt.** Bộ trích xuất đọc HTML, metadata hoặc phụ đề công khai tùy nguồn. Máy chủ giới hạn yêu cầu tải và kiểm tra địa chỉ đích. Bản tóm tắt được kiểm tra cấu trúc bằng Zod rồi lưu cùng ý chính, danh mục đề xuất, hashtag và nguồn tạo. Kết quả Skimming đã là tóm tắt được ghi rõ nguồn; nó không cần qua một lượt tóm tắt nữa.
4. **Tra cứu.** PostgreSQL tạo chỉ mục tìm theo tiêu đề, tóm tắt, ghi chú và nhãn. Tìm kiếm chuẩn hóa dấu tiếng Việt. RLS giới hạn bản ghi mà mỗi tài khoản được đọc. API dùng service role ở máy chủ cho các thao tác ghi theo chủ sở hữu. [Chi tiết bảng dữ liệu và chỉ mục](DATABASE.md)

### Thành phần và công nghệ

| Thành phần | Công nghệ và vị trí |
| --- | --- |
| Giao diện | React, TypeScript, Vite, React Router, TanStack Query, Tailwind CSS và Lucide. Giao diện và luồng lưu ở `src/`. PWA và service worker ở `public/`. |
| API và xử lý nền | TypeScript, Web Fetch API, Zod. API ở `server/api.ts`, vòng đời job ở `server/processing.ts`, hợp đồng dữ liệu ở `shared/`. |
| Xác thực và lưu trữ | Supabase Auth, PostgreSQL và PostgREST. Schema, RLS, tìm kiếm và giao dịch được định nghĩa trong `supabase/migrations/`. |
| Đọc nguồn | LinkeDOM, Mozilla Readability và bộ trích xuất riêng theo nền tảng ở `server/extraction/`. Dịch vụ dự phòng ở `server/providers/`. |
| Tóm tắt | Workers AI, OpenAI SDK hoặc Anthropic SDK theo cấu hình. Mã tóm tắt ở `server/ai/`. |
| Runtime và triển khai | Node.js local, Netlify Functions hoặc Cloudflare Workers. Runtime triển khai nằm trong `platforms/`. |

### Các môi trường chạy

| Môi trường | Cơ chế xử lý job | Tệp cấu hình |
| --- | --- | --- |
| Node local | Tiến trình API đọc job đến hạn trong PostgreSQL | `scripts/local.ts`, `vite.config.ts` |
| Netlify | Background Function đã xác thực. Scheduled Function quét job đến hạn trên bản published. | `netlify.toml` |
| Cloudflare | Cloudflare Queues xử lý nền và Cron quét job đến hạn. Relay HTTPS hỗ trợ tải HTML tùy ý. | `wrangler.jsonc` |

Khi triển khai, dùng Supabase cho môi trường đích, áp dụng migration theo thứ tự và đặt secret đúng phạm vi build hoặc runtime. `npm run build` tạo giao diện trong `dist/`. [Triển khai Netlify](DEPLOY_NETLIFY.md) · [Triển khai Cloudflare](DEPLOY_CLOUDFLARE.md)

## 4. Công cụ kiểm thử và vận hành

| Cần làm | Lệnh hoặc công cụ |
| --- | --- |
| Kiểm tra kiểu và logic | `npm run typecheck`, `npm test` với TypeScript và Vitest |
| Kiểm tra API và dữ liệu | `npm run test:integration` với Supabase local |
| Kiểm tra thao tác trên web | `npm run test:e2e` với Playwright. Windows dùng Edge mặc định. |
| Kiểm tra bản build | `npm run build`, sau đó `npm run test:secrets` để kiểm tra secret trong frontend |
| Kiểm tra đóng gói | `npm run check:netlify`, `npm run check:cloudflare` với Wrangler dry-run |
| Lưu nội dung từ trang đang đọc | Bookmarklet tại **Cài đặt → Lưu đoạn đã chọn từ trình duyệt** |
| Sao lưu dữ liệu thư viện | **Cài đặt → Tải sao lưu đầy đủ** hoặc CLI `npm run library` |

Các bài kiểm thử tự động sử dụng nhà cung cấp AI giả lập. GitHub Actions chạy kiểm thử và đóng gói theo cấu hình của repo. [Workflow CI](../.github/workflows/ci.yml)

```powershell
npm run library -- backup --file .artifacts/library.v2.json
npm run library -- validate --file .artifacts/library.v2.json
```

Archive v2 giữ bài, nội dung, tóm tắt, ghi chú, nhãn và lịch sử xử lý. CLI có chế độ nhập thử để kiểm tra dữ liệu trước khi ghi vào dự án đích. Dùng cơ chế sao lưu Supabase cho dữ liệu đăng nhập và toàn bộ cơ sở dữ liệu. [Sao lưu và chuyển thư viện](LIBRARY_MIGRATION.md)
