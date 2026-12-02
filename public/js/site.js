// Storefront enhancements. Everything works without JS; this adds motion, the
// gallery, countdown, background music and in-site navigation that keeps the
// music playing while the visitor browses.
(() => {
  'use strict';
  document.documentElement.classList.add('js');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let cleanups = []; // declared before ready(): deferred scripts run it synchronously
  const ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn());

  ready(() => {
    // Mounted once for the whole visit.
    initHeader();
    initMusic();
    initRouter();
    initCrossDocumentTransitions();
    // Re-run for every page swapped into [data-page].
    mountPage(document.querySelector('[data-page]') || document.body);
  });

  // ===========================================================================
  // Page-level features — each returns an optional cleanup, run before a swap.
  // ===========================================================================
  function mountPage(root) {
    cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    cleanups = [initReveal, initEffects, initCountdown, initGallery, initStickyBuy]
      .map((init) => init(root))
      .filter((fn) => typeof fn === 'function');
  }

  function initHeader() {
    const header = document.querySelector('[data-header]');
    if (!header) return;
    let ticking = false;
    const update = () => { header.classList.toggle('is-scrolled', window.scrollY > 8); ticking = false; };
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }

  // Fade-up on scroll with a short stagger per row.
  function initReveal(root) {
    const items = root.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window) || reduceMotion.matches) {
      items.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      let i = 0;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.style.setProperty('--stagger', `${Math.min(i++, 6) * 50}ms`);
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }

  // Seasonal particles — decorative, confined to the hero, paused off-screen.
  function initEffects(root) {
    const hero = root.querySelector('.hero');
    const layer = hero?.querySelector('[data-fx]');
    const effect = hero?.dataset.effect;
    if (!layer || !effect || effect === 'none' || reduceMotion.matches) return;
    const small = window.innerWidth < 700;
    const count = { snow: small ? 26 : 48, petals: small ? 14 : 24, sparkle: small ? 16 : 28, confetti: small ? 22 : 40 }[effect] || 0;
    const css = getComputedStyle(document.documentElement);
    const confettiColors = [css.getPropertyValue('--accent').trim() || '#DC2626', css.getPropertyValue('--accent-2').trim() || '#FACC15', '#FFFFFF'];
    const rand = (a, b) => a + Math.random() * (b - a);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = `fx fx-${effect === 'petals' ? 'petal' : effect}`;
      const s = el.style;
      s.setProperty('--x', `${rand(0, 100)}%`);
      s.setProperty('--delay', `${-rand(0, 14)}s`);
      s.setProperty('--drift', `${rand(-60, 60)}px`);
      s.setProperty('--rot', `${rand(-360, 360)}deg`);
      if (effect === 'snow') { s.setProperty('--s', `${rand(3, 7)}px`); s.setProperty('--d', `${rand(9, 16)}s`); s.setProperty('--o', rand(0.5, 0.95).toFixed(2)); }
      if (effect === 'petals') { s.setProperty('--s', `${rand(9, 15)}px`); s.setProperty('--d', `${rand(10, 18)}s`); }
      if (effect === 'sparkle') { s.setProperty('--s', `${rand(6, 16)}px`); s.setProperty('--d', `${rand(2.5, 5)}s`); s.setProperty('--y', `${rand(5, 95)}%`); }
      if (effect === 'confetti') { s.setProperty('--s', `${rand(8, 13)}px`); s.setProperty('--d', `${rand(7, 13)}s`); s.setProperty('--c', confettiColors[i % confettiColors.length]); }
      frag.appendChild(el);
    }
    layer.appendChild(frag);
    const io = 'IntersectionObserver' in window
      ? new IntersectionObserver(([e]) => layer.style.setProperty('display', e.isIntersecting ? '' : 'none'))
      : null;
    io?.observe(hero);
    const onMotion = (e) => { if (e.matches) layer.replaceChildren(); };
    reduceMotion.addEventListener?.('change', onMotion);
    return () => { io?.disconnect(); reduceMotion.removeEventListener?.('change', onMotion); };
  }

  function initCountdown(root) {
    const box = root.querySelector('[data-countdown]');
    if (!box) return;
    const end = Date.parse(box.dataset.countdown);
    if (!Number.isFinite(end)) return;
    const parts = ['d', 'h', 'm', 's'].map((k) => box.querySelector(`[data-cd="${k}"]`));
    const pad = (n) => String(n).padStart(2, '0');
    const tick = () => {
      let t = Math.max(0, Math.floor((end - Date.now()) / 1000));
      const d = Math.floor(t / 86400); t -= d * 86400;
      const h = Math.floor(t / 3600); t -= h * 3600;
      const m = Math.floor(t / 60);
      [d, h, m, t - m * 60].forEach((v, i) => { parts[i].textContent = pad(v); });
      if (end - Date.now() <= 0) { clearInterval(timer); box.hidden = true; }
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }

  // Scroll-snap gallery: arrows, thumbs, keyboard, live counter.
  function initGallery(root) {
    const g = root.querySelector('[data-gallery]');
    const track = g?.querySelector('[data-track]');
    if (!track) return;
    const slides = [...track.children];
    const thumbs = [...g.querySelectorAll('[data-thumb]')];
    const current = g.querySelector('[data-current]');
    let index = 0;
    const go = (i) => {
      index = Math.max(0, Math.min(slides.length - 1, i));
      track.scrollTo({ left: slides[index].offsetLeft, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    };
    const sync = () => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      index = i;
      if (current) current.textContent = String(i + 1);
      thumbs.forEach((t, j) => (j === i ? t.setAttribute('aria-current', 'true') : t.removeAttribute('aria-current')));
    };
    let raf = 0;
    track.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync); }, { passive: true });
    g.querySelector('[data-prev]')?.addEventListener('click', () => go(index - 1));
    g.querySelector('[data-next]')?.addEventListener('click', () => go(index + 1));
    thumbs.forEach((t) => t.addEventListener('click', () => go(Number(t.dataset.thumb))));
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
    });
    return () => cancelAnimationFrame(raf);
  }

  // Mobile sticky "Nhắn tin" bar appears once the main buy buttons scroll away.
  function initStickyBuy(root) {
    const bar = root.querySelector('[data-sticky-buy]');
    const buy = root.querySelector('#mua');
    if (!bar || !buy || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => {
      bar.classList.toggle('is-visible', !e.isIntersecting && e.boundingClientRect.top < 0);
    });
    io.observe(buy);
    return () => io.disconnect();
  }

  // ===========================================================================
  // Background music — OFF by default; only the visitor's own tap starts it.
  // ===========================================================================
  function initMusic() {
    const btn = document.querySelector('[data-music-toggle]');
    const audio = document.getElementById('bgm');
    if (!btn || !audio) return;
    const ON_KEY = 'bgm-on';
    const POS_KEY = 'bgm-pos';
    const src = audio.getAttribute('src');
    audio.volume = 0.35;

    const read = (store, key) => { try { return store.getItem(key); } catch { return null; } };
    const write = (store, key, v) => { try { store.setItem(key, v); } catch { /* private mode */ } };
    const setUi = (on) => {
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? 'Tắt nhạc nền' : 'Bật nhạc nền');
    };

    // Remember the playback position for this tab, so a full reload (F5, or a
    // link opened outside the in-site router) continues instead of restarting.
    const savePos = () => {
      if (!audio.paused || audio.currentTime > 0) write(sessionStorage, POS_KEY, JSON.stringify({ src, t: audio.currentTime }));
    };
    let lastSave = 0;
    audio.addEventListener('timeupdate', () => { if (Date.now() - lastSave > 1500) { lastSave = Date.now(); savePos(); } });
    window.addEventListener('pagehide', savePos);
    try {
      const saved = JSON.parse(read(sessionStorage, POS_KEY) || 'null');
      if (saved?.src === src && Number.isFinite(saved.t) && saved.t > 0) {
        const seek = () => { if (saved.t < (audio.duration || Infinity)) audio.currentTime = saved.t; };
        if (audio.readyState >= 1) seek(); else audio.addEventListener('loadedmetadata', seek, { once: true });
      }
    } catch { /* ignore bad JSON */ }

    const play = () => {
      if (audio.preload === 'none') audio.preload = 'auto'; // ensures metadata → seek happens
      return audio.play().then(() => setUi(true), () => setUi(false));
    };
    btn.addEventListener('click', () => {
      if (audio.paused) { write(localStorage, ON_KEY, '1'); play(); } else { audio.pause(); write(localStorage, ON_KEY, '0'); setUi(false); savePos(); }
    });

    if (read(localStorage, ON_KEY) === '1') {
      // Try right away (allowed after a same-site click in most browsers);
      // otherwise wait for the first tap/key anywhere on the page.
      audio.play().then(() => setUi(true), () => {
        const resume = (e) => {
          window.removeEventListener('pointerdown', resume);
          window.removeEventListener('keydown', resume);
          if (btn.contains(e.target)) return; // the button's own click handles it
          play();
        };
        window.addEventListener('pointerdown', resume);
        window.addEventListener('keydown', resume);
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !audio.paused) { savePos(); audio.pause(); } else if (!document.hidden && btn.getAttribute('aria-pressed') === 'true') play();
    });
  }

  // ===========================================================================
  // In-site navigation: fetch the next page and swap only [data-page], so the
  // header, footer and <audio> stay alive. Falls back to a normal page load on
  // anything unexpected. URLs, Back/Forward and scroll positions work as usual.
  // ===========================================================================
  function initRouter() {
    if (!('fetch' in window) || !('pushState' in history) || !document.querySelector('[data-page]')) return;
    const SKIP = /^\/(admin|uploads|static)(\/|$)|^\/(sitemap\.xml|robots\.txt|healthz)$/;
    const pageKey = (u) => u.pathname + u.search;
    let currentKey = pageKey(location);
    let controller = null;
    const prefetched = new Map(); // url → { at, promise }

    history.scrollRestoration = 'manual';
    history.replaceState({ ...(history.state || {}), router: true, y: window.scrollY }, '');

    const progress = document.createElement('div');
    progress.className = 'nav-progress';
    progress.setAttribute('aria-hidden', 'true');
    document.body.appendChild(progress);

    const eligible = (url) => url.origin === location.origin && !SKIP.test(url.pathname);

    const fetchPage = (href) => {
      const hit = prefetched.get(href);
      if (hit && Date.now() - hit.at < 30000) return hit.promise;
      controller?.abort();
      controller = new AbortController();
      return fetch(href, { signal: controller.signal, credentials: 'same-origin', headers: { Accept: 'text/html' } })
        .then((res) => {
          if (!res.headers.get('content-type')?.includes('text/html')) throw new Error('not html');
          return res.text();
        });
    };

    const prefetch = (href) => {
      if (prefetched.has(href) || prefetched.size > 12) return;
      const promise = fetch(href, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
        .then((r) => (r.headers.get('content-type')?.includes('text/html') ? r.text() : Promise.reject(new Error('not html'))));
      promise.catch(() => prefetched.delete(href));
      prefetched.set(href, { at: Date.now(), promise });
    };

    async function navigate(url, { push = true, y = null, trigger = null } = {}) {
      const href = url.href;
      const timer = setTimeout(() => progress.classList.add('is-loading'), 120);
      let html;
      try {
        html = await fetchPage(href);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        location.assign(href); // network/other trouble → ordinary navigation
        return;
      } finally {
        clearTimeout(timer);
        progress.classList.remove('is-loading');
      }
      prefetched.delete(href);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const next = doc.querySelector('[data-page]');
      // Different theme/music (e.g. schedule changed) or unexpected markup → full load.
      const sameShell = doc.body.className === document.body.className
        && (doc.getElementById('bgm')?.getAttribute('src') || '') === (document.getElementById('bgm')?.getAttribute('src') || '');
      if (!next || !sameShell) { location.assign(href); return; }

      if (push) {
        history.replaceState({ ...history.state, router: true, y: window.scrollY }, '');
        history.pushState({ router: true, y: 0 }, '', href);
      }
      currentKey = pageKey(url);

      const cardImg = trigger?.closest('.card-link')?.querySelector('.card-img');
      const swap = () => {
        document.querySelector('[data-page]').replaceWith(next);
        document.title = doc.title;
        for (const sel of ['meta[name="description"]', 'link[rel="canonical"]']) {
          const fresh = doc.querySelector(sel);
          const old = document.querySelector(sel);
          if (fresh && old) old.replaceWith(fresh); else if (fresh) document.head.appendChild(fresh); else old?.remove();
        }
        const nav = doc.querySelector('.main-nav');
        if (nav) document.querySelector('.main-nav')?.replaceWith(nav);
        if (cardImg) next.querySelector('[data-vt-main]')?.style.setProperty('view-transition-name', 'product-hero');
        mountPage(next);
        // Scroll: hash target, restored position (Back/Forward) or top.
        const target = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
        if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
        else window.scrollTo({ top: y ?? 0, behavior: 'instant' });
      };

      if (document.startViewTransition && !reduceMotion.matches) {
        cardImg?.style.setProperty('view-transition-name', 'product-hero');
        const vt = document.startViewTransition(swap);
        vt.finished.finally(() => document.querySelector('[data-vt-main]')?.style.removeProperty('view-transition-name'));
        await vt.updateCallbackDone.catch(() => {});
      } else {
        swap();
      }
      // Move keyboard/screen-reader focus to the new content.
      const main = document.getElementById('main');
      if (main && push) {
        if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
        main.focus({ preventScroll: true });
      }
    }

    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (!eligible(url)) return;
      if (pageKey(url) === currentKey && url.hash) return; // same page, just an anchor → browser scrolls
      e.preventDefault();
      navigate(url, { trigger: a });
    });

    // Storefront search form (GET) goes through the router too.
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement) || form.method.toLowerCase() !== 'get' || !form.closest('[data-page]')) return;
      const url = new URL(form.action, location.href);
      if (!eligible(url)) return;
      url.search = new URLSearchParams(new FormData(form)).toString();
      e.preventDefault();
      navigate(url);
    });

    // Warm the cache on hover/touch so taps feel instant.
    let hoverTimer = 0;
    const warm = (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a || a.target === '_blank') return;
      const url = new URL(a.href, location.href);
      if (!eligible(url) || pageKey(url) === currentKey) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => prefetch(url.href), e.type === 'touchstart' ? 0 : 80);
    };
    document.addEventListener('mouseover', warm, { passive: true });
    document.addEventListener('touchstart', warm, { passive: true });

    window.addEventListener('popstate', (e) => {
      const url = new URL(location.href);
      if (pageKey(url) === currentKey) return; // hash-only change
      navigate(url, { push: false, y: e.state?.y ?? 0 });
    });
    // Keep the saved scroll position of the current entry fresh.
    let scrollTimer = 0;
    window.addEventListener('scroll', () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => history.replaceState({ ...history.state, router: true, y: window.scrollY }, ''), 150);
    }, { passive: true });
  }

  // Shared-element transition for full page loads (fallback path).
  function initCrossDocumentTransitions() {
    if (reduceMotion.matches) return;
    window.addEventListener('pageswap', (e) => {
      const url = e.activation?.entry?.url;
      if (!e.viewTransition || !url) return;
      const path = new URL(url).pathname;
      const img = document.querySelector(`.card-link[href="${CSS.escape(path)}"] .card-img`);
      if (img) img.style.viewTransitionName = 'product-hero';
    });
    window.addEventListener('pagereveal', (e) => {
      if (!e.viewTransition) return;
      const main = document.querySelector('[data-vt-main]');
      if (!main) return;
      main.style.viewTransitionName = 'product-hero';
      e.viewTransition.finished.finally(() => { main.style.viewTransitionName = ''; });
    });
  }
})();
