# G&G.store — web catalogue túi xách

Web giới thiệu sản phẩm cho shop bán túi qua FB/IG/TikTok. Khách xem catalogue rồi bấm nút **Nhắn tin** để chốt đơn qua các kênh quen thuộc. Web không có giỏ hàng hay thanh toán.

## Tính năng

| Phần | Có gì |
|---|---|
| Trang chủ | Banner theo theme · lọc **Có sẵn / Order** · lọc kiểu dáng · tìm theo tên/mã · hướng dẫn mua hàng |
| Trang sản phẩm | Link riêng `/san-pham/<ten>` · nhiều ảnh (vuốt/phím mũi tên) · nhãn có sẵn/order, thời gian chờ, ghi chú cọc · nút FB/IG/TikTok · thanh "Nhắn tin" dính đáy trên điện thoại |
| Theme theo dịp | 5 mẫu: Mặc định, Mùa hè, Black Friday, Giáng sinh, Tết. Có thể tạo thêm. Mỗi theme gồm ảnh banner, tiêu đề, nút, 2 màu, hiệu ứng (tuyết / hoa mai / nắng / pháo giấy), đồng hồ đếm ngược, nhạc nền. **Hẹn lịch** bật/tắt tự động, hoặc **Áp dụng ngay** bằng tay. **Xem trước** trên web thật (chỉ admin thấy). |
| Nhạc nền | **Mặc định tắt.** Khách bấm nút loa ở góc để nghe, web nhớ lựa chọn cho lần sau. |
| Admin | **Thêm nhanh** ngay đầu trang (kéo thả / dán Ctrl+V / chọn ảnh, gõ giá kiểu `850k`, `Ctrl+Enter` để lưu, "Lưu & thêm tiếp") · bật/tắt Hiển thị & Hết hàng ngay trên danh sách · sắp xếp/xoá ảnh · sửa link FB/IG/TikTok |

## Chạy thử trên máy

Cần **Node.js 22.13 trở lên** (khuyên dùng 24).

```bash
npm install
npm run set-password      # tạo mật khẩu admin (ít nhất 10 ký tự)
npm run seed:demo         # (tuỳ chọn) thêm 8 sản phẩm mẫu
npm start                 # http://127.0.0.1:3000  ·  admin: /admin
npm test                  # chạy kiểm thử
```

Sau khi đăng nhập, vào **Cài đặt** để điền link nhắn tin:

- Facebook: `https://m.me/<tên-page>` — mở thẳng khung chat Messenger
- Instagram: `https://ig.me/m/<tên-tài-khoản>` — mở thẳng hộp tin nhắn
- TikTok: `https://www.tiktok.com/@<tên>` — TikTok không có link mở thẳng tin nhắn, khách sẽ vào trang cá nhân rồi bấm "Tin nhắn"

## Đưa lên server (VPS)

1. Copy code lên server, chạy `npm ci --omit=dev`.
2. `cp .env.example .env` rồi sửa `SITE_URL` thành tên miền thật.
3. `npm run set-password`.
4. Chạy bằng pm2 hoặc systemd: `npm start`. App chỉ nghe trên `127.0.0.1`.
5. Đặt **Caddy** hoặc **nginx** phía trước để có HTTPS. Ví dụ Caddyfile:
   ```
   tenshop.vn {
     reverse_proxy 127.0.0.1:3000
     request_body { max_size 60MB }
   }
   ```
   Có reverse proxy thì giữ `TRUST_PROXY=1` để giới hạn đăng nhập sai nhận đúng IP khách.
6. **Sao lưu thư mục `data/`** định kỳ. Toàn bộ dữ liệu nằm ở đó: `shop.db` (sản phẩm, theme, cài đặt) và `uploads/` (ảnh, nhạc).

## Bảo mật đã áp dụng

- **Mật khẩu admin** băm bằng scrypt. Thời gian phản hồi như nhau dù đúng hay sai, nên không đoán được thông tin qua độ trễ. Chống dò mật khẩu bằng 3 lớp:
  - 8 lần sai / 15 phút cho mỗi mạng (IPv6 tính theo dải /56, đổi địa chỉ trong cùng dải không lách được)
  - tổng 100 lần sai / giờ trên toàn hệ thống
  - tối đa 2 lượt kiểm tra mật khẩu chạy cùng lúc, để dồn request đăng nhập không làm chậm cả web

  Khi chạy production, app **không khởi động** nếu thiếu `TRUST_PROXY`, vì đặt sai sẽ làm giới hạn đăng nhập hoạt động sai.
- **Phiên đăng nhập** lưu phía server, cookie `HttpOnly` + `SameSite=Strict` + `Secure` khi chạy production. Trong DB chỉ lưu mã băm của token. Đổi mật khẩu thì mọi phiên cũ bị đăng xuất.
- **CSRF**: mọi thao tác thay đổi dữ liệu đều cần token riêng của phiên, và request phải đến từ chính web (kiểm tra Origin).
- **XSS**: mọi nội dung đều được escape khi hiển thị. CSP chặt: không cho chạy script inline, khối style của theme dùng nonce. Link nhắn tin chỉ chấp nhận https và đúng tên miền của từng mạng (chặn `javascript:` và link lừa đảo).
- **Upload**: định dạng thật của ảnh được kiểm tra theo nội dung file (chặn SVG/TIFF đổi đuôi thành .png). Ảnh được giải mã và **mã hoá lại thành WebP** (xoá EXIF/GPS, vô hiệu file giả dạng ảnh). Nhạc được kiểm tra đúng chữ ký MP3. Tên file lưu là ngẫu nhiên, có giới hạn dung lượng và số lượng. Thư mục upload chỉ phục vụ `.webp` và `.mp3`.
- **SQL** luôn dùng tham số ràng buộc. Trang admin không bao giờ được cache.
- Có header bảo mật (helmet), `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS khi chạy production.

## Cấu trúc

```
server.js              khởi động
src/app.js             express, CSP, static
src/routes/shop.js     trang khách
src/routes/admin.js    trang quản trị
src/auth.js            mật khẩu, phiên, CSRF
src/uploads.js         xử lý ảnh/nhạc
src/validators.js      kiểm tra dữ liệu nhập
src/themes.js          preset theme, tính màu dễ đọc, chọn theme theo lịch
src/repo.js            truy vấn SQLite
views/                 giao diện EJS
public/                CSS/JS
design-system/         hệ thống thiết kế (ui-ux-pro-max)
data/                  DB + ảnh (không commit, nhớ sao lưu)
```

**Ghi chú thiết kế:** bộ skill gợi ý phong cách "Liquid Glass" (hiệu ứng kính của Apple). Mình đổi sang **editorial luxury tối giản**, vì phong cách này để ảnh sản phẩm làm chủ đạo và nhẹ hơn trên điện thoại. Vẫn giữ màu, font Cormorant/Montserrat và nhịp chuyển động của `design-system/handbag-shop/MASTER.md`.
