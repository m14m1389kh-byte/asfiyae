import site from '../../data/site.json';
import social from '../../data/social-links.json';
import projects from '../../data/projects.json';
import categories from '../../data/categories.json';
import { asset, type Lang } from './i18n';

const hasRealProjects = !site.sample && (projects as any[]).some((p) =>
  p.slug && p.title && p.isSample !== true && p.sample !== true && p.status !== 'sample'
);
const hasSocialLinks = social.some((s) => Boolean(s.url));

export const brand = (lang: Lang) => (lang === 'fa' ? `${site.tagline.fa} ${site.name.fa}` : `${site.name.en} ${site.tagline.en}`);

// توضیحات از محتوای واقعی سایت؛ هر صفحه متن خودش را دارد
export const pages: Record<string, { index: boolean; title?: Record<Lang, string>; description: Record<Lang, string> }> = {
  '': {
    index: true,
    title: { fa: 'گروه رسانه‌ای اصفیاء | ویدیو، پوستر و ویدیو هوش مصنوعی', en: 'ASFIYAE Media Group | Video, Posters and AI Video' },
    description: {
      fa: 'گروه رسانه‌ای اصفیاء در سه دسته کار می‌کند: ویدیو، پوستر و ویدیو هوش مصنوعی؛ ویدیوها در سایز عمودی و افقی.',
      en: 'ASFIYAE Media Group works in three areas: video, posters and AI video, with videos in vertical and horizontal formats.',
    },
  },
  about: {
    index: true,
    description: {
      fa: 'آشنایی با گروه رسانه‌ای اصفیاء: فعالیت از ۱ مهر ۱۴۰۵، حوزه‌های کاری و روش همکاری.',
      en: 'About ASFIYAE Media Group: active since 23 September 2026, what we do and how we work.',
    },
  },
  works: {
    index: hasRealProjects,
    description: {
      fa: 'نمونه‌کارهای گروه رسانه‌ای اصفیاء در دسته‌های ویدیو، پوستر و ویدیو هوش مصنوعی، سایز عمودی و افقی.',
      en: 'Portfolio of ASFIYAE Media Group: video, poster and AI video work in vertical and horizontal formats.',
    },
  },
  order: {\n    index: true,\n    title: { fa: 'ثبت سفارش پروژه | گروه رسانه‌ای اصفیاء', en: 'Order a Project | ASFIYAE Media Group' },\n    description: {\n      fa: 'ثبت سفارش طراحی پوستر، تدوین و ویدئوی هوش مصنوعی در گروه رسانه‌ای اصفیاء؛ انتخاب سایز پوستر، قالب عمودی و افقی، بودجه و زمان تحویل.',\n      en: 'Request poster design, video editing or AI video from ASFIYAE Media Group. Choose poster dimensions, vertical or horizontal video format, budget and delivery date.',\n    },\n  },\n  contact: {
    index: !site.sample,
    description: {
      fa: 'راه‌های ارتباط با گروه رسانه‌ای اصفیاء برای سفارش ویدیو، پوستر و ویدیو هوش مصنوعی.',
      en: 'Get in touch with ASFIYAE Media Group to order video, poster or AI video work.',
    },
  },
  social: {
    index: hasSocialLinks,
    description: {
      fa: 'کانال‌ها و صفحه‌های گروه رسانه‌ای اصفیاء در ایتا، تلگرام، اینستاگرام، روبیکا و آپارات.',
      en: 'ASFIYAE Media Group channels on Eitaa, Telegram, Instagram, Rubika and Aparat.',
    },
  },
  // صفحه‌های شخصی، خالی یا خطا ایندکس نمی‌شوند
  backstage: { index: false, description: { fa: 'بخش پشت صحنه‌ی گروه رسانه‌ای اصفیاء به‌زودی ساخته می‌شود.', en: 'The ASFIYAE behind-the-scenes section is coming soon.' } },
  favorites: { index: false, description: { fa: 'آثاری که در همین مرورگر نشان کرده‌اید.', en: 'Works you saved in this browser.' } },
  '404': { index: false, description: { fa: 'این صفحه در دسترس نیست.', en: 'This page is not available.' } },
};

// فقط آثار واقعی (دارای slug و عنوان) صفحه‌ی مستقل می‌گیرند
export const realProjects = (projects as any[])
  .filter((p) => p.slug && p.title)
  .map((p) => {
    const category = categories.find((c) => c.id === p.category);
    const orientation = category?.children.find((s) => s.id === p.orientation);
    const text = (lang: Lang) => {
      const title = p.title?.[lang] || p.title?.fa || p.title?.en || p.slug;
      const description = p.description?.[lang] ?? p.description;
      const kind = [category?.title[lang], orientation?.title[lang]].filter(Boolean).join('، ');
      return { title: String(title), description: String(description || `${title} — ${kind}، ${brand(lang)}`), category: category?.title[lang] ?? '' };
    };
    return { ...p, slug: String(p.slug), cover: p.cover ? asset(p.cover) : '', text };
  });

export const socialUrls = social.map((s) => s.url).filter(Boolean);
