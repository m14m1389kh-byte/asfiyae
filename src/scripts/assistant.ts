// رفتار پنجره‌ی دستیار اصفیاء. همه‌ی متن‌ها با textContent نوشته می‌شوند (بدون HTML).
import data from '../../data/assistant.json';
import { createMatcher } from '../utils/assistant-engine';

type Lang = 'fa' | 'en';
type Item = (typeof data.items)[number] & { link?: { path: string; label: Record<Lang, string> } };

export function start(host: HTMLElement) {
  const lang = host.dataset.lang as Lang;
  const items = data.items as Item[];
  const byId = new Map(items.map((i) => [i.id, i]));
  // هر دو زبان تطبیق داده می‌شوند؛ پاسخ به زبان صفحه است
  let knowledgeMode = false;
  let knowledgeItems: Item[] = [];
  let match = createMatcher(items.map((i) => ({ id: i.id, phrases: [i.q.fa, i.q.en, ...i.alt.fa, ...i.alt.en] })));
  const loadKnowledge = async () => {
    try {
      const response = await fetch('https://asfiyae-admin-api.m14m1389kh.workers.dev/api/assistant/knowledge', { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json() as { active?: boolean; markdown?: string };
      if (!payload.active || !payload.markdown) return;
      const sections = payload.markdown.split(/^##\s+/m).slice(1, 251);
      const parsed: Item[] = sections.map((section, index) => {
        const lines = section.trim().split(/\r?\n/);
        const question = (lines.shift() || '').trim();
        const answer = lines.join('\n').trim().slice(0, 6000).replace(/^\s*[-*]\s+/gm, '').replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1').replace(/\[(.*?)\]\((.*?)\)/g, '$1');
        return { id: 'knowledge-' + index, category: 'knowledge', q: { fa: question, en: question }, alt: { fa: [], en: [] }, a: { fa: answer, en: answer } } as Item;
      }).filter(item => item.q.fa.length > 2 && item.a.fa.length > 0);
      if (!parsed.length) return;
      knowledgeItems = parsed;
      knowledgeMode = true;
      match = createMatcher(parsed.map(item => ({ id: item.id, phrases: [item.q.fa, item.a.fa.slice(0, 1500), ...item.alt.fa] })));
    } catch {
      // If the knowledge endpoint is temporarily unavailable, retain the bundled assistant.
    }
  };
  const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');

  const $ = <T extends Element>(s: string) => host.querySelector<T>(s)!;
  const launch = $<HTMLButtonElement>('.as-launch');
  const panel = $<HTMLElement>('.as-panel');
  const log = $<HTMLElement>('.as-log');
  const form = $<HTMLFormElement>('.as-form');
  const input = form.querySelector('input')!;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') =>
    Object.assign(document.createElement(tag), { className, textContent: text });
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  // اسکرول نرم داخل پنجره (خود صفحه تکان نمی‌خورد)
  const scrollLog = (top: number) => log.scrollTo({ top, behavior: still.matches ? 'auto' : 'smooth' });
  const order = (node: HTMLElement, i: number) => node.style.setProperty('--i', String(i));

  function button(className: string, label: string, run: () => void) {
    const b = el('button', className, label);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }
  function questions(list: Item[]) {
    const box = el('div', 'as-chips');
    list.forEach((item, i) => {
      const b = button('as-chip btn btn-ghost', item.q[lang], () => ask(item.q[lang], item));
      order(b, i);
      box.append(b);
    });
    return box;
  }

  // هر دسته در یک کادر؛ با لمس عنوان، پرسش‌هایش نرم باز می‌شود
  function categories() {
    const menu = el('div', 'as-menu');
    const boxes: HTMLElement[] = [];
    data.categories.filter((c) => !('hidden' in c)).forEach((c, i) => {
      const box = el('div', 'as-cat');
      order(box, i);
      const head = button('as-cat-head btn btn-ghost', '', () => {
        const open = !box.classList.contains('is-expanded');
        boxes.forEach((other) => expand(other, other === box && open));
        // پس از باز و بسته شدن کادرها، کادر انتخاب‌شده در دید قرار می‌گیرد
        if (open) setTimeout(() => scrollLog(menu.offsetTop + box.offsetTop - 12), 520);
      });
      head.setAttribute('aria-expanded', 'false');
      head.append(el('span', '', c.title[lang]));
      head.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>');
      const body = el('div', 'as-cat-body');
      const inner = el('div', '');
      inner.append(questions(items.filter((item) => item.category === c.id)));
      body.append(inner);
      box.append(head, body);
      boxes.push(box);
      menu.append(box);
    });
    return menu;
  }
  function expand(box: HTMLElement, open: boolean) {
    box.classList.toggle('is-expanded', open);
    const head = box.querySelector('.as-cat-head')!;
    head.setAttribute('aria-expanded', String(open));
    head.classList.toggle('btn-ghost', !open); // کادر باز، مثل دکمه‌ی انتخاب‌شده‌ی سایت
  }

  function reply(text: string, link?: { path: string; label: Record<Lang, string> }, extra?: HTMLElement) {
    const msg = el('div', 'as-msg as-bot');
    msg.append(el('p', '', text));
    if (link) msg.append(Object.assign(el('a', 'as-link btn', link.label[lang]), { href: `${base}${lang}/${link.path}` }));
    return extra ? [msg, extra] : [msg];
  }

  function answer(text: string, known?: Item) {
    const found = known ? ({ type: 'answer', id: known.id } as const) : match(text);
    if (knowledgeMode) {
      if (found.type === 'answer') {
        const item = knowledgeItems.find((entry) => entry.id === found.id);
        return item ? reply(item.a[lang] || item.a.fa) : reply(lang === 'fa' ? 'پاسخ این پرسش در دانش بارگذاری‌شده پیدا نشد.' : 'I could not find this answer in the uploaded knowledge.');
      }
      if (found.type === 'suggest') {
        const suggestions = found.ids.map((id) => knowledgeItems.find((entry) => entry.id === id)).filter((item): item is Item => !!item);
        return reply(lang === 'fa' ? 'منظورتان کدام‌یک از این موارد است؟' : 'Which of these topics do you mean?', undefined, questions(suggestions));
      }
      return reply(lang === 'fa' ? 'برای این پرسش در فایل دانش بارگذاری‌شده پاسخ مرتبطی پیدا نکردم.' : 'I could not find a relevant answer in the uploaded knowledge.');
    }
    if (found.type === 'answer') {
      const item = byId.get(found.id)!;
      return reply(item.a[lang], item.link);
    } else if (found.type === 'suggest') {
      return reply(data.texts.maybe[lang], undefined, questions(found.ids.map((id) => byId.get(id)!)));
    } else return reply(data.texts.fallback[lang], data.fallbackLink, categories());
  }

  // نوشته‌ی کنار عکس نمایه بر اساس وضعیت
  const STATUS = {
    send: { fa: 'در حال ارسال سؤال…', en: 'Sending your question…' },
    think: { fa: 'در حال فکر کردن…', en: 'Thinking…' },
    reply: { fa: 'در حال ارسال پاسخ…', en: 'Sending the answer…' },
  };
  const status = $<HTMLElement>('.as-status');
  const idle = status.textContent!;
  let settle = 0;
  function setState(state?: keyof typeof STATUS) {
    clearTimeout(settle);
    host.dataset.state = state ?? 'idle';
    // عنصر تازه ساخته می‌شود تا انیمیشن ورود متن هر بار اجرا شود
    status.replaceChildren(el('span', '', state ? STATUS[state][lang] : idle));
  }
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  // پیام‌ها به ترتیب فرستاده می‌شوند
  let queue = Promise.resolve();

  // «…» و فکر کردن، سپس ارسال پاسخ؛ در مجموع `ms` میلی‌ثانیه
  async function respond(after: Element, make: () => HTMLElement[]) {
    setState('think');
    const dots = el('div', 'as-msg as-bot as-typing');
    dots.setAttribute('aria-label', lang === 'fa' ? 'در حال نوشتن' : 'Typing');
    dots.append(el('i', ''), el('i', ''), el('i', ''));
    after.after(dots);
    await wait(120);
    setState('reply');
    await wait(120);
    dots.replaceWith(...make());
    settle = window.setTimeout(setState, 500);
  }

  function ask(text: string, known?: Item) {
    const mine = el('div', 'as-msg as-me', text);
    log.append(mine);
    scrollLog(mine.offsetTop - 12);
    queue = queue.then(async () => {
      setState('send');
      const reading = respond(mine, () => answer(text, known));
      scrollLog(mine.offsetTop - 12);
      await reading;
      // پرسش کاربر بالای دید می‌ماند تا پاسخ از ابتدا خوانده شود
      scrollLog(mine.offsetTop - 12);
    });
  }

  let closing = 0;
  function toggle(open: boolean) {
    clearTimeout(closing);
    launch.setAttribute('aria-expanded', String(open));
    host.classList.toggle('is-open', open);
    panel.classList.toggle('is-closing', !open);
    if (open) panel.hidden = false;
    // پنهان شدن پس از پایان انیمیشن بسته شدن
    else closing = window.setTimeout(() => (panel.hidden = true), still.matches ? 0 : 300);
    // در گوشی صفحه‌کلید خودبه‌خود باز نمی‌شود
    if (open && matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
    else launch.focus({ preventScroll: true }); // بستن با همین دکمه‌ی شناور (یا Escape)
  }

  let ready = false;
  launch.addEventListener('click', () => ready && toggle(!host.classList.contains('is-open')));
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && host.classList.contains('is-open')) toggle(false);
  });
  const send = $<HTMLButtonElement>('.as-send');
  send.addEventListener('animationend', () => send.classList.remove('is-sending'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    send.classList.add('is-sending');
    ask(text);
  });

  // اولین پیام: خوشامد و معرفی ربات، و پس از آن موضوع‌ها
  const top = el('span', '');
  log.append(top);
  // Fetch optional published knowledge in the background; it never blocks opening or the first reply.
  void loadKnowledge();
  queue = respond(top, () => knowledgeMode
    ? reply(lang === 'fa' ? 'سلام. پرسش خود را درباره اطلاعات ثبت‌شده بپرسید.' : 'Hello. Ask a question about the published information.')
    : reply(data.texts.welcome[lang], undefined, categories())).then(() => top.remove());
  // پنجره پس از رسیدن شیوه‌نامه‌اش باز می‌شود
  // Styles and behavior are bundled with the page; the first click opens immediately.
  ready = true;
}
