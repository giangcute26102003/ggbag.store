import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isProd = process.env.NODE_ENV === 'production';

function int(name, fallback) {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) ? v : fallback;
}

const dataDir = path.resolve(ROOT, process.env.DATA_DIR || 'data');

export const config = {
  root: ROOT,
  isProd,
  port: int('PORT', 3000),
  host: process.env.HOST || '127.0.0.1',
  // Public URL used for share links / Open Graph (no trailing slash).
  siteUrl: (process.env.SITE_URL || `http://localhost:${int('PORT', 3000)}`).replace(/\/+$/, ''),
  // Set to the number of reverse proxies in front of the app (e.g. 1 behind nginx)
  // so rate limiting sees the real client IP. 0 = connect directly.
  trustProxy: int('TRUST_PROXY', 0),
  trustProxyExplicit: process.env.TRUST_PROXY !== undefined && process.env.TRUST_PROXY !== '',
  dataDir,
  dbFile: path.join(dataDir, 'shop.db'),
  uploadDir: path.join(dataDir, 'uploads'),
  sessionDays: int('SESSION_DAYS', 7),
  // Vietnam has no DST, so a fixed offset is correct for schedule inputs.
  tzOffset: process.env.TZ_OFFSET || '+07:00',
  limits: {
    imageBytes: 8 * 1024 * 1024,
    imagesPerProduct: 10,
    audioBytes: 10 * 1024 * 1024,
    bannerBytes: 10 * 1024 * 1024,
  },
};
