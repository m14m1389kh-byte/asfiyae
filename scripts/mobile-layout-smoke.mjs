import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:4321';
const basePath = new URL(process.env.BASE_PATH || '/', 'http://localhost').pathname;
const pageUrl = (path) => origin + basePath + path.replace(/^\/+/, '');
const outDir = 'artifacts/mobile-layout-review';
await fs.mkdir(outDir, { recursive: true });

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1'], {
  stdio: 'ignore',
  shell: process.platform === 'win32',
});
let browser;

async function waitForPreview() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(pageUrl('/fa/'));
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Astro preview did not start at ' + origin);
}

async function inspectPage(path, width) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const response = await page.goto(pageUrl(path), { waitUntil: 'domcontentloaded', timeout: 30000 });
  assert(response && response.ok(), path + ' returned HTTP ' + (response?.status() ?? 'no response'));
  try {
    await page.waitForFunction(() => !document.documentElement.classList.contains('loading'), null, { timeout: 25000 });
  } catch (error) {
    throw new Error(path + ' remained in loading state. Browser errors: ' + pageErrors.join(' | ') + '. ' + String(error));
  }
  // Font loading must not hold the entire responsive smoke suite indefinitely if a font host stalls.
  await page.evaluate(async () => Promise.race([
    document.fonts.ready.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 8000)),
  ]));
  if (path === '/fa/' || path === '/en/') {
    assert(['float-only-pending', 'float-only', 'float-only-fallback'].includes(
      await page.locator('.team-logo').getAttribute('data-logo-motion') || ''
    ), path + ' mobile logo must declare its pointer-free mode');
    // Fully initialize WebGL once on a representative mobile viewport; other viewports only
    // need to verify layout and the explicit no-pointer mode, avoiding repeated software-WebGL builds.
    if (path === '/fa/' && width === 390) {
      await page.waitForFunction(() => {
        const host = document.querySelector('.team-logo');
        return host?.classList.contains('ready') || Boolean(host?.dataset.logoMotion?.endsWith('fallback'));
      }, null, { timeout: 45000 });
    }
  }

  const layout = await page.evaluate(() => {
    const width = window.innerWidth;
    const root = document.documentElement;
    const lab = document.querySelector('.lab');
    const logo = document.querySelector('.team-logo');
    const logoImage = logo?.querySelector('img');
    const logoCanvas = logo?.querySelector('canvas');
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
    };
    const clipped = [...document.querySelectorAll(
      '.logo-text, .team-text p, .team-text .btn, .pf-head h1, .pf-title, .pf-section .pf-sub, .pf-tabs button, .contact-page h1, .contact-page > p, .contact-card dd, .sp-grid h2, .sp-grid p, .ftr h2, .cta-band strong'
    )].filter((element) => visible(element) && element.scrollWidth > element.clientWidth + 3)
      .slice(0, 20)
      .map((element) => ({
        selector: element.tagName.toLowerCase() + (element.className ? '.' + String(element.className).trim().replace(/\s+/g, '.') : ''),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
    const outside = [...document.querySelectorAll('a, button, input, select, textarea')]
      .filter((element) => visible(element) && !element.matches('.skip'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left < -1 || rect.right > width + 1;
      })
      .slice(0, 20)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: (element.textContent || '').trim().slice(0, 50),
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
      }));
    const wrapperGutters = [...document.querySelectorAll('main .wrap')]
      .filter(visible)
      .map((element) => {
        const style = getComputedStyle(element);
        return {
          start: parseFloat(style.paddingInlineStart),
          end: parseFloat(style.paddingInlineEnd),
        };
      });
    const team = document.querySelector('main .team');
    const teamRect = team && visible(team) ? team.getBoundingClientRect() : null;
    const contactPage = document.querySelector('main .contact-page');
    const contactStyle = contactPage && visible(contactPage) ? getComputedStyle(contactPage) : null;
    const contentBoxes = [...document.querySelectorAll(
      'main .ab-card, main .soc-card, main .contact-card, main .pf-card, main .ab-cta'
    )].filter(visible).map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    });
    const assistantRect = document.querySelector('.as-launch')?.getBoundingClientRect();
    const assistant = assistantRect ? {
      width: assistantRect.width,
      height: assistantRect.height,
      edgeClearance: Math.min(assistantRect.left, width - assistantRect.right),
      bottomClearance: window.innerHeight - assistantRect.bottom,
    } : null;
    return {
      width,
      scrollWidth: root.scrollWidth,
      mobileLite: root.classList.contains('mobile-lite'),
      introOverlay: root.classList.contains('intro'),
      labDisplay: lab ? getComputedStyle(lab).display : 'not-present',
      logoImageDisplay: logoImage ? getComputedStyle(logoImage).display : 'not-present',
      logoCanvasDisplay: logoCanvas ? getComputedStyle(logoCanvas).display : 'not-present',
      logoMotion: logo?.dataset.logoMotion || '',
      logoReady: Boolean(logo?.classList.contains('ready')),
      backdropAnimation: getComputedStyle(document.querySelector('.net-glow'), '::before').animationName,
      logoShadowAnimation: logo ? getComputedStyle(logo, '::after').animationName : 'not-present',
      logoShadowDuration: logo ? getComputedStyle(logo, '::after').animationDuration : 'not-present',
      assistantIdleAnimation: getComputedStyle(document.querySelector('.as-launch')).animationName,
      assistantTransform: (() => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.as-launch')).transform);
        return { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f };
      })(),
      assistant,
      wrapperGutters,
      teamEdges: teamRect ? { left: teamRect.left, right: width - teamRect.right } : null,
      contactGutters: contactStyle ? {
        start: parseFloat(contactStyle.paddingInlineStart),
        end: parseFloat(contactStyle.paddingInlineEnd),
      } : null,
      contentBoxes,
      clipped,
      outside,
    };
  });

  assert.equal(layout.mobileLite, true, path + ' did not activate mobile-lite mode');
  assert.equal(layout.introOverlay, false, path + ' kept the skipped desktop intro overlay active');
  assert(layout.scrollWidth <= width + 1, path + ' has horizontal page overflow: ' + JSON.stringify(layout));
  assert.deepEqual(layout.outside, [], path + ' has interactive controls outside viewport: ' + JSON.stringify(layout.outside));
  assert.deepEqual(layout.clipped, [], path + ' has clipped text: ' + JSON.stringify(layout.clipped));
  assert(layout.wrapperGutters.every((item) => item.start >= 15 && item.end >= 15), path + ' has a main content wrapper closer than 15px to the viewport edge: ' + JSON.stringify(layout.wrapperGutters));
  assert(!layout.teamEdges || (layout.teamEdges.left >= 15 && layout.teamEdges.right >= 15), path + ' team section lacks safe side margins: ' + JSON.stringify(layout.teamEdges));
  assert(!layout.contactGutters || (layout.contactGutters.start >= 15 && layout.contactGutters.end >= 15), path + ' contact page lacks safe side padding: ' + JSON.stringify(layout.contactGutters));
  assert(layout.contentBoxes.every((item) => item.left >= 15 && item.right >= 15), path + ' a content card sits too close to the viewport edge: ' + JSON.stringify(layout.contentBoxes));
  assert(layout.assistant && layout.assistant.width >= 60 && layout.assistant.height >= 60, path + ' assistant button is too small: ' + JSON.stringify(layout.assistant));
  assert(
    Math.abs(layout.assistantTransform.a - 1) < 0.001 && Math.abs(layout.assistantTransform.d - 1) < 0.001 &&
    Math.abs(layout.assistantTransform.b) < 0.001 && Math.abs(layout.assistantTransform.c) < 0.001 &&
    Math.abs(layout.assistantTransform.e) < 0.001 && Math.abs(layout.assistantTransform.f) < 0.001,
    path + ' assistant button is still scaled or transformed after mobile loading: ' + JSON.stringify(layout.assistantTransform),
  );
  assert(layout.assistant.edgeClearance >= 15 && layout.assistant.bottomClearance >= 15, path + ' assistant button violates mobile safe-area spacing: ' + JSON.stringify(layout.assistant));

  if (path === '/fa/' || path === '/en/') {
    assert.equal(layout.labDisplay, 'none', path + ' still displays the rotating intro gallery');
    assert.notEqual(layout.logoCanvasDisplay, 'none', path + ' does not render the 3D logo canvas');
    assert(['float-only', 'float-only-fallback', 'float-only-pending'].includes(layout.logoMotion), path + ' logo must not react to pointer input');
    if (layout.logoReady) assert.equal(layout.logoMotion, 'float-only', path + ' 3D model is not in float-only mode');
    if (layout.logoReady) assert.equal(layout.logoImageDisplay, 'none', path + ' still shows the fallback image over the 3D logo');
    else assert.notEqual(layout.logoImageDisplay, 'none', path + ' lost the static fallback image');
    assert.equal(layout.backdropAnimation, 'none', path + ' still animates the pointer-reactive backdrop');
    assert.equal(layout.logoShadowAnimation, 'team-shadow-mobile', path + ' does not synchronize the mobile logo shadow');
    assert.equal(layout.logoShadowDuration, '6.283s', path + ' logo shadow is not synchronized to the float period');
    assert.equal(layout.assistantIdleAnimation, 'none', path + ' still animates the decorative assistant button');
    await page.screenshot({
      path: `${outDir}/home-${path.includes('/fa/') ? 'fa' : 'en'}-${width}.png`,
      fullPage: false, timeout: 30000,
    });
  }

  if (path === '/fa/' && width === 390) {
    await page.locator('button[data-open="drawer"]').click();
    assert.equal(await page.locator('#drawer').evaluate((element) => element.open), true, 'mobile menu did not open');
    await page.locator('#drawer [data-close]').click();
    await page.locator('.search-trigger').click();
    assert.equal(await page.locator('#search').evaluate((element) => element.open), true, 'mobile search did not open');
    await page.locator('#search [data-close]').click();

    const theme = await page.locator('html').getAttribute('data-theme');
    await page.locator('[data-theme-toggle]').click();
    assert.notEqual(await page.locator('html').getAttribute('data-theme'), theme, 'theme toggle did not change theme');
    await page.locator('[data-theme-toggle]').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme, 'theme toggle did not restore theme');

    const favorite = page.locator('.pf-fav').first();
    if (await favorite.count()) {
      await favorite.click();
      assert.equal(await favorite.getAttribute('aria-pressed'), 'true', 'favorite button did not save the item');
      await favorite.click();
      assert.equal(await favorite.getAttribute('aria-pressed'), 'false', 'favorite button did not remove the item');
    } else {
      assert.equal(await page.locator('.pf-empty').isVisible(), true, 'empty portfolio should show its no-works state');
    }

    await page.locator('.as-launch').click();
    await page.waitForFunction(() => {
      const panel = document.querySelector('.as-panel');
      return panel && !panel.hidden;
    }, null, { timeout: 15000 });
    assert.equal(await page.locator('.as-launch').getAttribute('aria-expanded'), 'true', 'assistant did not open');
    await page.locator('.as-launch').click();
    await page.waitForFunction(() => document.querySelector('.as-panel')?.hidden, null, { timeout: 5000 });
  }

  if (path.endsWith('/works/')) {
    await page.locator('[data-cat]').first().click();
    assert.equal(await page.locator('[data-cat]').first().getAttribute('aria-pressed'), 'true', path + ' filter did not respond to tap');
    const work = page.locator('.pf-open').first();
    if (await work.count()) {
      await work.click();
      assert.equal(await page.locator('.pf-viewer').evaluate((element) => element.open), true, path + ' portfolio viewer did not open on touch');
      await page.locator('[data-pf-close]').click();
    } else {
      assert.equal(await page.locator('.pf-empty').isVisible(), true, path + ' empty portfolio should show its no-works state');
    }
  }

  if (pageErrors.length) throw new Error(path + ' page errors: ' + pageErrors.join(' | '));
  await page.close();
  return layout;
}

