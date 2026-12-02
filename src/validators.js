// Input validation. Every value coming from a form passes through here before
// touching the database. Output escaping is handled separately by EJS (<%= %>).

import { config } from './config.js';
import { EFFECTS, PRESET_KEYS } from './themes.js';

/** Trim, drop control chars (keep \n in multiline), cap length. */
export function cleanText(v, max = 200, { multiline = false } = {}) {
  let s = typeof v === 'string' ? v : '';
  s = s.normalize('NFC');
  s = multiline
    ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ');
  s = s.trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function slugify(input) {
  return String(input)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'san-pham';
}

/** "1.250.000", "1250000", "1,25tr" → 1250000. Returns null when empty, NaN when invalid. */
export function parsePrice(v) {
  const s = cleanText(v, 30).toLowerCase().replace(/\s/g, '');
  if (!s) return null;
  const m = s.match(/^(\d+(?:[.,]\d+)?)(k|tr|m)$/);
  if (m) {
    const n = Number.parseFloat(m[1].replace(',', '.'));
    const mul = m[2] === 'k' ? 1e3 : 1e6;
    return Math.round(n * mul);
  }
  const digits = s.replace(/[.,]/g, '');
  if (!/^\d{1,12}$/.test(digits)) return Number.NaN;
  return Number.parseInt(digits, 10);
}

export const isHexColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

// Only these hosts may be used for the "Nhắn tin" buttons — blocks javascript:,
// data:, phishing domains, etc. even if the admin account is misused.
const SOCIAL_HOSTS = {
  facebook_url: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'm.me', 'fb.com', 'fb.me'],
  instagram_url: ['instagram.com', 'www.instagram.com', 'ig.me'],
  tiktok_url: ['tiktok.com', 'www.tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com'],
};

/** Returns normalised https URL, '' when empty, or null when invalid. */
export function validateSocialUrl(field, value) {
  const raw = cleanText(value, 300);
  if (!raw) return '';
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (!SOCIAL_HOSTS[field]?.includes(u.hostname.toLowerCase())) return null;
  u.protocol = 'https:';
  return u.toString();
}

/** Banner button link: an on-site path/anchor, or an https URL. */
export function validateCtaLink(value) {
  const raw = cleanText(value, 300);
  if (!raw) return '';
  if (/^#[A-Za-z0-9_-]{1,60}$/.test(raw)) return raw;
  if (/^\/(?!\/)[A-Za-z0-9\-._~/?=&%#]*$/.test(raw)) return raw; // local path, not protocol-relative
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && !u.username && !u.password) return u.toString();
  } catch { /* fallthrough */ }
  return null;
}

/** datetime-local ("2027-01-20T00:00") in shop timezone → ISO UTC. '' → null. */
export function parseLocalDateTime(value) {
  const raw = cleanText(value, 20);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return undefined;
  const t = Date.parse(`${raw}:00${config.tzOffset}`);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** ISO UTC → value for <input type="datetime-local"> in shop timezone. */
export function toLocalInput(iso) {
  if (!iso) return '';
  const [, sign, hh, mm] = config.tzOffset.match(/^([+-])(\d{2}):(\d{2})$/) || [, '+', '07', '00'];
  const offsetMin = (sign === '-' ? -1 : 1) * (Number(hh) * 60 + Number(mm));
  const d = new Date(Date.parse(iso) + offsetMin * 60000);
  return d.toISOString().slice(0, 16);
}

export function validateProduct(body) {
  const errors = {};
  const name = cleanText(body.name, 120);
  if (!name) errors.name = 'Nhập tên sản phẩm.';

  const price = parsePrice(body.price);
  if (price === null) errors.price = 'Nhập giá bán (ví dụ 850000 hoặc 850k).';
  else if (Number.isNaN(price)) errors.price = 'Giá không hợp lệ. Ví dụ: 850000, 850.000 hoặc 850k.';

  let compare = parsePrice(body.compare_price);
  if (Number.isNaN(compare)) {
    errors.compare_price = 'Giá gốc không hợp lệ.';
    compare = null;
  } else if (compare !== null && Number.isFinite(price) && compare <= price) {
    errors.compare_price = 'Giá gốc phải lớn hơn giá bán (để trống nếu không giảm giá).';
  }

  const kind = body.kind === 'order' ? 'order' : body.kind === 'instock' ? 'instock' : null;
  if (!kind) errors.kind = 'Chọn loại: hàng có sẵn hoặc hàng order.';

  const value = {
    name,
    category: cleanText(body.category, 60),
    price: Number.isFinite(price) ? price : 0,
    compare_price: compare,
    kind: kind || 'instock',
    sold_out: body.sold_out === 'on' || body.sold_out === '1' ? 1 : 0,
    lead_time: cleanText(body.lead_time, 60),
    deposit_note: cleanText(body.deposit_note, 160),
    description: cleanText(body.description, 3000, { multiline: true }),
    featured: body.featured === 'on' || body.featured === '1' ? 1 : 0,
    // Quick-add has no checkbox → published by default. Full form sends has_published.
    published: body.has_published !== '1' ? 1 : body.published === 'on' ? 1 : 0,
  };
  if (value.kind === 'order' && !value.lead_time) value.lead_time = '7–14 ngày';
  return { value, errors };
}

export function validateTheme(body) {
  const errors = {};
  const name = cleanText(body.name, 60);
  if (!name) errors.name = 'Đặt tên cho theme (ví dụ: Tết 2027).';
  const preset = PRESET_KEYS.includes(body.preset) ? body.preset : 'custom';
  if (!isHexColor(body.accent)) errors.accent = 'Màu chính phải có dạng #RRGGBB.';
  if (!isHexColor(body.accent2)) errors.accent2 = 'Màu phụ phải có dạng #RRGGBB.';
  const effect = Object.hasOwn(EFFECTS, body.effect) ? body.effect : 'none';
  const cta_link = validateCtaLink(body.cta_link);
  if (cta_link === null) errors.cta_link = 'Link nút phải là đường dẫn trong web (bắt đầu bằng / hoặc #) hoặc link https.';
  const start_at = parseLocalDateTime(body.start_at);
  const end_at = parseLocalDateTime(body.end_at);
  if (start_at === undefined) errors.start_at = 'Ngày bắt đầu không hợp lệ.';
  if (end_at === undefined) errors.end_at = 'Ngày kết thúc không hợp lệ.';
  if (start_at && end_at && Date.parse(end_at) <= Date.parse(start_at)) errors.end_at = 'Ngày kết thúc phải sau ngày bắt đầu.';
  const countdown = body.countdown === 'on' ? 1 : 0;
  if (countdown && !end_at) errors.end_at = 'Bật đếm ngược thì cần có ngày kết thúc.';

  return {
    errors,
    value: {
      name,
      preset,
      title: cleanText(body.title, 80),
      subtitle: cleanText(body.subtitle, 160),
      cta_label: cleanText(body.cta_label, 40),
      cta_link: cta_link || '',
      accent: isHexColor(body.accent) ? body.accent.toUpperCase() : '#8A5A12',
      accent2: isHexColor(body.accent2) ? body.accent2.toUpperCase() : '#1C1917',
      effect,
      countdown,
      start_at: start_at || null,
      end_at: end_at || null,
      enabled: body.enabled === 'on' ? 1 : 0,
    },
  };
}
