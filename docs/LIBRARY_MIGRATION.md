
# Sao lưu và chuyển thư viện

## Xác định nguồn và giữ bản sao

App ở localhost:8888 hiện dùng Supabase PostgreSQL native local. Nếu hai môi trường của bạn cùng dùng một dự án Supabase hosted, chỉ trỏ cấu hình production đến đúng dự án và kiểm tra tài khoản cùng RLS. Không cần nhập lại dữ liệu.

Với hai dự án khác nhau, tạm dừng worker và thao tác ghi trong lúc chốt bản cuối nếu cần đối chiếu chính xác. Nguồn vẫn giữ nguyên trong toàn bộ quá trình. Sao lưu PostgreSQL và Auth bằng công cụ Supabase hoặc `pg_dump` trước khi thay đổi. Bản dump đầy đủ chứa dữ liệu nhạy cảm, gồm bản ghi Auth, nên cất ở nơi lưu trữ riêng. Dùng bản dump để khôi phục vào môi trường biệt lập trước khi tiếp tục. [Supabase backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

Export mặc định dùng URL và service role của Supabase trong môi trường local. Có thể chỉ định `LIBRARY_SOURCE_URL`, `LIBRARY_SOURCE_SERVICE_ROLE_KEY` và `LIBRARY_SOURCE_EMAIL`, hoặc truyền `--source-user <uuid>`. Service role chỉ dùng trong terminal tin cậy.

```powershell
npm run library -- backup --file .artifacts/library.v2.json
npm run library -- validate --file .artifacts/library.v2.json
npm run library -- markdown --file .artifacts/library.v2.json --output .artifacts/library.md
```

JSON đầy đủ có version và SHA-256 khi xuất bằng CLI. Người dùng đã đăng nhập cũng có thể tải JSON nguyên bản ở **Cài đặt → Tải sao lưu đầy đủ**. Bản export giữ bài viết, URL, thumbnail, nội dung, tóm tắt, phiên bản, ghi chú, danh mục, hashtag, timestamp, trạng thái, job, lịch sử xử lý và cài đặt. Mật khẩu, token Auth và thông tin đăng nhập của provider không nằm trong archive. Trạng thái processing đang giữ lease được chuyển về hàng đợi để tiếp tục an toàn tại đích. Thời gian chờ quota cấp tài khoản được xác định lại theo tài khoản AI đích.

## Chuẩn bị Auth và nhập

1. Chuẩn bị một dự án đích, xác minh URL đó, áp dụng migrations và tạo Auth user trước. Khi dùng mapping, xem UUID và email chính xác trong Supabase Auth. Hãy để hồ sơ thư viện đích chưa được khởi tạo trong app để tránh danh mục mặc định trùng slug với archive.
2. Nếu cần giữ UUID Auth và mật khẩu, thực hiện di chuyển schema Auth theo hướng dẫn Supabase trước khi nhập ứng dụng. `db push` chỉ áp dụng migration schema. [Di chuyển Supabase Auth users](https://supabase.com/kb/troubleshooting/migrating-auth-users-between-projects)
3. Đặt `LIBRARY_TARGET_URL` và `LIBRARY_TARGET_SERVICE_ROLE_KEY` trong môi trường CLI tin cậy. Sao lưu dự án đích, rồi chạy dry-run. Mặc định email đích phải trùng email trong snapshot. Dùng `--target-email` để xác nhận một địa chỉ khác khi chủ tài khoản thay đổi.

```powershell
npm run library -- import --file .artifacts/library.v2.json --target-user <auth-user-uuid>
npm run library -- import --file .artifacts/library.v2.json --target-user <auth-user-uuid> --apply
npm run library -- compare --file .artifacts/library.v2.json --target-user <auth-user-uuid>
```

Dry-run sử dụng giao dịch giống import rồi rollback toàn bộ. Báo cáo theo bảng có tổng nguồn, số dòng sẽ thêm và số dòng khớp. Bước compare đối chiếu số lượng và nội dung từng bản ghi theo khóa. Kiểm tra với app sau khi đối chiếu, bao gồm tên người dùng, ghi chú, URL, category, tags, provenance và bản tóm tắt đã tạo. Mở phiên đăng nhập khác nếu có để xác nhận RLS không lộ dữ liệu.

Các UUID thư viện được giữ. Chỉ tham chiếu chủ sở hữu được ánh xạ sang UUID Auth đích đã xác minh. Chạy lại cùng snapshot sẽ bỏ qua các hàng giống hệt. Nếu cùng ID hoặc khóa nghiệp vụ trùng với dữ liệu khác, toàn bộ giao dịch dừng và trả tên bảng xung đột. So sánh trước khi cho worker đích hoạt động vì các job tiếp tục có thể tạo thay đổi hợp lệ sau nhập.

## Phục hồi và giới hạn

Khi import lỗi, giao dịch tự rollback. Nếu import đã hoàn tất và cần phục hồi, giữ nguyên nguồn và dùng bản backup trước khi nhập để khôi phục trên dự án riêng. Đối chiếu dữ liệu rồi chuyển cấu hình ứng dụng sang bản đã xác minh. Công cụ không có lệnh xóa hay reset database.

Dự án đích dùng cùng các phiên bản migration. Tệp JSON của CLI giới hạn 150 MiB và đi qua RPC, nên giới hạn payload của Supabase hoặc hosting có thể thấp hơn. Với thư viện vượt các giới hạn đó, dùng công cụ backup/restore PostgreSQL để di chuyển dữ liệu và xử lý Auth theo hướng dẫn Supabase. Nút nhập link cũ trong UI chỉ thêm URL, còn công cụ CLI phục hồi nguyên thư viện.
