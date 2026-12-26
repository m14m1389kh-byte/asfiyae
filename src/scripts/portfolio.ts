import { resolvePortfolioSize } from '../utils/portfolio-filter.js';

const root = document.querySelector<HTMLElement>('[data-pf]')!;
const mode = root.dataset.pf!;
const all = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
const one = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)!;
const cards = all('.pf-card');
const groups = all('.pf-group');

// علاقه‌مندی‌ها
const KEY = 'asfiyae-favorites';
const read = (): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
};
let favorites = read();
// صفحه اصلی همه‌ی آثار را ندارد؛ پاک‌سازی شناسه‌های قدیمی فقط در صفحه‌های کامل
if (mode !== 'home') favorites = favorites.filter((id) => cards.some((c) => c.dataset.id === id));

function paint() {
  cards.forEach((c) => c.querySelector('.pf-fav')!.setAttribute('aria-pressed', String(favorites.includes(c.dataset.id!))));
  const badge = document.querySelector<HTMLElement>('[data-fav-count]');
  if (badge) {
    badge.textContent = favorites.length.toLocaleString(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en');
    badge.hidden = !favorites.length;
  }
}

// فیلتر دسته و سایز
const params = new URLSearchParams(location.search);
const known = (v: string | null) => (groups.some((g) => g.dataset.group === v) ? v! : '');
let category = mode === 'home' ? groups[0].dataset.group! : mode === 'works' ? known(params.get('category')) : '';
let size = ['vertical', 'horizontal'].includes(params.get('tag') ?? '') && mode === 'works' ? params.get('tag')! : '';

function filter() {
  // در صفحه اصلی هر دو جهت ویدیو دیده می‌شوند؛ صفحه همه آثار به‌صورت پیش‌فرض عمودی می‌ماند.
  size = resolvePortfolioSize(mode, category, size);
  const sized = category !== '' && category !== 'poster';
  groups.forEach((g) => {
    let visible = 0;
    g.querySelectorAll<HTMLElement>('.pf-section').forEach((s) => {
      const list = [...s.querySelectorAll<HTMLElement>('.pf-card')];
      list.forEach((c) => (c.hidden = mode === 'favorites' && !favorites.includes(c.dataset.id!)));
      s.hidden = (!!size && !!s.dataset.section && s.dataset.section !== size) || list.every((c) => c.hidden);
      if (!s.hidden) visible++;
    });
    g.hidden = (!!category && g.dataset.group !== category) || !visible;
  });
  all('[data-cat]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === category)));
  all('[data-tag]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tag === size)));
  const sizes = root.querySelector<HTMLElement>('.pf-sizes');
  if (sizes) sizes.hidden = !sized;
  const more = root.querySelector<HTMLAnchorElement>('[data-more]');
  if (more && mode === 'home') more.search = `category=${category}${size ? `&tag=${size}` : ''}`;
  const empty = root.querySelector<HTMLElement>('.pf-empty');
  if (empty) empty.hidden = groups.some((g) => !g.hidden);
}
all('[data-cat]').forEach((b) => b.addEventListener('click', () => { category = b.dataset.cat!; size = ''; filter(); }));
all('[data-tag]').forEach((b) => b.addEventListener('click', () => { size = b.dataset.tag!; filter(); }));

cards.forEach((card) => card.querySelector('.pf-fav')!.addEventListener('click', () => {
  const id = card.dataset.id!;
  favorites = read();
  favorites = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
  try { localStorage.setItem(KEY, JSON.stringify(favorites)); } catch {}
  let customerAuth: Record<string,string> = {}; try { const token = sessionStorage.getItem('asfiyae-customer-session'); if (token) customerAuth = { authorization: 'Bearer ' + token }; } catch {}\n  fetch('https://asfiyae-admin-api.m14m1389kh.workers.dev/api/customer/favorites', {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: { 'content-type': 'application/json', ...customerAuth },
    body: JSON.stringify({ slug: id, enabled: favorites.includes(id) }),
  }).catch(() => {});
  document.dispatchEvent(new CustomEvent('asfiyae:favorites-updated'));
  paint();
  if (mode === 'favorites') filter();
}));

// نمایشگر
const viewer = one<HTMLDialogElement>('.pf-viewer');
const frame = one('.pf-frame');
const download = one<HTMLAnchorElement>('[data-download]');
const share = one<HTMLButtonElement>('[data-share]');
const shareLabel = share.textContent!;
let list: HTMLElement[] = [];
let at = 0;

function show(i: number) {
  at = (i + list.length) % list.length;
  const { title, text, media, cover, shape, video, sample } = list[at].dataset;
  one('#pf-viewer-title').textContent = title!;
  one('.pf-crumb').textContent = [list[at].closest<HTMLElement>('.pf-group')!.dataset.title, list[at].closest('.pf-section')!.querySelector('.pf-sub span')?.textContent].filter(Boolean).join(' / ');
  one('.pf-text').textContent = text!;
  frame.className = `pf-frame pf-${shape}`;
  let el: HTMLElement;
  if (media && video && /\.(mp4|webm|ogv|mov)(\?.*)?$/i.test(media)) {
    el = Object.assign(document.createElement('video'), { src: media, poster: cover, controls: true, playsInline: true, preload: 'metadata' });
  } else if (media && video) {
    const parsed = new URL(media);
    const match = (parsed.hostname === 'aparat.com' || parsed.hostname.endsWith('.aparat.com'))
      ? (parsed.pathname.match(/^\/v\/([A-Za-z0-9]+)/) || parsed.pathname.match(/^\/video\/video\/embed\/videohash\/([A-Za-z0-9]+)/))
      : null;
    if (!match) throw new Error('Unsupported video provider URL');
    const iframe = document.createElement('iframe');
    iframe.src = 'https://www.aparat.com/video/video/embed/videohash/' + match[1] + '/vt/frame';
    iframe.title = title || 'Aparat video';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    el = iframe;
  } else if (media) {
    el = Object.assign(document.createElement('img'), { src: media, alt: title });
  } else {
    el = Object.assign(document.createElement('span'), { className: 'pf-blank', textContent: list[at].querySelector('.pf-blank')?.textContent });
  }
  frame.replaceChildren(el);
  download.hidden = !!sample || !media;
  download.href = media || '#';
  share.textContent = shareLabel;
  history.replaceState(null, '', `#work-${encodeURIComponent(list[at].dataset.id!)}`);
}
function open(card: HTMLElement) {
  list = cards.filter((c) => c === card || c.offsetParent !== null);
  show(list.indexOf(card));
  if (!viewer.open) viewer.showModal();
}
cards.forEach((c) => c.querySelector('.pf-open')!.addEventListener('click', () => open(c)));
one('.pf-prev').addEventListener('click', () => show(at - 1));
one('.pf-next').addEventListener('click', () => show(at + 1));
one('[data-pf-close]').addEventListener('click', () => viewer.close());
viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
viewer.addEventListener('close', () => {
  frame.replaceChildren();
  history.replaceState(null, '', location.pathname + location.search);
});
viewer.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLVideoElement) return;
  const rtl = document.documentElement.dir === 'rtl';
  if (e.key === 'ArrowLeft') show(at + (rtl ? 1 : -1));
  if (e.key === 'ArrowRight') show(at + (rtl ? -1 : 1));
});
let startX = 0;
frame.addEventListener('touchstart', (e) => (startX = e.touches[0].clientX), { passive: true });
frame.addEventListener('touchend', (e) => {
  const dx = e.changedTouches[0].clientX - startX;
  if (Math.abs(dx) < 60 || e.target instanceof HTMLVideoElement) return;
  show(at + ((dx > 0) === (document.documentElement.dir === 'rtl') ? 1 : -1));
}, { passive: true });
share.addEventListener('click', async () => {
  const link = location.href;
  if (navigator.share) {
    try { await navigator.share({ title: list[at].dataset.title, url: link }); } catch {}
    return;
  }
  try { await navigator.clipboard.writeText(link); share.textContent = share.dataset.done!; }
  catch { share.textContent = share.dataset.fail!; }
});

// لینک مستقیم به یک اثر
function fromHash() {
  const id = decodeURIComponent(location.hash.replace(/^#work-/, ''));
  if (!location.hash.startsWith('#work-')) return;
  const card = cards.find((c) => c.dataset.id === id);
  if (!card) return;
  category = card.closest<HTMLElement>('.pf-group')!.dataset.group!;
  size = card.closest<HTMLElement>('.pf-section')!.dataset.section!;
  filter();
  open(card);
}
paint();
filter();
fromHash();
addEventListener('hashchange', fromHash);
