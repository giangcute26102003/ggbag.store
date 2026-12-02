// Data access. All SQL uses bound parameters — never string concatenation.

import { db, now, tx } from './db.js';
import { slugify } from './validators.js';

function attachImages(products) {
  if (!products.length) return products;
  const ids = products.map((p) => p.id);
  const rows = db.prepare(
    `SELECT id, product_id, file, width, height FROM product_images
     WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort, id`,
  ).all(...ids);
  const byProduct = new Map(ids.map((id) => [id, []]));
  for (const r of rows) byProduct.get(r.product_id).push(r);
  for (const p of products) p.images = byProduct.get(p.id);
  return products;
}

export function listProducts({ kind, category, publishedOnly = true, q } = {}) {
  const where = [];
  const args = [];
  if (publishedOnly) where.push('published = 1');
  if (kind === 'instock' || kind === 'order') { where.push('kind = ?'); args.push(kind); }
  if (category) { where.push('category = ?'); args.push(category); }
  if (q) { where.push('(name LIKE ? ESCAPE \'\\\' OR code LIKE ? ESCAPE \'\\\')'); const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`; args.push(like, like); }
  const sql = `SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY sold_out ASC, featured DESC, id DESC`;
  return attachImages(db.prepare(sql).all(...args));
}

export function listCategories() {
  return db.prepare(`SELECT category, COUNT(*) AS n FROM products
                     WHERE published = 1 AND category <> '' GROUP BY category ORDER BY n DESC, category`).all();
}

export function allCategoryNames() {
  return db.prepare(`SELECT DISTINCT category FROM products WHERE category <> '' ORDER BY category`).all().map((r) => r.category);
}

export function getProductBySlug(slug) {
  const p = db.prepare('SELECT * FROM products WHERE slug = ?').get(slug);
  return p ? attachImages([p])[0] : null;
}

export function getProduct(id) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  return p ? attachImages([p])[0] : null;
}

export function relatedProducts(product, limit = 4) {
  const rows = db.prepare(`SELECT * FROM products WHERE published = 1 AND id <> ?
     ORDER BY (category = ?) DESC, sold_out ASC, id DESC LIMIT ?`).all(product.id, product.category, limit);
  return attachImages(rows);
}

function uniqueSlug(name, excludeId = 0) {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; db.prepare('SELECT 1 FROM products WHERE slug = ? AND id <> ?').get(slug, excludeId); i++) {
    slug = `${base}-${i}`;
  }
  return slug;
}

function nextCode() {
  const row = db.prepare(`SELECT MAX(CAST(SUBSTR(code, 3) AS INTEGER)) AS n FROM products WHERE code GLOB 'TX[0-9]*'`).get();
  return `TX${String((row.n || 0) + 1).padStart(3, '0')}`;
}

export function createProduct(v, images) {
  return tx(() => {
    const ts = now();
    const info = db.prepare(`INSERT INTO products
      (code, slug, name, category, price, compare_price, kind, sold_out, lead_time, deposit_note, description, featured, published, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(nextCode(), uniqueSlug(v.name), v.name, v.category, v.price, v.compare_price, v.kind, v.sold_out,
        v.lead_time, v.deposit_note, v.description, v.featured, v.published, ts, ts);
    const id = Number(info.lastInsertRowid);
    addImages(id, images);
    return id;
  });
}

export function updateProduct(id, v) {
  const current = db.prepare('SELECT name, slug FROM products WHERE id = ?').get(id);
  if (!current) return false;
  // Keep the public link stable unless the name actually changes.
  const slug = current.name === v.name ? current.slug : uniqueSlug(v.name, id);
  db.prepare(`UPDATE products SET slug = ?, name = ?, category = ?, price = ?, compare_price = ?, kind = ?, sold_out = ?,
      lead_time = ?, deposit_note = ?, description = ?, featured = ?, published = ?, updated_at = ? WHERE id = ?`)
    .run(slug, v.name, v.category, v.price, v.compare_price, v.kind, v.sold_out, v.lead_time, v.deposit_note,
      v.description, v.featured, v.published, now(), id);
  return true;
}

