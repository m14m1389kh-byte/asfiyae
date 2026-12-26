import { getPerformanceProfile, type APELevel, type APEProfile } from '../utils/adaptive-performance';
import {
  CanvasTexture, DoubleSide, Group, LinearFilter, Mesh, PerspectiveCamera, PlaneGeometry,
  Raycaster, Scene, ShaderMaterial, SRGBColorSpace, Texture, TextureLoader, Vector2, WebGLRenderer,
} from 'three';

type Item = { id?: string; title: string; meta: string; text: string; image: string; media?: string; video?: boolean; href: string };

const section = document.querySelector<HTMLElement>('[data-lab]')!;
const stage = section.querySelector<HTMLElement>('.lab-stage')!;
const canvas = section.querySelector<HTMLCanvasElement>('.lab-canvas')!;
const items: Item[] = JSON.parse(section.querySelector('.lab-data')!.textContent!);
let gallerySeed = 2166136261;
for (const char of (section.dataset.version || items.map((item) => item.id || item.image).join('|'))) {
  gallerySeed = Math.imul(gallerySeed ^ char.charCodeAt(0), 16777619);
}
const galleryRandom = () => {
  gallerySeed += 0x6D2B79F5;
  let value = gallerySeed;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};
// Stable within one published build; any project text, record, or cover change
// changes the build seed and reshuffles the complete live project set.
for (let i = items.length - 1; i > 0; i--) {
  const j = Math.floor(galleryRandom() * (i + 1));
  [items[i], items[j]] = [items[j], items[i]];
}
const fallback = section.querySelector('.lab-fallback')!;
fallback.replaceChildren(...items.map((item, i) => {
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.labItem = String(i);
  const title = document.createElement('b');
  title.textContent = item.title;
  const meta = document.createElement('small');
  meta.textContent = item.meta;
  button.append(title, meta);
  li.append(button);
  return li;
}));
const modal = document.querySelector<HTMLDialogElement>('#lab-modal')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const hoverPointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
let apeProfile: APEProfile = getPerformanceProfile((document.documentElement.dataset.apeLevel as APELevel) || 'balanced');
// تصویر کارت‌های جایگزین؛ خروجی JPEG فقط هنگام باز شدن پنجره ساخته می‌شود چون گران است
const previews: HTMLCanvasElement[] = [];

function openItem(i: number) {
  const item = items[i];
  const img = modal.querySelector('img')!;
  const videoHost = modal.querySelector<HTMLElement>('.lab-modal-video')!;
  videoHost.replaceChildren();
  img.hidden = !!item.video && !!item.media;
  img.src = item.image || previews[i]?.toDataURL('image/jpeg', 0.85) || '';
  img.hidden = img.hidden || !img.getAttribute('src');
  img.alt = item.title;
  if (item.video && item.media) {
    try {
      const parsed = new URL(item.media);
      const match = (parsed.hostname === 'aparat.com' || parsed.hostname.endsWith('.aparat.com'))
        ? (parsed.pathname.match(/^\/v\/([A-Za-z0-9]+)/) || parsed.pathname.match(/^\/video\/video\/embed\/videohash\/([A-Za-z0-9]+)/))
        : null;
      if (match) {
        const iframe = document.createElement('iframe');
        iframe.src = 'https://www.aparat.com/video/video/embed/videohash/' + match[1] + '/vt/frame?autoplay=1';
        iframe.title = item.title;
        iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        iframe.allowFullscreen = true;
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        videoHost.append(iframe);
      }
    } catch {}
  }
  modal.querySelector('h2')!.textContent = item.title;
  modal.querySelector('.lab-modal-meta')!.textContent = item.meta;
  modal.querySelector('.lab-modal-text')!.textContent = item.text;
  modal.querySelector('a')!.href = item.href;
  modal.showModal();
}
modal.querySelector('[data-lab-close]')!.addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
modal.addEventListener('close', () => modal.querySelector('.lab-modal-video')!.replaceChildren());
section.querySelectorAll<HTMLElement>('[data-lab-item]').forEach((b) =>
  b.addEventListener('click', () => openItem(Number(b.dataset.labItem))),
);

