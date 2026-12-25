// Small helpers every part of the page uses: DOM lookup, HTML escaping, this device's storage and the toast line.
export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON in localStorage. When the storage is full, `LS.prune` (set by app.js) drops what can be fetched again, then the write is retried.
export const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) {
    const s = JSON.stringify(v);
    try { localStorage.setItem(k, s); } catch { try { LS.prune?.(); localStorage.setItem(k, s); } catch {} }
  },
  del(k) { localStorage.removeItem(k); },
};

let toastT = 0;
export function toast(msg, ms = 0) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => { t.hidden = true; }, ms);
}
