import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  adminExists, checkLogin, createSession, destroySession, requireAdmin, verifyCsrf,
  setAdminPassword, MIN_PASSWORD,
} from '../auth.js';
import { getSettings, setSettings } from '../db.js';
import * as repo from '../repo.js';
import {
  productUpload, themeUpload, handleUpload, saveProductImage, saveBanner, saveMusic, removeStored, UploadError,
} from '../uploads.js';
import {
  validateProduct, validateTheme, validateSocialUrl, cleanText, toLocalInput,
} from '../validators.js';
import { PRESETS, EFFECTS, resolveActiveTheme, themeTokens, tokensToCss } from '../themes.js';
import { config } from '../config.js';

export const adminRouter = Router();

// Only fixed messages can be shown via ?ok= / ?err= — nothing user-supplied is reflected.
const MESSAGES = {
  created: 'Đã thêm sản phẩm.',
  saved: 'Đã lưu thay đổi.',
  deleted: 'Đã xoá.',
  theme_saved: 'Đã lưu theme.',
  theme_applied: 'Đã áp dụng theme ngay.',
  schedule: 'Đã chuyển về chế độ theo lịch.',
  settings: 'Đã lưu cài đặt.',
  password: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.',
  loggedout: 'Bạn đã đăng xuất.',
};

adminRouter.use((req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.locals.flash = typeof req.query.ok === 'string' && Object.hasOwn(MESSAGES, req.query.ok) ? MESSAGES[req.query.ok] : '';
  res.locals.path = req.baseUrl + req.path;
  res.locals.shopName = getSettings().shop_name;
  next();
});

// ---- login ------------------------------------------------------------------
const tooMany = (res) => res.status(429).render('admin/login', {
  error: 'Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.', needsSetup: !adminExists(),
});

// Layer 1 — per client network. IPv6 is grouped by /56 so rotating addresses
// inside one allocation doesn't reset the counter.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  ipv6Subnet: 56,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) => tooMany(res),
});

// Layer 2 — global ceiling on failed attempts from everywhere (distributed guessing).
// Existing admin sessions keep working even if this trips.
const globalLoginLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 100,
  keyGenerator: () => 'global',
  skipSuccessfulRequests: true,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (_req, res) => tooMany(res),
});

// Layer 3 — scrypt is deliberately expensive; never run more than 2 at once so
// a login flood can't starve the thread pool that serves the rest of the site.
let scryptInFlight = 0;
const MAX_SCRYPT = 2;

adminRouter.get('/login', (req, res) => {
  if (req.admin) return res.redirect(303, '/admin');
  res.set('Cache-Control', 'no-store');
  res.render('admin/login', { error: '', needsSetup: !adminExists() });
});

adminRouter.post('/login', loginLimiter, globalLoginLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (scryptInFlight >= MAX_SCRYPT) return tooMany(res);
  scryptInFlight++;
  let ok;
  try {
    ok = await checkLogin(req.body?.password);
  } finally {
    scryptInFlight--;
  }
  if (!ok) {
    return res.status(401).render('admin/login', { error: 'Mật khẩu không đúng.', needsSetup: !adminExists() });
  }
  createSession(res);
  res.redirect(303, '/admin');
});

adminRouter.post('/logout', requireAdmin, verifyCsrf, (req, res) => {
  destroySession(req, res);
  res.redirect(303, '/admin/login?ok=loggedout');
});

// Everything below requires a session.
adminRouter.use(requireAdmin);

const ids = (v) => (Array.isArray(v) ? v : v ? [v] : [])
  .map((x) => Number.parseInt(x, 10)).filter((n) => Number.isInteger(n) && n > 0);

