import { createApp } from './src/app.js';
import { config } from './src/config.js';
import { adminExists } from './src/auth.js';

// Wrong proxy settings break login rate limiting (everyone shares one IP → admin
// lockout, or spoofable X-Forwarded-For). Make production say it explicitly.
if (config.isProd && !config.trustProxyExplicit) {
  console.error('Thiếu TRUST_PROXY. Đặt TRUST_PROXY=1 nếu chạy sau nginx/Caddy, hoặc TRUST_PROXY=0 nếu không có proxy.');
  process.exit(1);
}
if (!config.isProd && !['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
  console.warn('⚠  Đang mở ra mạng ngoài mà chưa đặt NODE_ENV=production — cookie đăng nhập sẽ không có cờ Secure.');
}

const app = createApp();

app.listen(config.port, config.host, () => {
  console.log(`Shop đang chạy tại http://${config.host}:${config.port}`);
  console.log(`Trang quản trị: http://${config.host}:${config.port}/admin`);
  if (!adminExists()) {
    console.warn('\n⚠  Chưa có mật khẩu admin. Chạy:  npm run set-password\n');
  }
  if (config.isProd && !process.env.SITE_URL) {
    console.warn('⚠  Nên đặt SITE_URL (ví dụ https://tenshop.vn) để link chia sẻ Facebook hiển thị đúng ảnh.');
  }
});
