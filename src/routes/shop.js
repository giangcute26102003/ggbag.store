import { Router } from 'express';
import { getSettings, db } from '../db.js';
import { listProducts, listCategories, getProductBySlug, relatedProducts } from '../repo.js';
import { resolveActiveTheme, themeTokens, tokensToCss } from '../themes.js';
import { cleanText } from '../validators.js';
import { config } from '../config.js';

export const shopRouter = Router();

const KIND_PARAM = { 'co-san': 'instock', order: 'order' };

const CHANNELS = [
  { key: 'facebook_url', label: 'Facebook', icon: 'facebook' },
  { key: 'instagram_url', label: 'Instagram', icon: 'instagram' },
  { key: 'tiktok_url', label: 'TikTok', icon: 'tiktok' },
];

// Shared storefront context: settings, live theme, contact channels.
shopRouter.use((req, res, next) => {
  const settings = getSettings();
  const themes = db.prepare('SELECT * FROM themes').all();
  let { theme } = resolveActiveTheme(themes, settings.forced_theme_id);
  // Logged-in admin can preview any theme on the real site via ?preview_theme=<id>.
  const previewId = Number.parseInt(String(req.query.preview_theme ?? ''), 10);
  if (req.admin && Number.isInteger(previewId)) {
    const t = themes.find((x) => x.id === previewId);
    if (t) {
      theme = t;
      res.locals.previewing = t.name;
    }
  }
  res.locals.settings = settings;
  res.locals.theme = theme;
  res.locals.themeCss = tokensToCss(themeTokens(theme));
  res.locals.channels = CHANNELS
    .map((c) => ({ ...c, url: settings[c.key] }))
    .filter((c) => c.url);
  // "Nhắn tin để đặt mua" only offers channels that open a chat directly (not TikTok).
  res.locals.buyChannels = res.locals.channels.filter((c) => c.key !== 'tiktok_url');
  res.locals.path = req.path;
  // HTML carries a per-response CSP nonce and admin previews → browser cache only, never shared caches.
  res.set('Cache-Control', req.admin ? 'private, no-store' : 'private, max-age=60');
  next();
});

shopRouter.get('/', (req, res) => {
  const kindParam = typeof req.query.loai === 'string' ? req.query.loai : '';
  const kind = Object.hasOwn(KIND_PARAM, kindParam) ? KIND_PARAM[kindParam] : '';
  const category = cleanText(req.query.dm, 60);
  const q = cleanText(req.query.q, 60);
  const products = listProducts({ kind, category, q });
  res.render('shop/home', {
    title: res.locals.settings.shop_name,
    products,
    categories: listCategories(),
    filters: { kindParam: kind ? kindParam : '', category, q },
    filtered: !!(kind || category || q),
  });
});

shopRouter.get('/san-pham/:slug', (req, res, next) => {
  const slug = String(req.params.slug);
  if (!/^[a-z0-9-]{1,90}$/.test(slug)) return next();
  const product = getProductBySlug(slug);
  if (!product || !product.published) return next();
  res.render('shop/product', {
    title: `${product.name} — ${res.locals.settings.shop_name}`,
    product,
    related: relatedProducts(product),
    canonical: `${config.siteUrl}/san-pham/${product.slug}`,
  });
});

shopRouter.get('/robots.txt', (_req, res) => {
  res.type('text').send(`User-agent: *\nDisallow: /admin\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
});

shopRouter.get('/sitemap.xml', (_req, res) => {
  const urls = [`${config.siteUrl}/`, ...listProducts().map((p) => `${config.siteUrl}/san-pham/${p.slug}`)];
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
      urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`,
  );
});
