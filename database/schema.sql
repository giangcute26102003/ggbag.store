PRAGMA user_version = 1;

CREATE TABLE shops (
    shop_id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL,
    source_url TEXT NOT NULL,
    fetched_at TEXT,
    enriched_at TEXT,
    top_sellers_at TEXT,
    top_sellers_method_json TEXT CHECK (json_valid(top_sellers_method_json))
) STRICT;

CREATE TABLE categories (
    category_id INTEGER PRIMARY KEY,
    name TEXT
) STRICT;

CREATE TABLE products (
    item_id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(shop_id),
    name TEXT NOT NULL,
    source_url TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(category_id),
    category_path_json TEXT CHECK (json_valid(category_path_json)),
    brand_id INTEGER,
    brand_name TEXT,
    shop_location TEXT,
    listing_status TEXT,
    is_sold_out INTEGER CHECK (is_sold_out IN (0, 1)),
    price_currency TEXT,
    price_vnd INTEGER CHECK (price_vnd >= 0),
    min_price_vnd INTEGER CHECK (min_price_vnd >= 0),
    max_price_vnd INTEGER CHECK (max_price_vnd >= 0),
    original_price_vnd INTEGER CHECK (original_price_vnd >= 0),
    listing_price_vnd INTEGER CHECK (listing_price_vnd >= 0),
    sale_model_id INTEGER,
    stock_display TEXT,
    condition_code INTEGER,
    detail_level TEXT NOT NULL CHECK (detail_level IN ('listing', 'full')),
    detail_source TEXT,
    detail_error TEXT
) STRICT;

CREATE TABLE product_sales (
    item_id INTEGER PRIMARY KEY REFERENCES products(item_id) ON DELETE CASCADE,
    historical_sold_count INTEGER CHECK (historical_sold_count >= 0),
    historical_sold_minimum INTEGER CHECK (historical_sold_minimum >= 0),
    historical_sold_display TEXT,
    historical_raw_count INTEGER CHECK (historical_raw_count >= 0),
    monthly_sold_count INTEGER CHECK (monthly_sold_count >= 0),
    monthly_sold_minimum INTEGER CHECK (monthly_sold_minimum >= 0),
    monthly_sold_display TEXT,
    monthly_raw_count INTEGER CHECK (monthly_raw_count >= 0),
    source TEXT
) STRICT;

CREATE TABLE product_ratings (
    item_id INTEGER PRIMARY KEY REFERENCES products(item_id) ON DELETE CASCADE,
    average REAL CHECK (average BETWEEN 0 AND 5),
    display TEXT,
    review_count INTEGER CHECK (review_count >= 0),
    stars_1 INTEGER CHECK (stars_1 >= 0),
    stars_2 INTEGER CHECK (stars_2 >= 0),
    stars_3 INTEGER CHECK (stars_3 >= 0),
    stars_4 INTEGER CHECK (stars_4 >= 0),
    stars_5 INTEGER CHECK (stars_5 >= 0),
    source TEXT,
    review_page_offset INTEGER,
    review_page_limit INTEGER,
    review_page_returned INTEGER,
    review_page_has_more INTEGER CHECK (review_page_has_more IN (0, 1)),
    review_next_page_error TEXT
) STRICT;

CREATE TABLE product_reviews (
    item_id INTEGER NOT NULL REFERENCES products(item_id) ON DELETE CASCADE,
    source_shop_id INTEGER NOT NULL,
    source_item_id INTEGER NOT NULL,
    review_id INTEGER NOT NULL,
    is_related INTEGER NOT NULL CHECK (is_related IN (0, 1)),
    stars INTEGER CHECK (stars BETWEEN 1 AND 5),
    comment TEXT,
    created_at TEXT,
    variation_name TEXT,
    region TEXT,
    image_refs_json TEXT NOT NULL CHECK (json_valid(image_refs_json)),
    videos_json TEXT NOT NULL CHECK (json_valid(videos_json)),
    PRIMARY KEY (item_id, source_shop_id, source_item_id, review_id)
) STRICT;

