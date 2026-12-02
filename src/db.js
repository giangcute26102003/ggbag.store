import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { PRESETS } from './themes.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });

export const db = new DatabaseSync(process.env.DB_FILE || config.dbFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 3000;

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    csrf       TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    code           TEXT NOT NULL UNIQUE,
    slug           TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    category       TEXT NOT NULL DEFAULT '',
    price          INTEGER NOT NULL DEFAULT 0,
    compare_price  INTEGER,
    kind           TEXT NOT NULL CHECK (kind IN ('instock', 'order')),
    sold_out       INTEGER NOT NULL DEFAULT 0,
    lead_time      TEXT NOT NULL DEFAULT '',
    deposit_note   TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    featured       INTEGER NOT NULL DEFAULT 0,
    published      INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS product_images (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    file       TEXT NOT NULL,
    width      INTEGER NOT NULL,
    height     INTEGER NOT NULL,
    sort       INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_images_product ON product_images(product_id, sort);

  CREATE TABLE IF NOT EXISTS themes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    preset       TEXT NOT NULL,
    title        TEXT NOT NULL DEFAULT '',
    subtitle     TEXT NOT NULL DEFAULT '',
    cta_label    TEXT NOT NULL DEFAULT '',
    cta_link     TEXT NOT NULL DEFAULT '',
    banner       TEXT,
    accent       TEXT NOT NULL,
    accent2      TEXT NOT NULL,
    effect       TEXT NOT NULL DEFAULT 'none',
    countdown    INTEGER NOT NULL DEFAULT 0,
    music        TEXT,
    start_at     TEXT,
    end_at       TEXT,
    enabled      INTEGER NOT NULL DEFAULT 0,
    is_default   INTEGER NOT NULL DEFAULT 0,
    updated_at   TEXT NOT NULL
  );
`);

const now = () => new Date().toISOString();

// ---- First-run seed: settings + one theme per preset -----------------------
const DEFAULT_SETTINGS = {
  shop_name: 'G&G.store',
  tagline: 'Túi xách tuyển chọn — có sẵn & order',
  about: 'Mỗi chiếc túi đều được chụp thật, kiểm tra kỹ trước khi giao. Nhắn tin để được tư vấn mẫu, màu và thời gian nhận hàng.',
  facebook_url: '',
  instagram_url: '',
  tiktok_url: '',
  contact_note: 'Phản hồi trong 15 phút (8h–22h)',
  forced_theme_id: '',
};

const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

const themeCount = db.prepare('SELECT COUNT(*) AS n FROM themes').get().n;
if (themeCount === 0) {
  const ins = db.prepare(`INSERT INTO themes
    (name, preset, title, subtitle, cta_label, cta_link, accent, accent2, effect, countdown, enabled, is_default, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const p of Object.values(PRESETS)) {
    ins.run(p.name, p.key, p.title, p.subtitle, p.cta_label, '#san-pham', p.accent, p.accent2,
      p.effect, p.countdown ? 1 : 0, 0, p.key === 'default' ? 1 : 0, now());
  }
}

// ---- Settings helpers -------------------------------------------------------
export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function setSettings(obj) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(() => {
    for (const [k, v] of Object.entries(obj)) up.run(k, String(v ?? ''));
  });
}

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export { now };
