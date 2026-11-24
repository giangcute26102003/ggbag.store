import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const applicationId = 0x53485045;
const defaultSource = fileURLToPath(new URL('../auudrebag.vn/', import.meta.url));
const defaultOutput = fileURLToPath(new URL('./catalog.sqlite', import.meta.url));
const schema = new URL('./schema.sql', import.meta.url);

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function pathInside(base, name) {
  if (typeof name !== 'string' || !name || isAbsolute(name)) throw new Error('Expected a relative crawl path: ' + name);
  const target = resolve(base, name);
  const direction = relative(base, target);
  if (!direction || direction === '..' || direction.startsWith('..' + sep) || isAbsolute(direction)) {
    throw new Error('Crawl path leaves its directory: ' + name);
  }
  return target;
}

function localAsset(source, folder, file) {
  if (!file) return null;
  const target = pathInside(folder, file);
  if (!statSync(target).isFile()) throw new Error('Crawl asset is not a file: ' + target);
  return relative(source, target).split(sep).join('/');
}

function integer(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function minimumCount(exact, display) {
  const value = integer(exact);
  if (value != null) return value;
  const rounded = typeof display === 'string' && display.match(/^\s*(\d+(?:[.,]\d+)?)\s*k\+/i);
  return rounded ? integer(Math.round(Number(rounded[1].replace(',', '.')) * 1000)) : null;
}

function flag(value) {
  return typeof value === 'boolean' ? Number(value) : null;
}

function json(value) {
  return value == null ? null : JSON.stringify(value);
}

function insertInto(db, table, columnList) {
  const columns = columnList.trim().split(/\s+/);
  const placeholders = columns.map(() => '?').join(', ');
  const statement = db.prepare('INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES (' + placeholders + ')');
  return record => statement.run(...columns.map(column => record[column] ?? null));
}

function prepareInserts(db) {
  return {
    product: insertInto(db, 'products',
      'item_id shop_id name source_url category_id category_path_json brand_id brand_name shop_location '
      + 'listing_status is_sold_out price_currency price_vnd min_price_vnd max_price_vnd original_price_vnd '
      + 'listing_price_vnd sale_model_id stock_display condition_code detail_level detail_source detail_error'),
    sale: insertInto(db, 'product_sales',
      'item_id historical_sold_count historical_sold_minimum historical_sold_display historical_raw_count '
      + 'monthly_sold_count monthly_sold_minimum monthly_sold_display monthly_raw_count source'),
    rating: insertInto(db, 'product_ratings',
      'item_id average display review_count stars_1 stars_2 stars_3 stars_4 stars_5 source '
      + 'review_page_offset review_page_limit review_page_returned review_page_has_more review_next_page_error'),
    review: insertInto(db, 'product_reviews',
      'item_id source_shop_id source_item_id review_id is_related stars comment created_at variation_name region image_refs_json videos_json'),
    image: insertInto(db, 'product_images', 'item_id position source_url local_path download_url download_error roles_json is_cover'),
    description: insertInto(db, 'product_descriptions', 'item_id description_text source_path'),
    paragraph: insertInto(db, 'description_paragraphs', 'item_id position text image_url image_path empty_paragraph_count'),
    attribute: insertInto(db, 'product_attributes', 'item_id position attribute_id name value'),
    group: insertInto(db, 'variant_groups', 'item_id group_index name'),
    option: insertInto(db, 'variant_options', 'item_id group_index option_index name image_ref image_path'),
    model: insertInto(db, 'product_models',
      'item_id model_id name price_vnd original_price_vnd has_stock stock option_indexes_json'),
  };
}

function readProduct(source, entry, shopId) {
  const folder = pathInside(source, entry.folder);
  const product = readJson(join(folder, 'san-pham.json'));
  const detailFile = product.detailFile ?? entry.detailFile;
  const ratingFile = product.rating?.file ?? entry.rating?.file;
  const detail = detailFile ? readJson(pathInside(folder, detailFile)) : null;
  const ratings = ratingFile ? readJson(pathInside(folder, ratingFile)) : null;
  for (const record of [product, detail, ratings].filter(Boolean)) {
    if (record.itemId !== entry.itemId || record.shopId !== shopId) {
      throw new Error('Product document has a different item or shop: ' + entry.itemId);
    }
  }
  return { folder, product, detail, ratings };
}

function getSales(itemId, sales) {
  return {
    item_id: itemId,
    historical_sold_count: integer(sales.historical),
    historical_sold_minimum: minimumCount(sales.historical, sales.historicalDisplay),
    historical_sold_display: sales.historicalDisplay,
    historical_raw_count: integer(sales.historicalRaw),
    monthly_sold_count: integer(sales.monthly),
    monthly_sold_minimum: minimumCount(sales.monthly, sales.monthlyDisplay),
    monthly_sold_display: sales.monthlyDisplay,
    monthly_raw_count: integer(sales.monthlyRaw),
    source: sales.source,
  };
}

function importRatings(insert, itemId, ratings, fallback) {
  const summary = ratings?.summary ?? fallback;
  const page = ratings?.reviewPage;
  if (summary) {
    insert.rating({
      item_id: itemId,
      average: summary.average,
      display: summary.display,
      review_count: integer(summary.count),
      stars_1: integer(summary.byStar?.[1]),
      stars_2: integer(summary.byStar?.[2]),
      stars_3: integer(summary.byStar?.[3]),
      stars_4: integer(summary.byStar?.[4]),
      stars_5: integer(summary.byStar?.[5]),
      source: summary.source,
      review_page_offset: integer(page?.offset),
      review_page_limit: integer(page?.limit),
      review_page_returned: integer(page?.returned),
      review_page_has_more: flag(page?.serverHasMore),
      review_next_page_error: page?.nextPageError,
    });
  }

  for (const [related, entries] of [[0, ratings?.reviews], [1, ratings?.relatedReviews]]) {
    for (const review of entries ?? []) {
      insert.review({
        item_id: itemId,
        source_shop_id: review.shopId,
        source_item_id: review.itemId,
        review_id: review.reviewId,
        is_related: related,
        stars: review.stars,
        comment: review.comment,
        created_at: review.createdAt,
        variation_name: review.variation,
        region: review.region,
        image_refs_json: json(review.imageIds ?? []),
        videos_json: json(review.videos ?? []),
      });
    }
  }
}

function importMedia(insert, source, folder, product, full) {
  const itemId = product.itemId;
  const imagePaths = new Map();
  for (const [index, image] of (product.images ?? []).entries()) {
    const localPath = localAsset(source, folder, image.file);
    const roles = image.roles ?? [];
    insert.image({
      item_id: itemId,
      position: index + 1,
      source_url: image.url,
      local_path: localPath,
      download_url: image.downloadUrl,
      download_error: image.error,
      roles_json: json(roles),
      is_cover: Number(roles.includes('bia')),
    });
    imagePaths.set(image.url, localPath);
    imagePaths.set(image.url.split('/').at(-1), localPath);
  }

  const file = product.descriptionFile ?? full?.descriptionFile;
  const paragraphs = product.descriptionParagraphs ?? full?.descriptionParagraphs ?? [];
  const text = product.descriptionText ?? full?.description;
  if (file || text || paragraphs.length) {
    const sourcePath = localAsset(source, folder, file);
    insert.description({
      item_id: itemId,
      description_text: text ?? (file && !paragraphs.length ? readFileSync(pathInside(folder, file), 'utf8') : null),
      source_path: sourcePath,
    });
    for (const [index, paragraph] of paragraphs.entries()) {
      insert.paragraph({
        item_id: itemId,
        position: index + 1,
        text: paragraph.text,
        image_url: paragraph.imageUrl,
        image_path: localAsset(source, folder, paragraph.imageFile),
        empty_paragraph_count: integer(paragraph.emptyParagraphCount),
      });
    }
  }
  return imagePaths;
}

function importSpecifications(insert, itemId, listing, full, imagePaths) {
  for (const [index, attribute] of (full?.attributes ?? []).entries()) {
    insert.attribute({
      item_id: itemId,
      position: index + 1,
      attribute_id: integer(attribute.id),
      name: attribute.name,
      value: typeof attribute.value === 'string' ? attribute.value : json(attribute.value),
    });
  }

  const groups = full?.variations?.length ? full.variations : listing?.variations ?? [];
  for (const [groupIndex, group] of groups.entries()) {
    insert.group({ item_id: itemId, group_index: groupIndex, name: group.name });
    for (const [optionIndex, name] of (group.options ?? []).entries()) {
      const image = group.images?.[optionIndex] || null;
      insert.option({
        item_id: itemId,
        group_index: groupIndex,
        option_index: optionIndex,
        name,
        image_ref: image,
        image_path: imagePaths.get(image),
      });
    }
  }
  for (const model of full?.models ?? []) {
    insert.model({
      item_id: itemId,
      model_id: model.modelId,
      name: model.name,
      price_vnd: integer(model.price),
      original_price_vnd: integer(model.priceBeforeDiscount),
      has_stock: flag(model.hasStock),
      stock: integer(model.stock),
      option_indexes_json: json(model.options),
    });
  }
}

function importProduct(insert, categoryUpsert, source, entry, shopId) {
  if (integer(entry.itemId) == null) throw new Error('Invalid item identifier: ' + entry.itemId);
  const { folder, product, detail, ratings } = readProduct(source, entry, shopId);
  const listing = detail?.listing;
  const full = detail?.product;
  const categoryId = integer(full?.categoryId ?? listing?.categoryId);
  if (categoryId != null) {
    const name = full?.categories?.find(category => category.catid === categoryId)?.display_name;
    categoryUpsert.run(categoryId, name ?? null);
  }
  insert.product({
    item_id: product.itemId,
    shop_id: shopId,
    name: product.name,
    source_url: product.url,
    category_id: categoryId,
    category_path_json: json(full?.categories ?? listing?.category?.catid),
    brand_id: integer(full?.brandId ?? listing?.brand?.brand_id),
    brand_name: full?.brand ?? listing?.brand?.display_name,
    shop_location: full?.shopLocation ?? listing?.shopLocation,
    listing_status: listing?.status,
    is_sold_out: flag(listing?.isSoldOut),
    price_currency: full?.currency ?? listing?.price?.currency,
    price_vnd: integer(full?.price?.current ?? listing?.price?.current),
    min_price_vnd: integer(full?.price?.min),
    max_price_vnd: integer(full?.price?.max),
    original_price_vnd: integer(full?.price?.beforeDiscount ?? listing?.price?.original),
    listing_price_vnd: integer(listing?.price?.current),
    sale_model_id: integer(listing?.saleModelId),
    stock_display: full?.stockDisplay,
    condition_code: integer(full?.condition),
    detail_level: detail?.level ?? product.detailLevel ?? (product.detailAvailable ? 'full' : 'listing'),
    detail_source: detail?.source,
    detail_error: product.detailError,
  });
  if (product.sales) insert.sale(getSales(product.itemId, product.sales));
  importRatings(insert, product.itemId, ratings, product.rating);
  const imagePaths = importMedia(insert, source, folder, product, full);
  importSpecifications(insert, product.itemId, listing, full, imagePaths);
}

function writeCatalog(db, source, catalog, top) {
  const meta = catalog.summary;
  if (integer(meta?.shopId) == null || !Array.isArray(catalog.products)) throw new Error('Invalid crawl catalog.');
  if (top && (top.shopId !== meta.shopId || !Array.isArray(top.products))) throw new Error('Top sellers belong to a different catalog.');
  const url = new URL(meta.shopUrl);
  db.exec('PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;');
  db.exec(readFileSync(schema, 'utf8'));
  db.exec('PRAGMA application_id = ' + applicationId);

  const shop = insertInto(db, 'shops', 'shop_id slug source_url fetched_at enriched_at top_sellers_at top_sellers_method_json');
  shop({
    shop_id: meta.shopId,
    slug: decodeURIComponent(url.pathname.replace(/\/+$/, '').split('/').at(-1)),
    source_url: url.href,
    fetched_at: meta.fetchedAt,
    enriched_at: meta.enrichedAt,
    top_sellers_at: top?.asOf,
    top_sellers_method_json: json(top?.ranking),
  });
  const insert = prepareInserts(db);
  const categoryUpsert = db.prepare('INSERT INTO categories (category_id, name) VALUES (?, ?) '
    + 'ON CONFLICT (category_id) DO UPDATE SET name = COALESCE(categories.name, excluded.name)');
  for (const entry of catalog.products) importProduct(insert, categoryUpsert, source, entry, meta.shopId);

  const rank = db.prepare('INSERT INTO top_sellers (rank, item_id, ranked_sold_minimum) VALUES (?, ?, ?)');
  for (const entry of top?.products ?? []) rank.run(entry.rank, entry.itemId, entry.soldLowerBound);

  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Catalog has invalid foreign keys.');
  db.exec('COMMIT;');
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('SQLite integrity check failed.');
  return db.prepare('SELECT (SELECT COUNT(*) FROM products) AS products, '
    + '(SELECT COUNT(*) FROM product_images) AS images, (SELECT COUNT(*) FROM top_sellers) AS ranked_products').get();
}

function assertReplaceable(output) {
  if (!existsSync(output)) return;
  const db = new DatabaseSync(output, { readOnly: true });
  try {
    if (db.prepare('PRAGMA application_id').get().application_id !== applicationId) {
      throw new Error('Refusing to replace a file that is not a Shopee catalog database: ' + output);
    }
  } finally {
    db.close();
  }
}

function build(source, output) {
  const catalog = readJson(join(source, 'danh-muc.json'));
  const rankingFile = join(source, 'top-20.json');
  const top = existsSync(rankingFile) ? readJson(rankingFile) : null;
  assertReplaceable(output);
  mkdirSync(dirname(output), { recursive: true });
  const staging = mkdtempSync(join(dirname(output), '.crawl-import-'));
  const draft = join(staging, 'catalog.sqlite');
  try {
    const db = new DatabaseSync(draft);
    let stats;
    try {
      stats = writeCatalog(db, source, catalog, top);
    } finally {
      db.close();
    }
    renameSync(draft, output);
    return stats;
  } finally {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(draft + suffix, { force: true });
    rmdirSync(staging);
  }
}

try {
  const [source = defaultSource, output = defaultOutput, extra] = process.argv.slice(2);
  if (extra) throw new Error('Usage: node database/import-crawl.mjs [crawl-directory] [output.sqlite]');
  const target = resolve(output);
  console.log(JSON.stringify({ database: target, ...build(resolve(source), target) }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
