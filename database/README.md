# Cơ sở dữ liệu danh mục Shopee

`catalog.sqlite` chứa danh mục nhập từ `auudrebag.vn/`. Web có thể dùng view `product_cards` cho trang danh sách và truy vấn các bảng liên quan bằng `item_id` cho trang chi tiết.

## Đọc dữ liệu cho web

```js
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('database/catalog.sqlite', { readOnly: true });
const top20 = db.prepare(`
  SELECT item_id, name, price_vnd, cover_image_path,
         historical_sold_display, rating_average, top_rank
  FROM product_cards
  WHERE top_rank IS NOT NULL
  ORDER BY top_rank
`).all();
```

Truy vấn trang chi tiết với mã sản phẩm được bind vào `?`.

```sql
SELECT * FROM products WHERE item_id = ?;
SELECT * FROM product_images WHERE item_id = ? ORDER BY position;
SELECT * FROM product_descriptions WHERE item_id = ?;
SELECT * FROM description_paragraphs WHERE item_id = ? ORDER BY position;
SELECT * FROM product_attributes WHERE item_id = ? ORDER BY position;
SELECT * FROM variant_groups WHERE item_id = ? ORDER BY group_index;
SELECT * FROM variant_options WHERE item_id = ? ORDER BY group_index, option_index;
SELECT * FROM product_models WHERE item_id = ?;
SELECT * FROM product_reviews WHERE item_id = ? ORDER BY is_related, created_at DESC;
```

`cover_image_path`, `local_path` và `image_path` là đường dẫn tương đối từ `auudrebag.vn/`. Web có thể ánh xạ các đường dẫn ảnh này sang tuyến tệp tĩnh của mình. `cover_image_url` là địa chỉ ảnh từ nguồn khi cần dùng trực tiếp.

`detail_level` cho biết dữ liệu lấy từ danh sách (`listing`) hay trang chi tiết (`full`). Với mức bán làm tròn như `3k+`, dùng `historical_sold_display` để hiển thị và `historical_sold_minimum` để sắp xếp. Cột `historical_sold_count` là số chính xác khi dữ liệu có công bố. `product_ratings.review_count` là số lượt đánh giá Shopee báo, còn `product_reviews` chứa những nhận xét đã tải được. `is_related` đánh dấu nhận xét thuộc một mã nguồn khác.

## Dựng lại sau khi có dữ liệu crawl mới

Chạy từ thư mục gốc dự án với Node.js 24.

```powershell
node database/import-crawl.mjs
node --test database/import-crawl.test.mjs
```

Bộ nhập dựng tệp SQLite tạm, kiểm tra rồi mới thay thế tệp danh mục đã sinh. Có thể truyền đường dẫn nguồn và tệp SQLite đích để dựng một bản riêng.

```powershell
node database/import-crawl.mjs auudrebag.vn database/catalog-preview.sqlite
```