CREATE TABLE product_images (
    item_id INTEGER NOT NULL REFERENCES products(item_id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    source_url TEXT NOT NULL,
    local_path TEXT,
    download_url TEXT,
    download_error TEXT,
    roles_json TEXT NOT NULL CHECK (json_valid(roles_json)),
    is_cover INTEGER NOT NULL CHECK (is_cover IN (0, 1)),
    PRIMARY KEY (item_id, position)
) STRICT;

CREATE TABLE product_descriptions (
    item_id INTEGER PRIMARY KEY REFERENCES products(item_id) ON DELETE CASCADE,
    description_text TEXT,
    source_path TEXT
) STRICT;

CREATE TABLE description_paragraphs (
    item_id INTEGER NOT NULL REFERENCES product_descriptions(item_id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    text TEXT,
    image_url TEXT,
    image_path TEXT,
    empty_paragraph_count INTEGER CHECK (empty_paragraph_count >= 0),
    PRIMARY KEY (item_id, position)
) STRICT;

CREATE TABLE product_attributes (
    item_id INTEGER NOT NULL REFERENCES products(item_id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    attribute_id INTEGER,
    name TEXT NOT NULL,
    value TEXT,
    PRIMARY KEY (item_id, position)
) STRICT;

CREATE TABLE variant_groups (
    item_id INTEGER NOT NULL REFERENCES products(item_id) ON DELETE CASCADE,
    group_index INTEGER NOT NULL CHECK (group_index >= 0),
    name TEXT NOT NULL,
    PRIMARY KEY (item_id, group_index)
) STRICT;

CREATE TABLE variant_options (
    item_id INTEGER NOT NULL,
    group_index INTEGER NOT NULL,
    option_index INTEGER NOT NULL CHECK (option_index >= 0),
    name TEXT NOT NULL,
    image_ref TEXT,
    image_path TEXT,
    PRIMARY KEY (item_id, group_index, option_index),
    FOREIGN KEY (item_id, group_index) REFERENCES variant_groups(item_id, group_index) ON DELETE CASCADE
) STRICT;

CREATE TABLE product_models (
    item_id INTEGER NOT NULL REFERENCES products(item_id) ON DELETE CASCADE,
    model_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    price_vnd INTEGER CHECK (price_vnd >= 0),
    original_price_vnd INTEGER CHECK (original_price_vnd >= 0),
    has_stock INTEGER CHECK (has_stock IN (0, 1)),
    stock INTEGER CHECK (stock >= 0),
    option_indexes_json TEXT CHECK (json_valid(option_indexes_json)),
    PRIMARY KEY (item_id, model_id)
) STRICT;

CREATE TABLE top_sellers (
    rank INTEGER PRIMARY KEY CHECK (rank > 0),
    item_id INTEGER NOT NULL UNIQUE REFERENCES products(item_id) ON DELETE CASCADE,
    ranked_sold_minimum INTEGER NOT NULL CHECK (ranked_sold_minimum >= 0)
) STRICT;

CREATE INDEX products_by_shop_category ON products (shop_id, category_id, item_id);
CREATE INDEX products_by_price ON products (price_vnd, item_id);
CREATE INDEX images_by_cover ON product_images (item_id, (local_path IS NULL), is_cover DESC, position);
CREATE INDEX sales_by_historical_count ON product_sales (historical_sold_minimum DESC, item_id);
CREATE INDEX sales_by_monthly_count ON product_sales (monthly_sold_minimum DESC, item_id);
CREATE INDEX reviews_by_product_date ON product_reviews (item_id, is_related, created_at DESC);

CREATE VIEW product_cards AS
SELECT p.item_id,
       p.shop_id,
       p.name,
       p.source_url,
       p.category_id,
       c.name AS category_name,
       p.brand_name,
       p.price_currency,
       p.price_vnd,
       p.original_price_vnd,
       p.is_sold_out,
       p.detail_level,
       p.detail_source,
       d.item_id IS NOT NULL AS has_description,
       (
           SELECT i.local_path
           FROM product_images AS i
           WHERE i.item_id = p.item_id
           ORDER BY i.local_path IS NULL, i.is_cover DESC, i.position
           LIMIT 1
       ) AS cover_image_path,
       (
           SELECT COALESCE(i.download_url, i.source_url)
           FROM product_images AS i
           WHERE i.item_id = p.item_id
           ORDER BY i.local_path IS NULL, i.is_cover DESC, i.position
           LIMIT 1
       ) AS cover_image_url,
       s.historical_sold_count,
       s.historical_sold_minimum,
       s.historical_sold_display,
       s.monthly_sold_count,
       s.monthly_sold_minimum,
       s.monthly_sold_display,
       r.average AS rating_average,
       r.review_count AS rating_count,
       t.rank AS top_rank
FROM products AS p
LEFT JOIN categories AS c ON c.category_id = p.category_id
LEFT JOIN product_descriptions AS d ON d.item_id = p.item_id
LEFT JOIN product_sales AS s ON s.item_id = p.item_id
LEFT JOIN product_ratings AS r ON r.item_id = p.item_id
LEFT JOIN top_sellers AS t ON t.item_id = p.item_id;
