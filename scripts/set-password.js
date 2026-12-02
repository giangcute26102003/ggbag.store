// Set or reset the admin password from the server's terminal.
// Usage: npm run set-password            (prompts, input hidden)
//        ADMIN_PASSWORD=... npm run set-password   (non-interactive, e.g. deploy scripts)

import readline from 'node:readline';
import { setAdminPassword, MIN_PASSWORD } from '../src/auth.js';

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

let pw = process.env.ADMIN_PASSWORD;
if (!pw) {
  if (!process.stdin.isTTY) {
    console.error('Không có terminal tương tác. Đặt biến ADMIN_PASSWORD rồi chạy lại.');
    process.exit(1);
  }
  pw = await askHidden(`Mật khẩu admin mới (ít nhất ${MIN_PASSWORD} ký tự): `);
  const again = await askHidden('Nhập lại mật khẩu: ');
  if (pw !== again) {
    console.error('Hai lần nhập không khớp.');
    process.exit(1);
  }
}
if (pw.length < MIN_PASSWORD || pw.length > 256) {
  console.error(`Mật khẩu cần từ ${MIN_PASSWORD} đến 256 ký tự.`);
  process.exit(1);
}
await setAdminPassword(pw);
console.log('Đã lưu mật khẩu admin. Mọi phiên đăng nhập cũ đã bị đăng xuất.');