// ورود اسکرولی: ۱) حرکت رو به بالا و چرخش ۲) عبور از میان کارت‌ها
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => v * v * (3 - 2 * v);
const progress = () => clamp(-section.getBoundingClientRect().top / (section.offsetHeight - stage.offsetHeight || 1));
const skip = section.querySelector<HTMLButtonElement>('[data-lab-skip]')!;
skip.addEventListener('click', () => {
  const next = document.getElementById('team');
  if (!next) return;
  next.scrollIntoView({ behavior: 'instant' }); // scroll-margin-top جای هدر را در نظر می‌گیرد
  next.setAttribute('tabindex', '-1');
  next.focus({ preventScroll: true });
});
const root = document.documentElement;
// ورودی پس از رسیدن به سایت دیگر برنمی‌گردد: شنونده‌ها برداشته و حافظه‌ی گالری آزاد می‌شود
const intro = new AbortController();
const listen = { passive: true, signal: intro.signal };
let release = () => {};
// وقتی مخاطب به سایت رسید، ورودی برداشته می‌شود تا دوباره به آن برنگردد
const team = document.getElementById('team');
// فقط پس از ایستادن اسکرول و وقتی بخش لوگو به جای نهایی‌اش رسیده؛ جای دیده‌شده‌ی صفحه تغییر نمی‌کند
function leave() {
  if (!team || root.classList.contains('lab-done')) return;
  const before = team.getBoundingClientRect().top;
  const rest = parseFloat(getComputedStyle(team.closest('main')!).paddingTop); // جای آن بدون ورودی: زیر هدر
  if (before > rest + 1) return;
  root.classList.add('lab-done');
  root.classList.remove('intro');
  // ارتفاع ورودی که حذف شد از اسکرول کم می‌شود تا هیچ پرشی دیده نشود
  scrollBy({ top: team.getBoundingClientRect().top - before, behavior: 'instant' });
  intro.abort();
  // در وقت بیکاری مرورگر، تا رسیدن به سایت مکثی نداشته باشد
  if (window.requestIdleCallback) requestIdleCallback(() => release(), { timeout: 4000 });
  else setTimeout(release, 2000);
}
// وقتی بخش لوگو با اسکرول بالا آمد و اسکرول ایستاد، خیلی نرم تا وسط صفحه می‌لغزد
let idle = 0, glideFrame = 0, touching = false;
function glide() {
  if (!team || touching || modal.open || reduced || root.classList.contains('lab-done') || root.classList.contains('loading')) return leave();
  const rest = parseFloat(getComputedStyle(team.closest('main')!).paddingTop);
  const distance = team.getBoundingClientRect().top - rest; // منفی یعنی از وسط رد شده
  // دست‌کم یک‌پنجم لوگو باید دیده شود؛ وگرنه مخاطب هنوز در گالری است یا از لوگو گذشته
  const logo = team.querySelector('.team-logo')!.getBoundingClientRect();
  const visible = Math.min(logo.bottom, innerHeight) - Math.max(logo.top, rest);
  if (Math.abs(distance) <= 1 || visible < logo.height * 0.2) return leave();
  const from = scrollY, duration = Math.min(1800, 800 + Math.abs(distance) * 1.8);
  let start = 0;
  const frame = (now: number) => {
    start ||= now;
    const r = clamp((now - start) / duration);
    const eased = r < 0.5 ? 4 * r ** 3 : 1 - (-2 * r + 2) ** 3 / 2; // شروع و پایان آرام
    scrollTo({ top: from + distance * eased, behavior: 'instant' });
    glideFrame = r < 1 ? requestAnimationFrame(frame) : 0;
  };
  glideFrame = requestAnimationFrame(frame);
}
function settle(delay = 200) {
  clearTimeout(idle);
  if (!glideFrame) idle = window.setTimeout(glide, delay);
  else idle = window.setTimeout(() => !glideFrame && leave(), 200);
}
// هر دخالت مخاطب حرکت خودکار را متوقف می‌کند؛ اگر بعدش کاری نکند، دوباره فعال می‌شود
function halt() {
  cancelAnimationFrame(glideFrame);
  glideFrame = 0;
  settle(700);
}
addEventListener('scroll', () => settle(), listen);
for (const type of ['wheel', 'pointerdown', 'keydown']) addEventListener(type, halt, listen);
addEventListener('touchstart', () => { touching = true; halt(); }, listen);
for (const type of ['touchend', 'touchcancel']) addEventListener(type, () => { touching = false; settle(700); }, listen);
function chrome() {
  if (root.classList.contains('lab-done')) {
    root.classList.remove('intro');
    return;
  }
  const p = progress();
  const ui = 1 - clamp((p - 0.58) / 0.14);
  const cards = String(1 - clamp((p - 0.88) / 0.1));
  // نوشتن استایل فقط هنگام تغییر، تا هر اسکرول محاسبه‌ی دوباره‌ی استایل نسازد
  if (stage.style.getPropertyValue('--ui') !== String(ui)) stage.style.setProperty('--ui', String(ui));
  if (stage.style.getPropertyValue('--cards') !== cards) stage.style.setProperty('--cards', cards);
  section.classList.toggle('ui-gone', ui < 0.05);
  section.classList.toggle('is-done', p > 0.9);
  // هدر تا پایان ورود پنهان است
  document.documentElement.classList.toggle('intro', p < 0.9);
}
if (reduced) section.classList.add('is-static');
else {
  addEventListener('scroll', chrome, listen);
  addEventListener('resize', chrome, listen);
  chrome();
}

