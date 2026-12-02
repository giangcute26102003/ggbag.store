import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { loadSession } from './auth.js';
import { shopRouter } from './routes/shop.js';
import { adminRouter } from './routes/admin.js';
import { formatPrice, formatDate } from './format.js';
import { icon } from './icons.js';
import { EFFECTS } from './themes.js';

export function createApp() {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.root, 'views'));
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.locals.assetV = Date.now().toString(36);
  app.locals.formatPrice = formatPrice;
  app.locals.formatDate = formatDate;
  app.locals.siteUrl = config.siteUrl;
  app.locals.icon = icon;
  app.locals.EFFECTS = EFFECTS;

  // Per-request nonce: the only inline <style> allowed is the theme token block.
  app.use((_req, res, next) => {
    res.locals.nonce = crypto.randomBytes(16).toString('base64');
    next();
  });

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com', (_req, res) => `'nonce-${res.locals.nonce}'`],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
  }));
  app.use((_req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });

  app.use('/static', express.static(path.join(config.root, 'public'), {
    index: false, dotfiles: 'deny', maxAge: config.isProd ? '7d' : 0,
  }));
  // Browsers and iOS look for these at the site root even without a <link>.
  for (const [route, file] of [['/favicon.ico', 'favicon.ico'], ['/apple-touch-icon.png', 'apple-touch-icon.png']]) {
    app.get(route, (_req, res) => res.sendFile(path.join(config.root, 'public', 'icons', file), { maxAge: config.isProd ? '7d' : 0 }));
  }
  // Uploaded media: random immutable names, served with the correct type only.
  app.use('/uploads',
    (req, res, next) => (/^\/[a-f0-9]{24}(-sm)?\.(webp|mp3)$/.test(req.path) ? next() : res.status(404).end()),
    express.static(config.uploadDir, {
      index: false, dotfiles: 'deny', immutable: true, maxAge: '365d', fallthrough: false,
      setHeaders(res) {
        res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    }));

  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));
  app.use(loadSession);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));
  app.use('/admin', adminRouter);
  app.use('/', shopRouter);

  app.use((req, res) => {
    res.status(404).render('shop/404', { title: 'Không tìm thấy trang' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    console.error(err);
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(status).type('text').send(status === 413
      ? 'Dữ liệu gửi lên quá lớn.'
      : 'Đã có lỗi xảy ra. Vui lòng thử lại sau.');
  });

  return app;
}
