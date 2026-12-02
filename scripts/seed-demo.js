// Adds a handful of demo products with generated images so the storefront can
// be previewed. Safe to run on an empty shop; refuses if products already exist.
import sharp from 'sharp';
import { db } from '../src/db.js';
import { createProduct } from '../src/repo.js';
import { saveProductImage } from '../src/uploads.js';

if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n > 0 && !process.argv.includes('--force')) {
  console.log('Đã có sản phẩm — bỏ qua. Dùng --force để thêm dữ liệu mẫu.');
  process.exit(0);
}

const palette = [
  ['#C8A27A', '#8B5E34'], ['#1C1917', '#57534E'], ['#E8D5C4', '#B08968'], ['#7F1D1D', '#B91C1C'],
  ['#D6CFC7', '#78716C'], ['#14532D', '#4D7C0F'], ['#F5E6CC', '#D4A373'], ['#1E3A8A', '#3B82F6'],
];

function bagSvg([c1, c2], variant) {
  const w = 1200; const h = 1500;
  const handle = variant % 2
    ? `<path d="M430 520 C430 300 770 300 770 520" fill="none" stroke="${c2}" stroke-width="34" stroke-linecap="round"/>`
    : `<path d="M300 560 L600 250 L900 560" fill="none" stroke="${c2}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F1EC"/><stop offset="1" stop-color="#E4DDD3"/></linearGradient>
      <linearGradient id="bag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
      <radialGradient id="sh" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".22"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <ellipse cx="600" cy="1230" rx="420" ry="60" fill="url(#sh)"/>
    ${handle}
    <rect x="250" y="${variant % 3 === 0 ? 520 : 540}" width="700" height="${variant % 3 === 0 ? 680 : 640}" rx="${variant % 2 ? 70 : 30}" fill="url(#bag)"/>
    <rect x="250" y="540" width="700" height="150" rx="30" fill="#000" fill-opacity=".08"/>
    <rect x="555" y="660" width="90" height="56" rx="10" fill="#E9D8A6" stroke="#B08968" stroke-width="6"/>
  </svg>`);
}

const demo = [
  { name: 'Túi tote da mềm Camel', category: 'Tote', price: 890000, compare_price: 1090000, kind: 'instock', featured: 1, description: 'Da PU cao cấp, mềm và nhẹ.\nKích thước: 32 × 28 × 12 cm.\n\nVừa laptop 13 inch, có ngăn khoá kéo bên trong.' },
  { name: 'Túi đeo chéo mini Noir', category: 'Đeo chéo', price: 650000, kind: 'instock', description: 'Dây xích tháo rời, đeo chéo hoặc cầm tay.\nKích thước: 20 × 14 × 7 cm.' },
  { name: 'Túi kẹp nách Latte', category: 'Kẹp nách', price: 720000, kind: 'order', lead_time: '7–10 ngày', deposit_note: 'Cọc 30% khi đặt hàng', description: 'Form baguette thời thượng, khoá nam châm.' },
  { name: 'Túi xách công sở Bordeaux', category: 'Công sở', price: 1250000, kind: 'order', lead_time: '10–14 ngày', deposit_note: 'Cọc 50%', description: 'Đứng form, nhiều ngăn, phù hợp đi làm.' },
  { name: 'Clutch dự tiệc Pearl', category: 'Clutch', price: 540000, kind: 'instock', sold_out: 1, description: 'Clutch đính ngọc trai nhân tạo, kèm dây đeo.' },
  { name: 'Balo mini Forest', category: 'Balo', price: 780000, kind: 'instock', description: 'Balo mini da trơn, quai điều chỉnh.' },
  { name: 'Túi bucket Cream', category: 'Bucket', price: 690000, compare_price: 820000, kind: 'order', lead_time: '7–12 ngày', description: 'Túi dây rút, đi chơi cuối tuần.' },
  { name: 'Túi hộp Navy', category: 'Đeo chéo', price: 950000, kind: 'instock', description: 'Túi hộp cứng cáp, khoá kim loại mạ vàng.' },
];

for (const [i, d] of demo.entries()) {
  const images = [];
  for (const v of [i, i + 1]) {
    const png = await sharp(bagSvg(palette[(i + (v - i) * 3) % palette.length], v)).png().toBuffer();
    images.push(await saveProductImage(png));
  }
  createProduct({
    category: '', compare_price: null, sold_out: 0, lead_time: '', deposit_note: '', featured: 0, published: 1, ...d,
  }, images);
  console.log('+', d.name);
}
console.log('Xong. Đã thêm', demo.length, 'sản phẩm mẫu.');