// کارت جایگزین (تا زمان ثبت آثار واقعی)
function placeholder(item: Item, i: number) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 640;
  const g = c.getContext('2d')!;
  const shades = [['#1d4ed8', '#60a5fa'], ['#0b1b3f', '#2563eb'], ['#2563eb', '#93c5fd'], ['#111c33', '#1e40af']];
  const [from, to] = shades[i % shades.length];
  const fill = g.createLinearGradient(0, 640, 512, 0);
  fill.addColorStop(0, from); fill.addColorStop(1, to);
  g.fillStyle = fill; g.fillRect(0, 0, 512, 640);
  g.strokeStyle = 'rgb(255 255 255 / .16)'; g.lineWidth = 2;
  for (let r = 90; r < 420; r += 70) { g.beginPath(); g.arc(i % 2 ? 512 : 0, 0, r, 0, Math.PI * 2); g.stroke(); }
  g.direction = document.documentElement.dir as CanvasDirection;
  g.textAlign = 'center'; g.fillStyle = '#fff';
  g.font = "800 54px 'Peyda', sans-serif"; g.fillText(item.title, 256, 330);
  g.font = "400 28px 'Peyda', sans-serif"; g.fillStyle = 'rgb(255 255 255 / .75)';
  g.fillText([item.meta, section.dataset.placeholder].filter(Boolean).join(' · '), 256, 390);
  previews[i] = c;
  return new CanvasTexture(c);
}

const vertex = /* glsl */ `
  uniform float uRadius, uBend;
  varying vec2 vUv;
  varying float vDist;
  void main() {
    vUv = uv;
    float a = position.x / uRadius;
    vec3 p = vec3(sin(a) * uRadius, position.y + sin(uv.x * 3.14159) * uBend, cos(a) * uRadius);
    vec4 world = modelMatrix * vec4(p, 1.0);
    vDist = -(viewMatrix * world).z;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
const fragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uAspect, uImage;
  varying vec2 vUv;
  varying float vDist;
  void main() {
    vec2 uv = vUv;
    if (!gl_FrontFacing) uv.x = 1.0 - uv.x;
    // برش تصویر به نسبت کارت (object-fit: cover)
    float r = uAspect / uImage;
    uv = (uv - 0.5) * vec2(min(r, 1.0), min(1.0 / r, 1.0)) + 0.5;
    // گوشه‌های گرد
    vec2 q = abs((vUv - 0.5) * vec2(uAspect, 1.0)) - vec2(uAspect, 1.0) * 0.5 + 0.035;
    float corner = 1.0 - smoothstep(-0.004, 0.004, length(max(q, 0.0)) - 0.035);
    float alpha = corner * smoothstep(0.4, 2.6, vDist); // مات؛ فقط هنگام عبور از کنار دوربین محو می‌شود
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(texture2D(uMap, uv).rgb, alpha);
    #include <colorspace_fragment>
  }
`;