const idParam = (req) => {
  const n = Number.parseInt(req.params.id, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function processImages(files) {
  const saved = [];
  try {
    for (const f of files || []) saved.push(await saveProductImage(f.buffer));
    return saved;
  } catch (err) {
    await Promise.all(saved.map((s) => removeStored(s.file)));
    throw err;
  }
}

// ---- dashboard / product list ----------------------------------------------
adminRouter.get('/', (req, res) => {
  const q = cleanText(req.query.q, 60);
  const kind = req.query.kind === 'instock' || req.query.kind === 'order' ? req.query.kind : '';
  res.render('admin/products', {
    products: repo.listProducts({ publishedOnly: false, q, kind }),
    stats: repo.productStats(),
    categories: repo.allCategoryNames(),
    filters: { q, kind },
    errors: {},
    values: {},
  });
});

// ---- create (quick add + full form share this endpoint) --------------------
adminRouter.get('/products/new', (_req, res) => {
  res.render('admin/product-form', {
    product: null, values: { kind: 'instock', published: 1 }, errors: {}, categories: repo.allCategoryNames(),
  });
});

adminRouter.post('/products', handleUpload(productUpload), verifyCsrf, async (req, res) => {
  const { value, errors } = validateProduct(req.body);
  if (req.uploadError) errors.images = req.uploadError;
  const quick = req.body.mode === 'quick';
  const rerender = (status) => {
    if (quick) {
      return res.status(status).render('admin/products', {
        products: repo.listProducts({ publishedOnly: false }), stats: repo.productStats(),
        categories: repo.allCategoryNames(), filters: { q: '', kind: '' }, errors, values: req.body,
      });
    }
    return res.status(status).render('admin/product-form', {
      product: null, values: req.body, errors, categories: repo.allCategoryNames(),
    });
  };
  if (Object.keys(errors).length) return rerender(400);

  let images;
  try {
    images = await processImages(req.files?.images);
  } catch (err) {
    if (!(err instanceof UploadError)) throw err;
    errors.images = err.message;
    return rerender(400);
  }
  let id;
  try {
    id = repo.createProduct(value, images);
  } catch (err) {
    await Promise.all(images.map((s) => removeStored(s.file)));
    throw err;
  }
  if (req.body.after === 'new') return res.redirect(303, quick ? '/admin?ok=created#quick-add' : '/admin/products/new?ok=created');
  res.redirect(303, quick ? '/admin?ok=created' : `/admin/products/${id}?ok=created`);
});

// ---- edit -------------------------------------------------------------------
adminRouter.get('/products/:id', (req, res, next) => {
  const id = idParam(req);
  const product = id && repo.getProduct(id);
  if (!product) return next();
  res.render('admin/product-form', {
    product, values: product, errors: {}, categories: repo.allCategoryNames(),
  });
});

adminRouter.post('/products/:id', handleUpload(productUpload), verifyCsrf, async (req, res, next) => {
  const id = idParam(req);
  const product = id && repo.getProduct(id);
  if (!product) return next();
  const { value, errors } = validateProduct(req.body);
  if (req.uploadError) errors.images = req.uploadError;

  // Only count removals of images this product really owns (deduped) toward the cap.
  const ownedIds = new Set(product.images.map((img) => img.id));
  const removeIds = [...new Set(ids(req.body.remove_image))].filter((x) => ownedIds.has(x));
  const orderIds = ids(req.body.image_order);
  const incoming = req.files?.images || [];
  const remaining = product.images.length - removeIds.length;
  if (remaining + incoming.length > config.limits.imagesPerProduct) {
    errors.images = `Mỗi sản phẩm tối đa ${config.limits.imagesPerProduct} ảnh.`;
  }
  const rerender = () => res.status(400).render('admin/product-form', {
    product, values: { ...req.body, id }, errors, categories: repo.allCategoryNames(),
  });
  if (Object.keys(errors).length) return rerender();

  let images;
  try {
    images = await processImages(incoming);
  } catch (err) {
    if (!(err instanceof UploadError)) throw err;
    errors.images = err.message;
    return rerender();
  }
  repo.updateProduct(id, value);
  repo.addImages(id, images);
  const removedFiles = repo.updateImages(id, orderIds, removeIds);
  await Promise.all(removedFiles.map(removeStored));
  res.redirect(303, `/admin/products/${id}?ok=saved`);
});

// Inline toggles from the list (published / sold_out / featured).
adminRouter.post('/products/:id/toggle', verifyCsrf, (req, res, next) => {
  const id = idParam(req);
  if (!id || !repo.getProduct(id)) return next();
  repo.setProductFlag(id, String(req.body.field), req.body.value === '1');
  if (req.get('x-requested-with') === 'fetch') return res.json({ ok: true });
  res.redirect(303, '/admin?ok=saved');
});

adminRouter.post('/products/:id/delete', verifyCsrf, async (req, res, next) => {
  const id = idParam(req);
  if (!id || !repo.getProduct(id)) return next();
  const files = repo.deleteProduct(id);
  await Promise.all(files.map(removeStored));
  res.redirect(303, '/admin?ok=deleted');
});

// ---- themes -----------------------------------------------------------------
function themeView(theme, values, errors) {
  return {
    theme,
    values: {
      ...values,
      start_at: values.start_at_local ?? toLocalInput(values.start_at),
      end_at: values.end_at_local ?? toLocalInput(values.end_at),
    },
    errors,
    presets: PRESETS,
    effects: EFFECTS,
  };
}

adminRouter.get('/themes', (_req, res) => {
  const themes = repo.listThemes();
  const settings = getSettings();
  const { theme: active, reason } = resolveActiveTheme(themes, settings.forced_theme_id);
  res.render('admin/themes', {
    themes, active, reason, forcedId: settings.forced_theme_id, effects: EFFECTS,
    previewCss: Object.fromEntries(themes.map((t) => [t.id, tokensToCss(themeTokens(t))])),
  });
});

adminRouter.get('/themes/new', (req, res) => {
  const known = typeof req.query.preset === 'string' && Object.hasOwn(PRESETS, req.query.preset);
  const p = known ? PRESETS[req.query.preset] : PRESETS.default;
  res.render('admin/theme-form', themeView(null, {
    ...p, preset: known ? p.key : 'custom', name: `${p.name} ${new Date().getFullYear()}`,
    cta_link: '#san-pham', enabled: 1,
  }, {}));
});

adminRouter.get('/themes/:id', (req, res, next) => {
  const id = idParam(req);
  const theme = id && repo.getTheme(id);
  if (!theme) return next();
  res.render('admin/theme-form', themeView(theme, theme, {}));
});

async function saveThemeMedia(id, req, existing) {
  const banner = req.files?.banner?.[0];
  const music = req.files?.music?.[0];
  if (banner) {
    const saved = await saveBanner(banner.buffer);
    repo.setThemeMedia(id, 'banner', saved.file);
    if (existing?.banner) await removeStored(existing.banner);
  } else if (req.body.remove_banner === 'on' && existing?.banner) {
    repo.setThemeMedia(id, 'banner', null);
    await removeStored(existing.banner);
  }
  if (music) {
    const saved = await saveMusic(music.buffer);
    repo.setThemeMedia(id, 'music', saved);
    if (existing?.music) await removeStored(existing.music);
  } else if (req.body.remove_music === 'on' && existing?.music) {
    repo.setThemeMedia(id, 'music', null);
    await removeStored(existing.music);
  }
}

async function handleThemeSave(req, res, existing) {
  const { value, errors } = validateTheme(req.body);
  if (req.uploadError) errors.media = req.uploadError;
  const fail = () => res.status(400).render('admin/theme-form', themeView(existing, {
    ...req.body, start_at_local: req.body.start_at, end_at_local: req.body.end_at,
    enabled: req.body.enabled === 'on' ? 1 : 0, countdown: req.body.countdown === 'on' ? 1 : 0,
    banner: existing?.banner, music: existing?.music, is_default: existing?.is_default,
  }, errors));
  if (Object.keys(errors).length) return fail();

  let id = existing?.id;
  if (existing) repo.updateTheme(id, { ...value, enabled: existing.is_default ? 0 : value.enabled });
  else id = repo.createTheme(value);
  try {
    await saveThemeMedia(id, req, existing);
  } catch (err) {
    if (!(err instanceof UploadError)) throw err;
    errors.media = `${err.message} Các thông tin khác đã được lưu.`;
    const fresh = repo.getTheme(id);
    return res.status(400).render('admin/theme-form', themeView(fresh, fresh, errors));
  }
  res.redirect(303, `/admin/themes/${id}?ok=theme_saved`);
}

adminRouter.post('/themes', handleUpload(themeUpload), verifyCsrf, (req, res) => handleThemeSave(req, res, null));

adminRouter.post('/themes/:id', handleUpload(themeUpload), verifyCsrf, (req, res, next) => {
  const id = idParam(req);
  const theme = id && repo.getTheme(id);
  if (!theme) return next();
  return handleThemeSave(req, res, theme);
});

adminRouter.post('/themes/:id/apply', verifyCsrf, (req, res, next) => {
  const id = idParam(req);
  if (!id || !repo.getTheme(id)) return next();
  setSettings({ forced_theme_id: String(id) });
  res.redirect(303, '/admin/themes?ok=theme_applied');
});

adminRouter.post('/themes-schedule', verifyCsrf, (_req, res) => {
  setSettings({ forced_theme_id: '' });
  res.redirect(303, '/admin/themes?ok=schedule');
});

adminRouter.post('/themes/:id/delete', verifyCsrf, async (req, res, next) => {
  const id = idParam(req);
  if (!id) return next();
  const t = repo.deleteTheme(id);
  if (!t) return res.redirect(303, '/admin/themes');
  if (getSettings().forced_theme_id === String(id)) setSettings({ forced_theme_id: '' });
  await Promise.all([removeStored(t.banner), removeStored(t.music)]);
  res.redirect(303, '/admin/themes?ok=deleted');
});

// ---- settings ---------------------------------------------------------------
adminRouter.get('/settings', (_req, res) => {
  res.render('admin/settings', { values: getSettings(), errors: {} });
});

adminRouter.post('/settings', verifyCsrf, (req, res) => {
  const errors = {};
  const values = {
    shop_name: cleanText(req.body.shop_name, 60),
    tagline: cleanText(req.body.tagline, 120),
    about: cleanText(req.body.about, 600, { multiline: true }),
    contact_note: cleanText(req.body.contact_note, 100),
  };
  if (!values.shop_name) errors.shop_name = 'Nhập tên shop.';
  const hints = {
    facebook_url: 'Link Facebook phải thuộc facebook.com hoặc m.me (ví dụ https://m.me/tenpage).',
    instagram_url: 'Link Instagram phải thuộc instagram.com hoặc ig.me (ví dụ https://ig.me/m/tenshop).',
    tiktok_url: 'Link TikTok phải thuộc tiktok.com (ví dụ https://www.tiktok.com/@tenshop).',
  };
  for (const key of Object.keys(hints)) {
    const v = validateSocialUrl(key, req.body[key]);
    if (v === null) { errors[key] = hints[key]; values[key] = cleanText(req.body[key], 300); } else values[key] = v;
  }
  if (Object.keys(errors).length) return res.status(400).render('admin/settings', { values, errors });
  setSettings(values);
  res.redirect(303, '/admin/settings?ok=settings');
});

adminRouter.get('/password', (_req, res) => res.render('admin/password', { errors: {} }));

adminRouter.post('/password', verifyCsrf, async (req, res) => {
  const errors = {};
  const { current, next: pw, confirm } = req.body;
  if (!(await checkLogin(current))) errors.current = 'Mật khẩu hiện tại không đúng.';
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD || pw.length > 256) {
    errors.next = `Mật khẩu mới cần ít nhất ${MIN_PASSWORD} ký tự.`;
  } else if (pw !== confirm) errors.confirm = 'Hai lần nhập mật khẩu mới chưa khớp.';
  if (Object.keys(errors).length) return res.status(400).render('admin/password', { errors });
  await setAdminPassword(pw);
  destroySession(req, res);
  res.redirect(303, '/admin/login?ok=password');
});

