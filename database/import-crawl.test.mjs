import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../auudrebag.vn/', import.meta.url));
const importer = fileURLToPath(new URL('./import-crawl.mjs', import.meta.url));
const catalog = JSON.parse(readFileSync(join(source, 'danh-muc.json'), 'utf8'));
const top = JSON.parse(readFileSync(join(source, 'top-20.json'), 'utf8'));

function run(input, output) {
  return spawnSync(process.execPath, [importer, input, output], { encoding: 'utf8' });
}

test('imports the crawl, preserves listing and detail data, and rebuilds without duplication', t => {
  const folder = mkdtempSync(join(tmpdir(), 'shopee-catalog-test-'));
  const output = join(folder, 'test.sqlite');
  t.after(() => {
    rmSync(output, { force: true });
    rmdirSync(folder);
  });

  const result = run(source, output);
  assert.equal(result.status, 0, result.stderr);
  const db = new DatabaseSync(output, { readOnly: true });
  try {
    const count = table => db.prepare('SELECT COUNT(*) AS value FROM ' + table).get().value;
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(count('products'), catalog.products.length);
    assert.equal(count('product_images'), catalog.summary.imagesSaved + catalog.summary.imagesMissing);
    assert.equal(count('product_descriptions'), catalog.summary.productsWithDescription);
    assert.equal(count('product_ratings'), catalog.summary.productsWithRatingSummary);
    assert.equal(count('product_reviews'), catalog.summary.reviewsSaved + catalog.summary.relatedReviewsSaved);
    assert.equal(count('top_sellers'), top.products.length);

    const byRank = db.prepare('SELECT item_id FROM product_cards WHERE top_rank IS NOT NULL ORDER BY top_rank').all();
    assert.deepEqual(byRank.map(row => row.item_id), top.products.map(row => row.itemId));

    const ranked = top.products.find(row => row.soldExact == null && row.soldLowerBound > 0);
    assert.ok(ranked);
    const card = db.prepare('SELECT * FROM product_cards WHERE item_id = ?').get(ranked.itemId);
    assert.equal(card.historical_sold_count, null);
    assert.equal(card.historical_sold_minimum, ranked.soldLowerBound);
    assert.equal(card.historical_sold_display, ranked.soldDisplay);
    assert.ok(card.price_vnd > 0);
    assert.ok(existsSync(join(source, card.cover_image_path)));

    const complete = top.products.find(row => row.detailLevel === 'full' && row.files.description);
    assert.ok(complete);
    const full = db.prepare('SELECT * FROM product_cards WHERE item_id = ?').get(complete.itemId);
    assert.equal(full.detail_level, 'full');
    assert.equal(full.has_description, 1);
    const paragraphs = db.prepare('SELECT * FROM description_paragraphs WHERE item_id = ? ORDER BY position').all(complete.itemId);
    assert.ok(paragraphs.some(row => row.image_path && existsSync(join(source, row.image_path))));
    assert.ok(db.prepare('SELECT 1 FROM product_attributes WHERE item_id = ?').get(complete.itemId));
    assert.ok(db.prepare('SELECT 1 FROM product_models WHERE item_id = ?').get(complete.itemId));

    const related = db.prepare('SELECT item_id, source_item_id, source_shop_id FROM product_reviews WHERE is_related = 1').all();
    assert.equal(related.length, catalog.summary.relatedReviewsSaved);
    assert.ok(related.every(row => row.item_id !== row.source_item_id && row.source_shop_id !== catalog.summary.shopId));
  } finally {
    db.close();
  }

  const rebuild = run(source, output);
  assert.equal(rebuild.status, 0, rebuild.stderr);
  const rebuilt = new DatabaseSync(output, { readOnly: true });
  try {
    assert.equal(rebuilt.prepare('SELECT COUNT(*) AS value FROM products').get().value, catalog.products.length);
  } finally {
    rebuilt.close();
  }

  const before = readFileSync(output);
  assert.notEqual(run(join(folder, 'missing-crawl'), output).status, 0);
  assert.deepEqual(readFileSync(output), before);
});

test('refuses to replace a database from another application', t => {
  const folder = mkdtempSync(join(tmpdir(), 'shopee-catalog-test-'));
  const output = join(folder, 'unrelated.sqlite');
  t.after(() => {
    rmSync(output, { force: true });
    rmdirSync(folder);
  });

  const db = new DatabaseSync(output);
  db.exec('CREATE TABLE user_data (value TEXT)');
  db.close();
  const before = readFileSync(output);
  const result = run(source, output);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not a Shopee catalog database/);
  assert.deepEqual(readFileSync(output), before);
});
