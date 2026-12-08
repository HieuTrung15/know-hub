Đây là bản đồ công cụ → chức năng, đọc từ chính các file config và `package.json` trong repo.
 
## 1. Frontend
 
| Công cụ | Chức năng trong dự án |
| --- | --- |
| **React 19 + React DOM** | Toàn bộ UI, 4 page: [library.tsx](src/pages/library.tsx), [detail.tsx](src/pages/detail.tsx), [capture.tsx](src/pages/capture.tsx), [manage.tsx](src/pages/manage.tsx) |
| **React Router 7** | Điều hướng SPA (`/`, `/articles/:id`, capture, quản lý category/tag) |
| **TanStack Query 5** | Cache dữ liệu + poll trạng thái job đang xử lý, loading/error state |
| **Tailwind CSS 4** + `@tailwindcss/vite` | Styling, cấu hình qua CSS trong [styles.css](src/styles.css), không có `tailwind.config` |
| **shadcn/ui** ([components.json](components.json)) | Khuôn component style "new-york"; hiện chỉ sinh ra [button.tsx](src/components/ui/button.tsx) |
| `clsx` + `tailwind-merge` + `class-variance-authority` | Hàm `cn()` trong [utils.ts](src/lib/utils.ts) và variant của Button |
| **Lucide React** | Icon (platform icon, badge trạng thái) |
| `@fontsource-variable/manrope` | Font self-host, không gọi Google Fonts |
| `@supabase/supabase-js` (client) | Đăng nhập, giữ session, gắn token vào request API ([client.ts](src/lib/client.ts)) |
 
## 2. Backend core (dùng chung cho cả 2 nền tảng)
 
| Công cụ | Chức năng |
| --- | --- |
| **TypeScript strict** + Web Standards (`fetch`, `Request`, `Response`) | [server/api.ts](server/api.ts) là router duy nhất, chạy được trên cả Workers và Node |
| **Zod 4** | Validate input API, validate JSON output của AI, [contracts.ts](shared/contracts.ts) |
| `@supabase/supabase-js` (service role) | [db.ts](server/db.ts) — truy cập DB bằng service key phía server |
| [processing.ts](server/processing.ts) | Pipeline job: extract → lưu → gọi AI → validate → lưu summary; `dueJobs` + backoff retry |
| [errors.ts](server/errors.ts) | `AppError` có `code`/`retryable`, thông báo tiếng Việt |
 
## 3. Trích xuất nội dung
 
| Công cụ | Chức năng |
| --- | --- |
| `@mozilla/readability` | Bóc thân bài từ HTML trang web/blog |
| `linkedom` | DOM phía server để Readability chạy được (thay cho jsdom, nhẹ hơn) |
| `ipaddr.js` | Chặn SSRF: kiểm tra IP private/reserved trong [urls.ts](server/extraction/urls.ts) |
| `node:dns` + `node:https` | [node-transport.ts](server/extraction/node-transport.ts) — pin IP sau khi resolve DNS, chống DNS rebinding; **chỉ chạy trên Node**, đây là lý do Worker cần relay |
| Adapter riêng | [facebook.ts](server/extraction/facebook.ts), [adapters.ts](server/extraction/adapters.ts) — oEmbed/metadata cho TikTok, Instagram, X, YouTube |
 
## 4. AI
 
| Công cụ | Chức năng |
| --- | --- |
| **Cloudflare Workers AI** ([cloudflare.ts](server/ai/cloudflare.ts)) | Provider mặc định production, free; binding `env.AI.run()` trên Workers, REST API trên Netlify |
| `openai` SDK | Provider trả phí, chỉ bật ở local khi tắt Free Only Mode |
| `@anthropic-ai/sdk` | Provider Claude, cùng điều kiện như trên |
| **Skimming AI** ([skimming.ts](server/providers/skimming.ts)) | Provider dự phòng miễn phí, có ngân sách tháng + [skimming-usage.ts](server/providers/skimming-usage.ts) |
| [transcriptfetch.ts](server/providers/transcriptfetch.ts) | Lấy transcript/phụ đề công khai |
| [transcription.ts](server/ai/transcription.ts) | Chép lời file media (opt-in, cần OpenAI key) |
| [orchestrator.ts](server/providers/orchestrator.ts) + [provider.ts](server/ai/provider.ts) | Chọn provider, đổi provider không sửa logic xử lý bài |
| [usage.ts](server/ai/usage.ts) | Đếm token/quota, chặn vượt hạn mức ngày |
 