async function init() {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, apeProfile.maxDpr));
  await Promise.all([800, 400].map((w) => document.fonts.load(`${w} 54px Peyda`, 'آ A'))).catch(() => {});
  if (root.classList.contains('lab-done')) return renderer.dispose();

  const RADIUS = 9, COLS = 18, ROWS = 6; // ۱۰۸ کارت
  const step = (Math.PI * 2 * RADIUS) / 22; // اندازه‌ی کارت، مستقل از تعداد
  const width = step * 0.9, height = width * 1.25, rowStep = height * 1.15;
  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  const drum = new Group();
  scene.add(drum);

  const geometry = new PlaneGeometry(width, height, 20, 1);
  const bend = { value: 0 };
  const loader = new TextureLoader();
  const materials = items.map((item, i) => {
    const material = new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, transparent: true, side: DoubleSide,
      uniforms: {
        uMap: { value: null as Texture | null }, uRadius: { value: RADIUS }, uBend: bend,
        uAspect: { value: width / height }, uImage: { value: 0.8 },
      },
    });
    const ready = (texture: Texture) => {
      texture.colorSpace = SRGBColorSpace;
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      const img = texture.image as { width: number; height: number };
      material.uniforms.uImage.value = img.width / img.height;
      material.uniforms.uMap.value = texture;
    };
    if (item.image) loader.load(item.image, ready, undefined, () => ready(placeholder(item, i)));
    else ready(placeholder(item, i));
    return material;
  });

  const meshes: Mesh[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const index = (row * 3 + col) % items.length;
      const mesh = new Mesh(geometry, materials[index]);
      mesh.rotation.y = (col / COLS) * Math.PI * 2 + (row % 2) * (Math.PI / COLS);
      mesh.position.y = ((ROWS - 1) / 2 - row) * rowStep;
      mesh.frustumCulled = false; // رأس‌ها در شیدر جابه‌جا می‌شوند
      // مسیر هر کارت متفاوت است: دورتر یا نزدیک‌تر به محور، بالاتر یا پایین‌تر
      const seed = row * COLS + col + 1;
      const random = (n: number) => Math.abs(Math.sin(seed * n) * 43758.5453) % 1;
      const k = 0.72 + random(12.9898) * 0.4;
      mesh.scale.setScalar(k);
      mesh.userData = {
        index, k,
        angle: mesh.rotation.y + (random(4.1414) - 0.5) * (Math.PI / COLS),
        y: mesh.position.y + (random(78.233) - 0.5) * rowStep * 0.7,
        // هر ردیف با سرعت خودش می‌چرخد
        speed: [1, 0.72, 1.28, 0.86, 1.18, 0.64, 1.08][row % 7],
        phase: random(39.425) * Math.PI * 2,
      };
      meshes.push(mesh);
      drum.add(mesh);
    }
  }

  let baseZ = 0;
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // در صفحه باریک دوربین عقب می‌رود تا استوانه دیده شود
    // دوربین به اندازه‌ای نزدیک است که استوانه از اول تمام پهنای صفحه را بپوشاند
    const half = Math.atan(Math.tan((20 * Math.PI) / 180) * camera.aspect);
    baseZ = Math.min(RADIUS + 10, (RADIUS * 0.95) / Math.sin(half));
    camera.position.z = baseZ;
    camera.updateProjectionMatrix();
  }
  const sizeWatch = new ResizeObserver(resize);
  sizeWatch.observe(canvas);
  resize();

  let spin = 0, velocity = 0, shown = progress(), last = performance.now(), lastScroll = scrollY;
  let frameInterval = 1000 / apeProfile.maxFps, lastDraw = 0, lastHoverAt = 0;
  let drag: { x: number; y: number; px: number; moved: boolean } | null = null;
  const pointer = new Vector2();
  const ray = new Raycaster();
  const hit = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    // پایین صحنه زیر لایه‌ی آبی و عنوان است و خالی دیده می‌شود؛ کارت‌های پنهانِ آن‌جا باز نمی‌شوند
    if (e.clientY - box.top > box.height * 0.79 || !section.classList.contains('is-ready')) return;
    pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
    // کارت‌ها در شیدر خم می‌شوند؛ برخورد پرتو با استوانه‌ی هر کارت محاسبه و نزدیک‌ترین انتخاب می‌شود
    ray.setFromCamera(pointer, camera);
    if (shown > 0.62) return;
    const { origin: o, direction: d } = ray.ray;
    const a = d.x * d.x + d.z * d.z, b = 2 * (o.x * d.x + o.z * d.z);
    let found: Mesh | undefined;
    let nearest = Infinity;
    for (const m of meshes) {
      const radius = RADIUS * m.userData.k;
      const disc = b * b - 4 * a * (o.x * o.x + o.z * o.z - radius * radius);
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t >= nearest) continue;
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      const angle = Math.atan2(px, pz) - drum.rotation.y - m.rotation.y;
      const delta = Math.atan2(Math.sin(angle), Math.cos(angle));
      if (Math.abs(delta) * radius <= (width * m.userData.k) / 2 && Math.abs(py - drum.position.y - m.position.y) <= (height * m.userData.k) / 2) {
        found = m;
        nearest = t;
      }
    }
    return found;
  };
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, px: e.clientX, moved: false }; });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
      velocity = (e.clientX - drag.px) * 0.004;
      spin += velocity;
      drag.px = e.clientX;
    } else if (hoverPointer && performance.now() - lastHoverAt >= 1000 / apeProfile.pointerHz) {
      lastHoverAt = performance.now();
      canvas.style.cursor = hit(e) ? 'pointer' : 'grab';
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    const mesh = drag && !drag.moved ? hit(e) : undefined;
    drag = null;
    if (mesh) openItem(mesh.userData.index);
  });
  ['pointercancel', 'pointerleave'].forEach((n) => canvas.addEventListener(n, () => (drag = null)));

  function frame(now: number) {
    if (now - lastDraw < frameInterval) return;
    lastDraw = now;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    // سقف دارد تا پس از یک مکث کوتاه مرورگر، استوانه ناگهان نچرخد
    const scrolled = Math.max(-120, Math.min(120, scrollY - lastScroll));
    lastScroll = scrollY;
    if (!reduced) velocity += scrolled * 0.00012;
    velocity *= Math.pow(0.04, dt);
    if (!drag && !modal.open) spin += (reduced ? 0 : 0.09 * dt * apeProfile.motionScale) + velocity * dt * 8;
    const at = progress(); // یک بار خوانده می‌شود
    shown += (at - shown) * (reduced ? 1 : 1 - Math.pow(0.0006, dt));
    const turn = reduced ? 0 : clamp(shown / 0.7);
    const fly = reduced ? 0 : ease(clamp((shown - 0.6) / 0.36));
    drum.position.y = (turn * 2 - 1) * rowStep; // حرکت از پایین به بالا
    drum.rotation.y = spin + (reduced ? 0 : shown * Math.PI * 1.6);
    camera.position.z = baseZ + (-RADIUS - 2 - baseZ) * fly;
    const around = drum.rotation.y;
    for (const m of meshes) {
      const u = m.userData;
      m.rotation.y = u.angle + around * (u.speed - 1);
      m.position.y = u.y + (reduced ? 0 : Math.sin(now * 0.0006 + u.phase) * 0.28 * apeProfile.motionScale);
    }
    bend.value = reduced ? 0 : Math.max(-0.35, Math.min(0.35, velocity * 2.5 * apeProfile.motionScale));
    if (at < 0.985) renderer.render(scene, camera);
  }
  // پشت صفحه‌ی لودینگ چیزی دیده نمی‌شود؛ تا برداشته شدنش حلقه‌ی رندر اجرا نمی‌شود
  let onScreen = false;
  const run = () => {
    last = performance.now();
    lastScroll = scrollY;
    renderer.setAnimationLoop(onScreen && !document.hidden && !root.classList.contains('loading') ? frame : null);
  };
  window.addEventListener('ape:profilechange', (event) => {
    apeProfile = (event as CustomEvent<APEProfile>).detail;
    frameInterval = 1000 / apeProfile.maxFps;
    renderer.setPixelRatio(Math.min(devicePixelRatio, apeProfile.maxDpr));
    resize();
    run();
  });
  document.addEventListener('visibilitychange', run);
  const viewWatch = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    run();
  });
  viewWatch.observe(section);
  if (root.classList.contains('loading')) {
    const wait = new MutationObserver(() => {
      if (root.classList.contains('loading')) return;
      wait.disconnect();
      run();
    });
    wait.observe(root, { attributeFilter: ['class'] });
  }
  frame(performance.now()); // یک فریم آماده‌سازی، تا کارت‌ها پیش از کنار رفتن لودینگ ساخته شده باشند
  section.classList.add('is-ready');
  release = () => {
    viewWatch.disconnect();
    sizeWatch.disconnect();
    renderer.setAnimationLoop(null);
    materials.forEach((m) => { m.uniforms.uMap.value?.dispose(); m.dispose(); });
    geometry.dispose();
    drum.clear();
    meshes.length = 0;
    previews.length = 0;
    renderer.setSize(1, 1, false); // بافر تمام‌صفحه‌ی بوم کوچک می‌شود
    renderer.dispose();
  };
}

init().catch(() => {
  document.documentElement.classList.add('no-webgl');
  section.classList.add('no-webgl');
});
