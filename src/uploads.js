// Upload handling. Files are buffered in memory with hard size limits, then:
//  - images are fully decoded and RE-ENCODED to WebP by sharp (drops EXIF/GPS,
//    neutralises polyglot files, normalises orientation and size)
//  - audio is checked by magic bytes and must be MP3
// Stored names are random; the original filename is never used on disk.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import { config } from './config.js';

sharp.cache(false);

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
const AUDIO_MIME = new Set(['audio/mpeg', 'audio/mp3', 'audio/x-mpeg', 'audio/mpeg3']);
const NAME_RE = /^[a-f0-9]{24}$/;
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif']); // heif = AVIF container in sharp

export class UploadError extends Error {}

function makeMulter({ fields, fileSize }) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize, files: 12, fields: 40, fieldSize: 64 * 1024, parts: 60 },
    fileFilter(_req, file, cb) {
      const allowed = file.fieldname === 'music' ? AUDIO_MIME : IMAGE_MIME;
      if (!allowed.has(file.mimetype)) {
        return cb(new UploadError(file.fieldname === 'music'
          ? 'Nhạc nền chỉ nhận file MP3.'
          : 'Ảnh chỉ nhận JPG, PNG, WebP, AVIF hoặc GIF.'));
      }
      cb(null, true);
    },
  }).fields(fields);
}

export const productUpload = makeMulter({
  fields: [{ name: 'images', maxCount: config.limits.imagesPerProduct }],
  fileSize: config.limits.imageBytes,
});

export const themeUpload = makeMulter({
  fields: [{ name: 'banner', maxCount: 1 }, { name: 'music', maxCount: 1 }],
  fileSize: Math.max(config.limits.bannerBytes, config.limits.audioBytes),
});

/** Wrap a multer middleware so its errors become friendly 400 messages. */
export function handleUpload(mw) {
  return (req, res, next) => mw(req, res, (err) => {
    if (!err) return next();
    if (err instanceof UploadError) req.uploadError = err.message;
    else if (err instanceof multer.MulterError) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE'
        ? 'File quá lớn (ảnh tối đa 8MB, nhạc tối đa 10MB).'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
          ? `Tối đa ${config.limits.imagesPerProduct} ảnh mỗi lần.`
          : 'Tải file thất bại, vui lòng thử lại.';
    } else return next(err);
    req.body ??= {};
    next();
  });
}

const newName = () => crypto.randomBytes(12).toString('hex');

async function writeWebp(buffer, base, sizes) {
  const meta = await sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'error' }).metadata();
  // sharp sniffs the real format from content — only accept raster photo formats
  // (blocks SVG/TIFF/PDF etc. renamed to .png from reaching their decoders).
  if (!ALLOWED_FORMATS.has(meta.format)) throw new UploadError('Ảnh chỉ nhận JPG, PNG, WebP, AVIF hoặc GIF.');
  if (!meta.width || !meta.height) throw new UploadError('Không đọc được ảnh.');
  let out = null;
  for (const { suffix, width, quality } of sizes) {
    const { data, info } = await sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'error', animated: false })
      .rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
      .webp({ quality })
      .toBuffer({ resolveWithObject: true });
    await fs.writeFile(path.join(config.uploadDir, `${base}${suffix}.webp`), data, { flag: 'wx' });
    if (!suffix) out = { file: base, width: info.width, height: info.height };
  }
  return out;
}

export async function saveProductImage(buffer) {
  try {
    return await writeWebp(buffer, newName(), [
      { suffix: '', width: 1600, quality: 82 },
      { suffix: '-sm', width: 640, quality: 78 },
    ]);
  } catch (err) {
    if (err instanceof UploadError) throw err;
    throw new UploadError('Ảnh bị lỗi hoặc không đúng định dạng.');
  }
}

export async function saveBanner(buffer) {
  try {
    return await writeWebp(buffer, newName(), [
      { suffix: '', width: 2400, quality: 80 },
      { suffix: '-sm', width: 960, quality: 76 },
    ]);
  } catch (err) {
    if (err instanceof UploadError) throw err;
    throw new UploadError('Ảnh banner bị lỗi hoặc không đúng định dạng.');
  }
}

function looksLikeMp3(buf) {
  if (buf.length < 4) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true; // "ID3"
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0; // MPEG frame sync
}

export async function saveMusic(buffer) {
  if (buffer.length > config.limits.audioBytes) throw new UploadError('Nhạc tối đa 10MB.');
  if (!looksLikeMp3(buffer)) throw new UploadError('File nhạc không phải MP3 hợp lệ.');
  const base = newName();
  await fs.writeFile(path.join(config.uploadDir, `${base}.mp3`), buffer, { flag: 'wx' });
  return base;
}

/** Remove stored files for a base name. Name is validated: no path traversal. */
export async function removeStored(base) {
  if (!base || !NAME_RE.test(base)) return;
  await Promise.all(['.webp', '-sm.webp', '.mp3'].map((ext) =>
    fs.rm(path.join(config.uploadDir, base + ext), { force: true })));
}
