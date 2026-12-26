// پس‌زمینه‌ی تور نقطه‌ای: این فایل فقط رویدادهای صفحه را به رسام (net-core) می‌رساند
import { createNet, type NetMessage } from './net-core';
import NetWorker from './net.worker?worker';
import { getPerformanceProfile, type APELevel, type APEProfile } from '../utils/adaptive-performance';

const root = document.documentElement;
const layers = ['.net-bg', '.net-focus', '.net-holo'].map((s) => document.querySelector<HTMLCanvasElement>(s)!) as
  [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
const canvas = layers[0];
let profile: APEProfile = getPerformanceProfile((root.dataset.apeLevel as APELevel) || 'balanced');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let inViewport = !('IntersectionObserver' in window);

function connect(): (message: NetMessage) => void {
  // رسم در Worker وقتی مرورگر پشتیبانی کند؛ وگرنه مثل قبل در خود صفحه
  if ('transferControlToOffscreen' in canvas && typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1).getContext('2d')) {
    try {
      const worker = new NetWorker();
      const offscreen = layers.map((c) => c.transferControlToOffscreen());
      worker.postMessage({ type: 'init', layers: offscreen }, offscreen);
      return (message) => worker.postMessage(message);
    } catch {}
  }
  return createNet(...layers);
}
const send = connect();
window.addEventListener('ape:profilechange', (event) => {
  profile = (event as CustomEvent<APEProfile>).detail;
  send({ type: 'quality', particleScale: profile.particleScale, maxFps: profile.canvasFps, ribbonCount: profile.ribbonCount });
  size();
});
// رگه‌ها داخل بوم محو می‌شوند؛ فیلتر CSS فقط برای مرورگرهای بدون این قابلیت
if ('filter' in CanvasRenderingContext2D.prototype) layers[2].classList.add('is-soft');

let width = 0, height = 0;
function size() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  send({ type: 'size', width, height, dpr: Math.min(devicePixelRatio, profile.maxDpr) });
}
const theme = () => send({
  type: 'theme',
  color: getComputedStyle(root).getPropertyValue('--primary').trim(),
  dark: root.dataset.theme === 'dark',
});
// پشت صفحه‌ی لودینگ و در برگه‌ی پنهان فقط یک فریم ثابت کافی است
const run = () => send({
  type: 'run',
  // Keep ambient motion on touch and desktop; pause only when motion is disabled or not visible.
  still: still.matches,
  paused: document.hidden || root.classList.contains('loading') || !inViewport,
});

addEventListener('resize', () => (canvas.clientWidth !== width || canvas.clientHeight !== height) && size());
document.addEventListener('visibilitychange', run);
still.addEventListener('change', run);

new MutationObserver(theme).observe(root, { attributeFilter: ['data-theme'] });

if ('IntersectionObserver' in window) {
  const viewportObserver = new IntersectionObserver(([entry]) => {
    inViewport = entry.isIntersecting;
    run();
  });
  // The canvas is fixed to the viewport; observation follows actual visibility,
  // while document.visibilitychange handles background tabs.
  viewportObserver.observe(canvas);
}
theme();
size();
run();
if (root.classList.contains('loading')) {
  const wait = new MutationObserver(() => {
    if (root.classList.contains('loading')) return;
    wait.disconnect();
    run();
  });
  wait.observe(root, { attributeFilter: ['class'] });
}