try {
  await waitForPreview();
  assert(process.env.CHROME_PATH, 'CHROME_PATH was not set by the workflow');
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  const report = [];
  const routesAt390 = [
    '/fa/', '/en/',
    '/fa/works/', '/en/works/',
    '/fa/about/', '/en/about/',
    '/fa/contact/', '/en/contact/',
    '/fa/social/', '/en/social/',
    '/fa/favorites/', '/en/favorites/',
  ];
  for (const path of routesAt390) report.push({ path, ...(await inspectPage(path, 390)) });

  for (const path of ['/fa/', '/en/', '/fa/works/', '/en/works/', '/fa/contact/']) {
    for (const width of [320, 360, 430]) report.push({ path, ...(await inspectPage(path, width)) });
  }

  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const desktopErrors = [];
  desktop.on('pageerror', (error) => desktopErrors.push(error.message));
  await desktop.goto(pageUrl('/fa/'), { waitUntil: 'domcontentloaded', timeout: 30000 });
  // The desktop intro controller owns the loading state until the user enters the site.
  // Verify that its Three.js scene initializes behind the overlay without waiting for lab-done.
  await desktop.waitForFunction(() => {
    const lab = document.querySelector('.lab');
    return lab?.classList.contains('is-ready') || lab?.classList.contains('no-webgl');
  }, null, { timeout: 45000 });
  const desktopState = await desktop.evaluate(() => ({
    mobileLite: document.documentElement.classList.contains('mobile-lite'),
    labDisplay: getComputedStyle(document.querySelector('.lab')).display,
    labReady: document.querySelector('.lab')?.classList.contains('is-ready') ?? false,
    labFallback: document.querySelector('.lab')?.classList.contains('no-webgl') ?? false,
  }));
  assert.equal(desktopState.mobileLite, false, 'desktop unexpectedly entered mobile-lite mode');
  assert.notEqual(desktopState.labDisplay, 'none', 'desktop rotating intro was hidden');
  assert(desktopState.labReady || desktopState.labFallback, 'desktop 3D gallery did not initialize or fall back');
  assert.deepEqual(desktopErrors, [], 'desktop page errors: ' + desktopErrors.join(' | '));
  await desktop.close();

  await fs.writeFile(outDir + '/summary.json', JSON.stringify({ mobile: report, desktop: desktopState }, null, 2));
  process.stdout.write(JSON.stringify({ testedPages: report.length, desktop: desktopState, screenshots: outDir }, null, 2) + '\n');
} finally {
  if (browser) await browser.close();
  preview.kill('SIGTERM');
}
