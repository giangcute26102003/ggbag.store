// Admin enhancements. Every form still works without JS (plain POST).
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const csrf = document.body.dataset.csrf || '';

  document.addEventListener('DOMContentLoaded', () => {
    initToasts();
    initErrorSummary();
    initSubmitStates();
    initConfirm();
    initAutosubmit();
    initPasswordToggle();
    initKindSwitch();
    initPricePreview();
    initDropzones();
    initImageManager();
    initToggles();
    initCopy();
    initShortcut();
    initDirtyGuard();
    initThemeForm();
  });

  // ---- feedback --------------------------------------------------------------
  const region = () => $('[data-toast]');
  function toast(message, { error = false } = {}) {
    const el = document.createElement('div');
    el.className = `toast${error ? ' is-error' : ''}`;
    el.innerHTML = `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${error ? '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>' : '<path d="M20 6 9 17l-5-5"/>'}</svg><span></span>`;
    el.querySelector('span').textContent = message;
    region()?.appendChild(el);
    dismissLater(el);
  }
  function dismissLater(el) {
    setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 260); }, 3800);
  }
  function initToasts() {
    $$('[data-toast] .toast').forEach(dismissLater);
    // Drop ?ok= from the URL so a refresh doesn't replay the message.
    const url = new URL(location.href);
    if (url.searchParams.has('ok')) { url.searchParams.delete('ok'); history.replaceState(null, '', url); }
  }
  function initErrorSummary() {
    const s = $('[data-error-summary]');
    if (s) s.focus();
  }

  // Prevent double submit; show progress text on the pressed button.
  function initSubmitStates() {
    $$('form').forEach((form) => form.addEventListener('submit', (e) => {
      if (e.defaultPrevented) return;
      if (form.dataset.submitting) { e.preventDefault(); return; }
      form.dataset.submitting = '1';
      const btn = e.submitter;
      if (btn) {
        btn.setAttribute('aria-busy', 'true');
        if (btn.dataset.loadingText) {
          const label = [...btn.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent.trim());
          if (label) label.textContent = btn.dataset.loadingText;
        }
      }
    }));
  }

  function initConfirm() {
    $$('form[data-confirm]').forEach((form) => form.addEventListener('submit', (e) => {
      if (!window.confirm(form.dataset.confirm)) e.preventDefault();
    }, true));
  }

  function initAutosubmit() {
    $$('[data-autosubmit]').forEach((el) => el.addEventListener('change', () => el.form?.requestSubmit()));
  }

  function initPasswordToggle() {
    $$('[data-pw-toggle]').forEach((btn) => btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    }));
  }

  function initKindSwitch() {
    $$('[data-kind-switch]').forEach((sw) => {
      const form = sw.closest('form');
      const update = () => {
        const isOrder = sw.querySelector('input:checked')?.value === 'order';
        $$('[data-order-only]', form).forEach((el) => { el.hidden = !isOrder; });
      };
      sw.addEventListener('change', update);
      update();
    });
  }

  // Same rules as the server: 850k, 1.2tr, 850.000
  function parsePrice(v) {
    const s = String(v).toLowerCase().replace(/\s/g, '');
    if (!s) return null;
    const m = s.match(/^(\d+(?:[.,]\d+)?)(k|tr|m)$/);
    if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * (m[2] === 'k' ? 1e3 : 1e6));
    const d = s.replace(/[.,]/g, '');
    return /^\d{1,12}$/.test(d) ? parseInt(d, 10) : NaN;
  }
  const vnd = new Intl.NumberFormat('vi-VN');
  function initPricePreview() {
    $$('[data-price-preview]').forEach((help) => {
      const input = help.parentElement.querySelector('input');
      const original = help.textContent;
      const update = () => {
        const n = parsePrice(input.value);
        help.textContent = n === null ? original : Number.isNaN(n) ? 'Chưa đúng định dạng — ví dụ 850k' : `= ${vnd.format(n)}₫`;
      };
      input.addEventListener('input', update);
      update();
    });
  }

  // ---- image dropzone: pick / drag / paste, previews, client-side downscale --
  const MAX_EDGE = 2200;
  async function shrink(file) {
    if (file.size < 2.5 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type) || !('createImageBitmap' in window)) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  function initDropzones() {
    $$('[data-dropzone]').forEach((dz) => {
      const input = $('[data-dz-input]', dz);
      const list = $('[data-dz-previews]', dz);
      let files = [];
      const MAX = 10;
      const sync = () => {
        const dt = new DataTransfer();
        files.forEach((f) => dt.items.add(f));
        input.files = dt.files;
        list.replaceChildren(...files.map((f, i) => {
          const li = document.createElement('li');
          li.className = 'dz-item';
          const img = document.createElement('img');
          img.alt = `Ảnh mới ${i + 1}`;
          img.src = URL.createObjectURL(f);
          img.onload = () => URL.revokeObjectURL(img.src);
          const rm = document.createElement('button');
          rm.type = 'button'; rm.className = 'dz-remove'; rm.setAttribute('aria-label', `Bỏ ảnh ${i + 1}`);
          rm.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
          rm.addEventListener('click', () => { files.splice(i, 1); sync(); input.form?.dispatchEvent(new Event('input', { bubbles: true })); });
          li.append(img, rm);
          return li;
        }));
      };
      const add = async (incoming) => {
        const imgs = [...incoming].filter((f) => f.type.startsWith('image/'));
        if (!imgs.length) return;
        const room = MAX - files.length;
        if (imgs.length > room) toast(`Chỉ thêm được tối đa ${MAX} ảnh.`, { error: true });
        const shrunk = await Promise.all(imgs.slice(0, Math.max(0, room)).map(shrink));
        files = files.concat(shrunk);
        sync();
        input.form?.dispatchEvent(new Event('input', { bubbles: true }));
      };
      // input.files now holds only the new pick; `files` keeps earlier ones → append.
      input.addEventListener('change', () => { const picked = [...input.files]; add(picked); });
      ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
      ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('is-over'); }));
      dz.addEventListener('drop', (e) => add(e.dataTransfer.files));
      // Paste screenshots / copied images anywhere on the page (one dropzone per page).
      document.addEventListener('paste', (e) => {
        const pasted = [...(e.clipboardData?.files || [])];
        if (pasted.length) { e.preventDefault(); add(pasted); toast(`Đã dán ${pasted.length} ảnh`); }
      });
    });
  }

  function initImageManager() {
    const box = $('[data-img-manager]');
    if (!box) return;
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-move]');
      if (!btn) return;
      const item = btn.closest('[data-img-item]');
      const dir = Number(btn.dataset.move);
      const sibling = dir < 0 ? item.previousElementSibling : item.nextElementSibling;
      if (!sibling) return;
      if (dir < 0) box.insertBefore(item, sibling); else box.insertBefore(sibling, item);
      btn.focus();
      box.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    box.addEventListener('change', (e) => {
      if (e.target.matches('[data-remove-toggle]')) e.target.closest('[data-img-item]').classList.toggle('is-removed', e.target.checked);
    });
  }

  // Inline switches: optimistic update via fetch, revert on failure.
  function initToggles() {
    $$('[data-toggle-form]').forEach((form) => form.addEventListener('submit', async (e) => {
      e.preventDefault();
      delete form.dataset.submitting;
      const btn = form.querySelector('[role="switch"]');
      const valueInput = form.querySelector('input[name="value"]');
      const field = form.querySelector('input[name="field"]').value;
      const next = valueInput.value === '1';
      btn.setAttribute('aria-checked', String(next));
      btn.setAttribute('aria-busy', 'true');
      try {
        const res = await fetch(form.action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf, 'X-Requested-With': 'fetch' },
          body: new URLSearchParams(new FormData(form)),
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error(String(res.status));
        valueInput.value = next ? '0' : '1';
        if (field === 'published') form.closest('[data-row]')?.classList.toggle('is-hidden', !next);
        toast(field === 'published' ? (next ? 'Đã hiển thị trên web' : 'Đã ẩn khỏi web') : (next ? 'Đã đánh dấu hết hàng' : 'Đã bỏ đánh dấu hết hàng'));
      } catch {
        btn.setAttribute('aria-checked', String(!next));
        toast('Không lưu được. Kiểm tra mạng hoặc đăng nhập lại.', { error: true });
      } finally {
        btn.removeAttribute('aria-busy');
        delete form.dataset.submitting;
      }
    }));
  }

  function initCopy() {
    $$('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(btn.dataset.copy); toast('Đã sao chép link sản phẩm'); }
      catch { toast('Không sao chép được — hãy bôi đen link để copy.', { error: true }); }
    }));
  }

  function initShortcut() {
    $$('form[data-submit-shortcut]').forEach((form) => form.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        form.requestSubmit(form.querySelector('button[type="submit"].btn-primary') || undefined);
      }
    }));
  }

  function initDirtyGuard() {
    $$('form[data-dirty-guard]').forEach((form) => {
      let dirty = false;
      form.addEventListener('input', () => { dirty = true; });
      form.addEventListener('change', () => { dirty = true; });
      window.addEventListener('beforeunload', (e) => {
        if (dirty && !form.dataset.submitting) { e.preventDefault(); e.returnValue = ''; }
      });
    });
  }

  // ---- theme editor live preview --------------------------------------------
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function lum(h) { return hexToRgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0); }
  function contrast(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
  function darken(h, k) { return '#' + hexToRgb(h).map((v) => Math.round(v * (1 - k)).toString(16).padStart(2, '0')).join(''); }
  const isHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v);

  function initThemeForm() {
    const form = $('[data-theme-form]');
    const hero = $('[data-live-hero]');
    if (!form || !hero) return;
    const get = (n) => form.querySelector(`[name="${n}"]`);
    const render = () => {
      const a = get('accent').value; const b = get('accent2').value;
      if (isHex(a)) {
        let btn = a;
        if (contrast(a, '#FFFFFF') >= contrast(a, '#1C1917')) { for (let i = 0; i < 20 && contrast(btn, '#FFFFFF') < 4.5; i++) btn = darken(btn, 0.08); }
        hero.style.setProperty('--live-accent', btn);
        hero.style.setProperty('--live-on', contrast(btn, '#FFFFFF') >= 4.5 ? '#FFFFFF' : '#1C1917');
        hero.style.setProperty('--live-from', darken(a, 0.55));
      }
      if (isHex(b)) { hero.style.setProperty('--live-to', darken(b, 0.35)); hero.style.setProperty('--live-accent2', b); }
      $('[data-live="title"]', hero).textContent = get('title').value || 'Tiêu đề';
      $('[data-live="subtitle"]', hero).textContent = get('subtitle').value;
      $('[data-live="cta"]', hero).textContent = get('cta_label').value || 'Nút bấm';
    };
    // colour picker ↔ hex text
    $$('[data-color-sync]', form).forEach((picker) => {
      const text = form.querySelector(`[data-color-text="${picker.dataset.colorSync}"]`);
      picker.addEventListener('input', () => { text.value = picker.value.toUpperCase(); render(); });
      text.addEventListener('input', () => { if (isHex(text.value)) picker.value = text.value; render(); });
    });
    form.addEventListener('input', render);
    const banner = $('[data-banner-input]', form);
    const liveImg = $('[data-live-img]', hero);
    banner?.addEventListener('change', () => {
      const f = banner.files[0];
      if (!f) return;
      liveImg.src = URL.createObjectURL(f);
      liveImg.hidden = false;
    });
    render();
  }
})();