export function addImages(productId, images) {
  const max = db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM product_images WHERE product_id = ?').get(productId).m;
  const ins = db.prepare('INSERT INTO product_images (product_id, file, width, height, sort) VALUES (?, ?, ?, ?, ?)');
  images.forEach((img, i) => ins.run(productId, img.file, img.width, img.height, max + 1 + i));
}

export function countImages(productId) {
  return db.prepare('SELECT COUNT(*) AS n FROM product_images WHERE product_id = ?').get(productId).n;
}

/** Apply admin's image order + deletions. Returns files to delete from disk. */
export function updateImages(productId, orderIds, removeIds) {
  const owned = new Set(db.prepare('SELECT id FROM product_images WHERE product_id = ?').all(productId).map((r) => r.id));
  const removed = [];
  tx(() => {
    for (const id of removeIds) {
      if (!owned.has(id)) continue;
      const r = db.prepare('SELECT file FROM product_images WHERE id = ?').get(id);
      db.prepare('DELETE FROM product_images WHERE id = ?').run(id);
      removed.push(r.file);
    }
    orderIds.filter((id) => owned.has(id)).forEach((id, i) =>
      db.prepare('UPDATE product_images SET sort = ? WHERE id = ?').run(i, id));
  });
  return removed;
}

export function setProductFlag(id, field, value) {
  const allowed = { published: 'published', sold_out: 'sold_out', featured: 'featured' };
  const col = allowed[field];
  if (!col) return;
  db.prepare(`UPDATE products SET ${col} = ?, updated_at = ? WHERE id = ?`).run(value ? 1 : 0, now(), id);
}

export function deleteProduct(id) {
  const files = db.prepare('SELECT file FROM product_images WHERE product_id = ?').all(id).map((r) => r.file);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  return files;
}

export function productStats() {
  return db.prepare(`SELECT COUNT(*) AS total,
      SUM(kind = 'instock') AS instock, SUM(kind = 'order') AS ord,
      SUM(published = 0) AS hidden, SUM(sold_out = 1) AS soldout FROM products`).get();
}

// ---- themes -----------------------------------------------------------------
export const listThemes = () => db.prepare('SELECT * FROM themes ORDER BY is_default DESC, id').all();
export const getTheme = (id) => db.prepare('SELECT * FROM themes WHERE id = ?').get(id);

export function createTheme(v) {
  const info = db.prepare(`INSERT INTO themes
    (name, preset, title, subtitle, cta_label, cta_link, accent, accent2, effect, countdown, start_at, end_at, enabled, is_default, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(v.name, v.preset, v.title, v.subtitle, v.cta_label, v.cta_link, v.accent, v.accent2, v.effect, v.countdown,
      v.start_at, v.end_at, v.enabled, now());
  return Number(info.lastInsertRowid);
}

export function updateTheme(id, v) {
  db.prepare(`UPDATE themes SET name = ?, preset = ?, title = ?, subtitle = ?, cta_label = ?, cta_link = ?, accent = ?,
      accent2 = ?, effect = ?, countdown = ?, start_at = ?, end_at = ?, enabled = ?, updated_at = ? WHERE id = ?`)
    .run(v.name, v.preset, v.title, v.subtitle, v.cta_label, v.cta_link, v.accent, v.accent2, v.effect, v.countdown,
      v.start_at, v.end_at, v.enabled, now(), id);
}

export function setThemeMedia(id, field, value) {
  const col = { banner: 'banner', music: 'music' }[field];
  if (!col) return;
  db.prepare(`UPDATE themes SET ${col} = ?, updated_at = ? WHERE id = ?`).run(value, now(), id);
}

export function deleteTheme(id) {
  const t = getTheme(id);
  if (!t || t.is_default) return null;
  db.prepare('DELETE FROM themes WHERE id = ?').run(id);
  return t;
}