## 5. Database
 
| Công cụ | Chức năng |
| --- | --- |
| **Supabase PostgreSQL** | DB chính; 9 migration trong [supabase/migrations/](supabase/migrations/) |
| **Supabase Auth** | Đăng nhập email, giới hạn qua `ALLOWED_EMAIL` |
| **Row Level Security** | Cách ly dữ liệu theo `user_id` |
| RPC (`hub_enqueue`…) | Cập nhật trạng thái job an toàn trong transaction, idempotent |
| **Supabase CLI** (`npx supabase@3.5.0 stack start`) | Chạy Postgres + Auth ở local cho test tích hợp và E2E |
 
## 6. Nền tảng triển khai
 
| Công cụ | Chức năng |
| --- | --- |
| **Wrangler 4** + `@cloudflare/workers-types` | Dev/deploy Workers; [wrangler.jsonc](wrangler.jsonc) khai báo Static Assets, Queues, cron, binding AI |
| [platforms/cloudflare/worker.ts](platforms/cloudflare/worker.ts) | Entry Workers: `fetch` + `queue` consumer + `scheduled` cron |
| `@netlify/functions` | Type + `config` cho 4 function: api, dispatch (cron), process-background, extract (relay) |
| `@netlify/zip-it-and-ship-it` | `npm run check:netlify` — bundle thử function trước khi deploy |
| [netlify.toml](netlify.toml) | Build command, publish dir, SPA fallback, security header |
 
## 7. Build & dev
 
| Công cụ | Chức năng |
| --- | --- |
| **Vite 8** (dùng Rolldown) | Dev server + build; proxy `/api` sang API local, tách chunk `supabase`; **chặn build nếu `VITE_SUPABASE_PUBLISHABLE_KEY` không phải anon key** |
| `tsc -b` | Typecheck project references, chạy trước mỗi build |
| `tsx` | Chạy script TS trực tiếp: [local.ts](scripts/local.ts) (API server local, port 8788), library-transfer, evaluate-ai |
| **PWA thuần, không plugin** | [manifest.webmanifest](public/manifest.webmanifest) (share target), [sw.js](public/sw.js) viết tay, [offline.html](public/offline.html) |
 
## 8. Test
 
| Công cụ | Chức năng |
| --- | --- |
| **Vitest** ([vitest.config.ts](vitest.config.ts)) | 9 file unit test: URL, extraction, platform, AI, skimming, transcript |
| Vitest config riêng ([vitest.integration.config.ts](vitest.integration.config.ts)) | Test tích hợp với Supabase local, timeout 25s |
| **Playwright** | E2E trên Chrome/Edge, tự khởi động cả API test server và Vite ở port 5178 |
| [scripts/evaluate-ai.ts](scripts/evaluate-ai.ts) | Đánh giá chất lượng tóm tắt theo fixture |
| [scripts/test-real-ai.ts](scripts/test-real-ai.ts) | Test với API key thật, chỉ chạy khi chủ động bật |
 
## 9. CI & bảo mật
 
| Công cụ | Chức năng |
| --- | --- |
| **GitHub Actions** ([ci.yml](.github/workflows/ci.yml)) | 1 job chạy tuần tự: gitleaks → npm audit → unit → Supabase local → integration → E2E → build → secret check → dry-run cả 2 nền tảng |
| **gitleaks 8.30.1** (pin SHA256) | Quét toàn bộ history tìm secret bị commit |
| `npm audit --audit-level=high` | Chặn CVE mức cao |
| [check-client-secrets.mjs](scripts/check-client-secrets.mjs) | Grep bundle `dist/` để chắc chắn tên biến server-only không lọt ra client |
| `overrides` trong package.json | Ghim phiên bản an toàn cho dependency lồng của Netlify toolchain |
 
**Không có trong dự án**: ESLint, Prettier, Husky, Docker, Storybook. Chất lượng code dựa vào `tsc` strict + test, không có linter.
 
---
*Bỏ qua: chưa đọc nội dung chi tiết từng migration, từng adapter và từng test case — mô tả chức năng suy ra từ tên file, import và config. Rủi ro: một vài dependency có thể còn công dụng thứ hai mà tôi chưa thấy; nếu bạn cần chính xác cho một module cụ thể thì nói tên, tôi đọc kỹ file đó.*