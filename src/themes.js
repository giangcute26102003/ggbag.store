// Theme presets + colour helpers + active-theme resolution.

export const EFFECTS = {
  none: 'Không hiệu ứng',
  snow: 'Tuyết rơi (Noel)',
  petals: 'Hoa mai rơi (Tết)',
  sparkle: 'Nắng lấp lánh (Hè)',
  confetti: 'Pháo giấy (Sale)',
};

export const PRESETS = {
  default: {
    key: 'default', name: 'Mặc định',
    title: 'Túi xách cho mọi khoảnh khắc',
    subtitle: 'Hàng có sẵn giao ngay · Order mẫu mới theo yêu cầu',
    cta_label: 'Xem bộ sưu tập',
    accent: '#8A5A12', accent2: '#1C1917', effect: 'none', countdown: false,
  },
  summer: {
    key: 'summer', name: 'Mùa hè',
    title: 'Summer Edit',
    subtitle: 'Gam màu tươi sáng, chất liệu nhẹ cho những chuyến đi',
    cta_label: 'Khám phá mùa hè',
    accent: '#0E7490', accent2: '#F59E0B', effect: 'sparkle', countdown: false,
  },
  blackfriday: {
    key: 'blackfriday', name: 'Black Friday',
    title: 'Black Friday',
    subtitle: 'Ưu đãi lớn nhất năm — số lượng có hạn',
    cta_label: 'Săn deal ngay',
    accent: '#DC2626', accent2: '#FACC15', effect: 'confetti', countdown: true,
  },
  noel: {
    key: 'noel', name: 'Giáng sinh',
    title: 'Merry Christmas',
    subtitle: 'Món quà ý nghĩa cho người thương mùa lễ hội',
    cta_label: 'Chọn quà Noel',
    accent: '#B91C1C', accent2: '#166534', effect: 'snow', countdown: false,
  },
  tet: {
    key: 'tet', name: 'Tết Nguyên Đán',
    title: 'Đón Xuân Như Ý',
    subtitle: 'Diện túi mới, rước lộc đầu năm',
    cta_label: 'Sắm Tết',
    accent: '#B42318', accent2: '#D4A017', effect: 'petals', countdown: false,
  },
};

export const PRESET_KEYS = [...Object.keys(PRESETS), 'custom'];

// ---- colour maths (WCAG relative luminance) --------------------------------
function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
function darken(hex, amount) {
  return rgbToHex(hexToRgb(hex).map((v) => v * (1 - amount)));
}

const PAGE_BG = '#FAFAF9';
const INK = '#1C1917';

/** Darken a colour until it reaches `target` contrast against `bg`. */
function ensureContrast(hex, bg, target) {
  let c = hex;
  for (let i = 0; i < 20 && contrast(c, bg) < target; i++) c = darken(c, 0.08);
  return c;
}

/**
 * Derive every CSS token from the two admin-chosen colours, guaranteeing
 * readable text whatever the admin picks.
 */
export function themeTokens(theme) {
  const accent = theme.accent;
  const accent2 = theme.accent2;
  // Button fill: keep the chosen colour but darken if white text would fail AA.
  const onAccentWhite = contrast(accent, '#FFFFFF');
  const onAccentInk = contrast(accent, INK);
  const btn = onAccentWhite >= 4.5 || onAccentWhite >= onAccentInk ? ensureContrast(accent, '#FFFFFF', 4.5) : accent;
  const onBtn = contrast(btn, '#FFFFFF') >= 4.5 ? '#FFFFFF' : INK;
  return {
    '--accent': btn,
    '--on-accent': onBtn,
    '--accent-ink': ensureContrast(accent, PAGE_BG, 4.5), // accent used as text on page bg
    '--accent-soft': accent + '1A', // 10% alpha tint for chips/badges
    '--accent-2': accent2,
    '--hero-from': darken(accent, 0.55),
    '--hero-to': darken(accent2, 0.35),
  };
}

export function tokensToCss(tokens) {
  return Object.entries(tokens).map(([k, v]) => `${k}:${v}`).join(';');
}

// ---- which theme is live right now? ----------------------------------------
export function resolveActiveTheme(themes, forcedId, at = Date.now()) {
  if (forcedId) {
    const forced = themes.find((t) => String(t.id) === String(forcedId));
    if (forced) return { theme: forced, reason: 'forced' };
  }
  const scheduled = themes
    .filter((t) => !t.is_default && t.enabled)
    .filter((t) => (!t.start_at || Date.parse(t.start_at) <= at) && (!t.end_at || Date.parse(t.end_at) > at))
    .sort((a, b) => (Date.parse(b.start_at || 0) || 0) - (Date.parse(a.start_at || 0) || 0));
  if (scheduled.length) return { theme: scheduled[0], reason: 'scheduled' };
  const def = themes.find((t) => t.is_default) || themes[0] || null;
  return { theme: def, reason: 'default' };
}
