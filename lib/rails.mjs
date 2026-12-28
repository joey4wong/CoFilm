import { $ } from './base.mjs?v=200';

// ---------- Touch devices swipe rails directly; pointer devices keep the arrow buttons ----------
// Treat phones as touch even if the browser misreports its pointer type (desktop-site mode, in-app browsers).
const touchQuery = matchMedia('(hover: none), (pointer: coarse)');
const isTouchRails = () => touchQuery.matches || innerWidth <= 600;
const touchRails = { get matches() { return isTouchRails(); } };
export const syncTouchRails = () => {
  const was = document.documentElement.classList.contains('touch-rails'), now = isTouchRails();
  document.documentElement.classList.toggle('touch-rails', now);
  if (was !== now) requestAnimationFrame(() => { fitCastRail(); fitPosterRails(); });
};
syncTouchRails();
touchQuery.addEventListener?.('change', syncTouchRails);

// ---------- Cast rail: whole portraits, whole-page steps ----------
let castResizeObserver;
export function castStartIndex(list) {
  if (!list?.children.length) return 0;
  const span = Number(list.dataset.cardSpan) || list.firstElementChild.getBoundingClientRect().width + parseFloat(getComputedStyle(list).gap);
  return Math.max(0, Math.round(list.scrollLeft / span));
}
function updateCastControls() {
  const section = $('.cast-section'), list = section?.querySelector('.cast');
  if (!list) return;
  section.querySelector('.cast-next').disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  section.querySelector('.cast-prev').disabled = list.scrollLeft <= 1;
}
export function fitCastRail() {
  const shell = $('.cast-shell'), list = shell?.querySelector('.cast');
  if (!list?.children.length) return;
  const next = shell.querySelector('.cast-next'), style = getComputedStyle(shell);
  const total = list.children.length, gap = parseFloat(getComputedStyle(list).gap);
  const fullWidth = shell.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  // On a computer the film page fits one screen, so a lower window gets smaller portraits (same limits as .detail.fit in style.css).
  const base = innerWidth <= 820 ? 112 : Math.min(170, Math.max(120, innerWidth * .1));
  const preferred = innerWidth > 820 && innerHeight >= 700 ? Math.min(base, Math.max(88, innerHeight * .13)) : base;
  const touch = touchRails.matches;
  // Arrows overlay the portraits (like the poster rails), so they reserve no width.
  let available = Math.max(1, Math.floor(fullWidth));
  let count = Math.max(1, Math.ceil((available + gap) / (preferred + gap)));
  const overflow = total > count;
  const showArrow = overflow && !touch;
  if (!overflow) { available = Math.max(1, Math.floor(fullWidth)); count = total; }
  const width = Math.max(1, Math.floor(Math.min(preferred, (available - gap * (count - 1)) / count)));
  const signature = [available, count, width, total, showArrow, touch].join('|');
  if (list.dataset.fitSignature === signature && list.dataset.restoreIndex === undefined) { updateCastControls(); return; }
  const index = Number(list.dataset.restoreIndex ?? castStartIndex(list));
  delete list.dataset.restoreIndex;
  next.hidden = !showArrow; shell.querySelector('.cast-prev').hidden = !showArrow;
  list.style.flex = '0 0 ' + available + 'px'; list.style.width = available + 'px';
  shell.style.setProperty('--cast-card-width', width + 'px');
  list.dataset.pageSize = String(count); list.dataset.cardSpan = String(width + gap); list.dataset.fitSignature = signature;
  list.scrollTo({ left: Math.min(index, Math.max(0, total - count)) * (width + gap), behavior: 'instant' });
  updateCastControls();
}
export function setupCastControls() {
  castResizeObserver?.disconnect();
  const list = $('.cast-section .cast');
  list?.addEventListener('scroll', updateCastControls, { passive: true });
  fitCastRail();
  if (list && typeof ResizeObserver !== 'undefined') {
    castResizeObserver = new ResizeObserver(() => requestAnimationFrame(fitCastRail));
    castResizeObserver.observe(list.closest('.cast-shell'));
  }
}

// ---------- Poster rails: full cards, with an independent overlay button ----------
export function posterRailIndex(list) {
  if (!list?.firstElementChild) return 0;
  if (list.dataset.railRestoreIndex !== undefined) return Number(list.dataset.railRestoreIndex);
  if (list.dataset.railTargetIndex !== undefined) return Number(list.dataset.railTargetIndex);
  const gap = parseFloat(getComputedStyle(list).gap) || 0;
  const span = Number(list.dataset.railSpan) || list.firstElementChild.getBoundingClientRect().width + gap;
  return Math.max(0, Math.round(list.scrollLeft / span));
}
function fitPosterRail(list) {
  const shell = list.parentElement, available = list.clientWidth;
  if (!list.firstElementChild || !available) return;
  const gap = parseFloat(getComputedStyle(list).gap) || 0;
  const latest = !!list.closest('.row.latest');
  // Recently added shows four stills on a computer (same sizes as --rail-card-width in style.css); phones and tablets keep larger ones.
  const preferred = latest ? innerWidth > 820 ? Math.min(350, Math.max(250, innerWidth * .225)) : 300 : Math.min(200, Math.max(128, innerWidth * .115));
  let count = Math.max(1, Math.round((available + gap) / (preferred + gap)));
  // The home page fits one screen: on a low window the stills get smaller (one more per page) instead of pushing it taller.
  if (latest && count > 1 && (available - gap * (count - 1)) / count * 9 / 16 > innerHeight * .29) count++;
  // One timeline card per page (phones) leaves the edge of the next one in view, so the line visibly goes on.
  const width = latest && count === 1 && list.children.length > 1 ? available * .88 : (available - gap * (count - 1)) / count;
  const signature = [available, count, width, list.children.length].join('|');
  if (list.dataset.railFit === signature && list.dataset.railRestoreIndex === undefined) return;
  const index = Math.min(Number(list.dataset.railRestoreIndex ?? posterRailIndex(list)), Math.max(0, list.children.length - count));
  delete list.dataset.railRestoreIndex; delete list.dataset.railTargetIndex;
  shell.style.setProperty('--rail-card-width', width + 'px');
  list.dataset.railPageSize = String(count); list.dataset.railSpan = String(width + gap); list.dataset.railFit = signature;
  list.scrollTo({ left: index * (width + gap), behavior: 'instant' });
}
function updateRecommendationControls() {
  document.querySelectorAll('.browse-section').forEach(section => {
    const list = section.querySelector('.scroller'), next = section.querySelector('[data-row-next]'), prev = section.querySelector('[data-row-prev]');
    if (list.dataset.railTargetIndex !== undefined && Math.abs(list.scrollLeft - Number(list.dataset.railTargetIndex) * Number(list.dataset.railSpan)) < 1) delete list.dataset.railTargetIndex;
    next.hidden = prev.hidden = list.scrollWidth <= list.clientWidth + 1;
    prev.disabled = list.scrollLeft <= 1;
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  });
}
export function fitPosterRails() {
  document.querySelectorAll('.browse-section .scroller').forEach(fitPosterRail);
  updateRecommendationControls();
}
let posterRailObserver;
export function setupRecommendationControls() {
  posterRailObserver?.disconnect();
  const lists = document.querySelectorAll('.browse-section .scroller');
  lists.forEach(list => list.addEventListener('scroll', updateRecommendationControls, { passive: true }));
  fitPosterRails();
  if (typeof ResizeObserver !== 'undefined') {
    posterRailObserver = new ResizeObserver(fitPosterRails);
    lists.forEach(list => posterRailObserver.observe(list.parentElement));
  }
}
