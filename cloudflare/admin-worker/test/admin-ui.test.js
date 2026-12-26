import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const root = new URL("../../../", import.meta.url);
const adminHtml = readFileSync(new URL("public/admin/index.html", root), "utf8");
const cspGenerator = readFileSync(new URL("scripts/generate-csp.mjs", root), "utf8");
const orderForm = readFileSync(new URL("src/components/OrderForm.astro", root), "utf8");

test("all admin inline JavaScript parses without executing browser code", () => {
  const scripts = adminHtml.split("<script>").slice(1).map((part) => part.split("</script>")[0]);
  assert.ok(scripts.length > 0, "admin inline script should exist");
  for (const [index, script] of scripts.entries()) {
    assert.doesNotThrow(() => new Script(script, { filename: "public/admin/index.html#" + index }));
  }
});

test("GitHub Pages admin policy is generated as a restrictive CSP meta tag", () => {
  assert.match(cspGenerator, /script-src-attr 'none'/);
  assert.match(cspGenerator, /frame-src 'none'/);
  assert.match(cspGenerator, /connect-src 'self' https:\/\/asfiyae-admin-api\.m14m1389kh\.workers\.dev/);
  assert.match(cspGenerator, /Cache-Control.*no-store, no-cache, must-revalidate/);
  assert.match(cspGenerator, /meta CSP cannot enforce frame-ancestors or HTTP response headers/);
  assert.match(adminHtml, /window\.top !== window\.self/, "admin page should include a frame-busting fallback");
});

test("admin login uses allowlisted email and personal passwords without OTP UI", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(adminHtml, /id="adminEmail"/);
  assert.match(adminHtml, /id="newPersonalPassword"/);
  assert.match(adminHtml, /id="personalPassword"/);
  assert.doesNotMatch(adminHtml, /otpField|mfaSetup|one-time-code/);
  assert.match(worker, /path === "\/api\/admins"/);
  assert.match(worker, /path === "\/api\/login"/);
  assert.match(worker, /path === "\/api\/me"/);
  assert.match(adminHtml, /function can\(permission\)/);
  for (const permission of ["content:read","content:create","content:update","content:delete","media:upload","media:delete","security:read","security:unblock","sessions:read","sessions:revoke","assistant:knowledge","site:theme"]) {
    assert.ok(worker.includes(permission), "Worker should enforce " + permission);
  }
  assert.match(worker, /validPersonalPassword/);
  assert.match(worker, /content:create/);
  assert.match(worker, /media:upload/);
  assert.match(worker, /sessions:revoke/);
  assert.match(worker, /primary_admin_protected/);
  assert.doesNotMatch(worker.slice(worker.indexOf('if (path === "/api/login"'), worker.indexOf('if (path === "/api/session"')), /verifyLoginMfa/);
});

test("admin login exposes password visibility and knowledge management controls", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(adminHtml, /data-toggle-password="password"/);
  assert.match(adminHtml, /data-toggle-password="personalPassword"/);
  assert.match(adminHtml, /data-toggle-password="newPersonalPassword"/);
  assert.match(adminHtml, /data-toggle-password="confirmPersonalPassword"/);
  assert.match(adminHtml, /data-open-admin/);
  assert.match(adminHtml, /id="adminModal"/);
  assert.match(adminHtml, /id="adminModalPermissions"/);
  assert.match(adminHtml, /PERMISSION_GROUPS/);
  assert.match(adminHtml, /selectedPermissions\("adminModalPermissions"\)/);
  assert.match(adminHtml, /data-view="assistant"/);
  assert.match(adminHtml, /accept="\.md,text\/markdown,text\/plain"/);
  assert.match(worker, /path === "\/api\/assistant\/knowledge"/);
  assert.match(worker, /assistant:knowledge/);
  assert.match(worker, /invalid_knowledge_file/);
  assert.match(worker, /permitted\("assistant:knowledge"\)/);
  assert.match(worker, /path === "\/api\/site\/theme"/);
  assert.match(worker, /permitted\("site:theme"\)/);
  assert.match(adminHtml, /data-view="theme"/);
  assert.match(adminHtml, /data-theme-color/);
  assert.match(adminHtml, /assistant:knowledge/);
  assert.match(adminHtml, /site:theme/);
  assert.match(adminHtml, /selected=PERMISSIONS\.filter\(p=>p!=="assistant:knowledge"&&p!=="site:theme"&&p!=="orders:read"&&p!=="orders:update"&&p!=="orders:delete"\)/, "elevated and customer-order permissions should be opt-in when adding an administrator");
  assert.match(adminHtml, /loadTheme\(\)/);
  assert.match(adminHtml, /saveTheme\(\)/);
  assert.match(worker, /cleanSiteTheme/);
});
test("theme reset publishes defaults and admin navigation is grouped into cards", () => {
  assert.match(adminHtml, /await saveTheme\(THEME_DEFAULTS,/);
  assert.match(adminHtml, /class="admin-layout"/);
  assert.match(adminHtml, /class="sidebar"/);
  assert.match(adminHtml, /class="security-subcard"/);
  assert.match(adminHtml, /fetch\(API\+"\/api\/site\/theme"/);
  assert.match(adminHtml, /applyAdminSiteAccent\(\)/);
  assert.match(adminHtml, /id="projectsView" class="panel"/);
});

test("public theme updates repaint the 3D logo and its shadow", () => {
  const base = readFileSync(new URL("src/layouts/Base.astro", root), "utf8");
  const logo = readFileSync(new URL("src/scripts/logo3d.ts", root), "utf8");
  const styles = readFileSync(new URL("src/styles/global.css", root), "utf8");
  assert.match(base, /asfiyae:themechange/);
  assert.match(logo, /asfiyae:themechange/);
  assert.match(base, /--asfiyae-logo-filter/);
  assert.match(styles, /\.logo-img, \.team-logo img \{ filter: var\(--asfiyae-logo-filter, none\); \}/);
  assert.match(logo, /side\.color\.set\(hover\)/);
  assert.match(logo, /gradient\.addColorStop\(0\.5, primary\)/);
  assert.match(styles, /color-mix\(in srgb, var\(--primary\) 38%, transparent\)/);
});


test("admin security cards, nested portfolio navigation and contextual stats are consistent", () => {
  assert.match(adminHtml, /\$\("adminList"\)\.className="admin-card-grid"/);
  assert.match(adminHtml, /function openAdminModal\(item\)/);
  assert.match(adminHtml, /class="permission-group"/);
  assert.match(adminHtml, /id="portfolioSubnav"/);
  assert.match(adminHtml, /data-portfolio-toggle/);
  assert.match(adminHtml, /portfolioToggle\.onclick=\(\)=>\{setView\("projects"\)/);
  assert.match(adminHtml, /id="statsPanel" class="stats"/);
  assert.match(adminHtml, /view!=="projects"/);
  assert.doesNotMatch(adminHtml, /msg\(\$\("appMessage"\),"هشدار امنیتی:/, "normal login events must not be shown as security warnings");
  assert.doesNotMatch(adminHtml, /if\(events\.length\)\{const latest=events\[0\]/);
});

test("portfolio creation and deletion use conflict-safe atomic updates without an edit UI", () => {
  assert.match(adminHtml, /baseProjects:projects/);
  assert.match(adminHtml, /project_conflict/);
  assert.doesNotMatch(adminHtml, /data-edit|function editPortfolio|editingProject/);
});

test("portfolio cards use a non-empty localized title for image alt text", () => {
  const portfolio = readFileSync(new URL("src/components/Portfolio.astro", root), "utf8");
  assert.match(portfolio, /const pick = \(v: any\) => v\?\.\[lang\] \|\| v\?\.fa \|\| v\?\.en \|\| v \|\| ''/);
  assert.match(portfolio, /alt=\{w\.title\}/);
});

test("homepage rotating gallery refreshes every changed project and image", () => {
  const gallery = readFileSync(new URL("src/components/LabGallery.astro", root), "utf8");
  const controller = readFileSync(new URL("src/scripts/lab.ts", root), "utf8");
  const verifier = readFileSync(new URL("scripts/verify-pages-portfolio.mjs", root), "utf8");
  assert.match(gallery, /createHash\(['"]sha256['"]\)/);
  assert.match(gallery, /galleryHash\.update\(readFileSync\(coverPath\)\)/);
  assert.match(gallery, /image: \x60\$\{asset\(p\.cover\)\}\?v=\$\{galleryVersion\}\x60/);
  assert.match(gallery, /data-version=\{galleryVersion\}/);
  assert.match(gallery, /p\.isSample !== true/);
  assert.match(gallery, /p\.sample !== true/);
  assert.match(controller, /section\.dataset\.version/);
  assert.match(controller, /galleryRandom\(\)/);
  assert.match(controller, /undefined, \(\) => ready\(placeholder\(item, i\)\)/);
  assert.match(verifier, /class="lab-data"/);
  assert.match(verifier, /rotating gallery is missing project IDs/);
  assert.match(verifier, /searchParams\.get\("v"\)/);
  assert.match(verifier, /versioned rotating gallery image unavailable/);
});

test("portfolio detail pages fall back to a non-empty title when one locale is blank", () => {
  const seo = readFileSync(new URL("src/utils/seo.ts", root), "utf8");
  assert.match(seo, /p\.title\?\.\[lang\] \|\| p\.title\?\.fa \|\| p\.title\?\.en \|\| p\.slug/);
});

test("portfolio creation remains add-only and refreshes after a conflict", () => {
  assert.ok(adminHtml.includes("const p={id:slug,slug,category:categoryValue"));
  assert.ok(adminHtml.includes('if(err.message==="project_conflict")await load()'));
  assert.doesNotMatch(adminHtml, /data-edit|editPortfolio|editingProject/);
});

test("portfolio mutations use one atomic Git commit and expose real Pages deployment status", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /api\/portfolio\/transaction/);
  assert.match(worker, /api\/publish-status/);
  assert.match(worker, /createPortfolioCommit\(\{ owner: env\.GITHUB_OWNER, repo: env\.GITHUB_REPO/);
  assert.match(worker, /github_ref_conflict/);
  assert.match(worker, /actions\/workflows\/pages.yml\/runs/);
  assert.match(worker, /ASFIYAE_PORTFOLIO_AUDIT_WRITE_FAILED/);
  assert.match(worker, /atomic_transaction_required/);
  assert.match(adminHtml, /api\/portfolio\/transaction/);
  assert.match(adminHtml, /monitorPublication\(result.commitSha\)/);
  assert.match(adminHtml, /function submitPortfolioTransaction\(payload\)/);
  assert.match(adminHtml, /portfolio_queued/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS portfolio_queue/);
  assert.match(worker, /claimPortfolio\(requestId/);
  assert.match(worker, /releasePortfolio\(requestId\)/);
  assert.match(worker, /releasePortfolioByCommit\(sha\)/);
  assert.match(worker, /replacePortfolioCommit\(sha, state\.supersededBy/);
  assert.doesNotMatch(worker, /touchPortfolio/, "read-only status polling must not mutate queued requests");
  assert.match(worker, /getPortfolioPublishState\(env, sha\)/);
  assert.match(worker, /else if \(state\.state === "published"\)/);
  assert.doesNotMatch(worker, /state\.state === "published" \|\| state\.state === "failed"/, "failed Pages runs must not release the queue");
  assert.doesNotMatch(worker, /previousState\.state === "published" \|\| previousState\.state === "failed"/, "queued requests must not release a failed deployment");
  assert.match(adminHtml, /while\(true\)\{[\s\S]*?state\.state==="failed"[\s\S]*?continue;/, "the owner keeps monitoring a failed deployment while the queue stays paused");
  assert.doesNotMatch(adminHtml, /api\/upload/);
  assert.doesNotMatch(adminHtml, /api\/projects.*method:"PUT"/);
  assert.doesNotMatch(adminHtml, /api\/media\?path=/);
});


test("assistant is initialized with the page and never blocks on its knowledge fetch", () => {
  const component = readFileSync(new URL("src/components/Assistant.astro", root), "utf8");
  const script = readFileSync(new URL("src/scripts/assistant.ts", root), "utf8");
  const styles = readFileSync(new URL("src/styles/assistant.css", root), "utf8");
  assert.match(component, /import '\.\.\/styles\/assistant\.css'/);
  assert.match(component, /import \{ start \} from '\.\.\/scripts\/assistant'/);
  assert.doesNotMatch(component, /import\('\.\.\/scripts\/assistant'\)/);
  assert.match(script, /void loadKnowledge\(\)/);
  assert.doesNotMatch(script, /document\.head\.append\(css\)|loadKnowledge\(\)\.then/);
  assert.match(styles, /@keyframes as-open \{ from \{ opacity: 0; transform: translateY\(8px\) scale\(\.985\)/);
});

test("global controls use short press feedback without elastic scaling or hover lift", () => {
  const styles = readFileSync(new URL("src/styles/global.css", root), "utf8");
  assert.match(styles, /transform: scale\(\.985\)/);
  assert.doesNotMatch(styles, /scale: 1\.0105 \.985|scale: 1\.003 \.9925|translate 3\.3s var\(--springy\)/);
  assert.match(styles, /\.pf-open:hover img \{ transform: none !important; box-shadow: none !important; \}/);
});

test("admin startup tolerates browser storage being unavailable", () => {
  assert.match(adminHtml, /function storageGet\(area,key\)\{try\{return window\[area\]\.getItem\(key\)\}catch\{return null\}\}/);
  assert.match(adminHtml, /function storageSet\(area,key,value\)\{try\{window\[area\]\.setItem\(key,value\);return true\}catch\{return false\}\}/);
  assert.match(adminHtml, /function storageRemove\(area,key\)\{try\{window\[area\]\.removeItem\(key\);return true\}catch\{return false\}\}/);
  assert.doesNotMatch(adminHtml, /(?:sessionStorage|localStorage)\.(?:getItem|setItem|removeItem)\(/);
  assert.match(adminHtml, /addEventListener\("submit",async e=>\{e\.preventDefault\(\)/);
});


test("portfolio publication audit records the responsible administrator and affected project slugs", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /recordSecurityEvent\(env, "portfolio_transaction_committed", ip, \{[\s\S]*?adminEmail: admin\.email,[\s\S]*?addedSlugs: actual\.added,[\s\S]*?updatedSlugs: actual\.changed,[\s\S]*?removedSlugs: actual\.removed,[\s\S]*?mediaSlug: image \? image\.slug : null/);
});

test("the established administrator login stages remain unchanged and contain no OTP step", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const login = worker.slice(worker.indexOf('if (path === "/api/login"'), worker.indexOf('if (path === "/api/session"'));
  assert.match(login, /data\.username/);
  assert.match(login, /data\.password/);
  assert.match(login, /data\.email/);
  assert.match(login, /data\.personalPassword/);
  assert.doesNotMatch(login, /verifyLoginMfa|data\.otp|one-time-code/);
  const crypto = readFileSync(new URL("../src/security-crypto.js", import.meta.url), "utf8");
  assert.match(crypto, /const PASSWORD_ITERATIONS = 100000/);
});


test("GitHub Actions are pinned to immutable commits and malware scans block Pages deployment", () => {
  const securityWorkflow = readFileSync(new URL("../../../.github/workflows/security.yml", import.meta.url), "utf8");
  const pagesWorkflow = readFileSync(new URL("../../../.github/workflows/pages.yml", import.meta.url), "utf8");
  for (const workflow of [securityWorkflow, pagesWorkflow]) {
    const refs = [...workflow.matchAll(/^\s+uses:\s+[^@\s]+@([^\s#]+)/gm)].map(match => match[1]);
    assert.ok(refs.length > 0);
    assert.ok(refs.every(ref => /^[a-f0-9]{40}$/.test(ref)), "all GitHub Actions references must use full commit SHAs");
  }
  assert.match(pagesWorkflow, /clamscan --recursive --infected --no-summary public\/media\/portfolio/);
  assert.match(securityWorkflow, /clamscan --recursive --infected --no-summary public\/media\/portfolio/);
  assert.match(pagesWorkflow, /sudo freshclam/);
  assert.match(securityWorkflow, /sudo freshclam/);
  assert.doesNotMatch(securityWorkflow, /continue-on-error:\s*true/);
});


test("project order form has strict Iranian phone input, required budget/deadline and live status", () => {
  const form = readFileSync(new URL("src/components/OrderForm.astro", root), "utf8");
  const orderPage = readFileSync(new URL("src/pages/[lang]/order.astro", root), "utf8");
  const seo = readFileSync(new URL("src/utils/seo.ts", root), "utf8");
  const sitemap = readFileSync(new URL("src/pages/[sitemap].xml.ts", root), "utf8");
  assert.match(form, /maxlength="10" minlength="10" pattern="\[1-9\]\[0-9\]\{9\}"/);
  assert.match(form, /phone: '\+98' \+ phoneDigits/);
  assert.match(form, /name="budget" type="text" data-charset="budget"[^>]*required/);
  assert.match(form, /name="deadline" type="date" required/);
  assert.match(form, /aria-live="polite"/);
  assert.match(form, /orderId/);
  assert.match(form, /posterSize/);
  assert.match(form, /videoFormatSelect/);
  assert.match(orderPage, /<OrderForm lang=\{lang\} \/>/);
  assert.match(seo, /order: \{/);
  assert.match(sitemap, /Object\.entries\(pages\)\.filter/);
});

test("admin project orders are permission-gated and have verified update/delete flows", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const orderApi = readFileSync(new URL("../src/orders.js", import.meta.url), "utf8");
  assert.match(worker, /path === "\/api\/orders" && request\.method === "POST"/);
  assert.match(worker, /permitted\("orders:read"\)/);
  assert.match(worker, /permitted\("orders:update"\)/);
  assert.match(worker, /permitted\("orders:delete"\)/);
  assert.match(worker, /createOrder, listOrders, updateOrder, deleteOrder/);
  assert.match(orderApi, /\^\\\+98\[1-9\]\\d\{9\}\$/);
  assert.match(adminHtml, /data-view="orders"/);
  assert.match(adminHtml, /function loadOrders\(\)/);
  assert.match(adminHtml, /order_verification_failed/);
  assert.match(adminHtml, /orders:read/);
  assert.match(adminHtml, /orders:update/);
  assert.match(adminHtml, /orders:delete/);
});


test("project order form restricts field character sets and uses clear stacked inputs", () => {
  assert.match(orderForm, /data-charset="digits"/);
  assert.match(orderForm, /data-charset="fa-name" required minlength="6"/);
  assert.match(orderForm, /data-charset="fa-text" required minlength="51"/);
  assert.match(orderForm, /data-charset="username" pattern="\[A-Za-z\]\[A-Za-z0-9_.\]\{5,63\}" required minlength="6"/);
  assert.match(orderForm, /data-charset="budget"/);
  assert.match(orderForm, /toLocaleString\('en-US'/);
  assert.match(orderForm, /replace\(\/\,\/g, ''\)/);
  assert.match(orderForm, /grid-template-columns:minmax\(0,1fr\)/);
  assert.match(orderForm, /required-mark/);
  assert.match(orderForm, /قبول کردن ذخیره اطلاعات شخصی/);
  assert.match(orderForm, /اطلاعات سفارش در پایگاه داده خصوصی ذخیره می‌شود/);
  assert.ok(orderForm.includes("required><span>{fa ? 'قبول کردن ذخیره اطلاعات شخصی' : 'Accept personal data storage'} <i class=\"required-mark\" aria-hidden=\"true\">*</i></span></label>"));
  assert.doesNotMatch(orderForm, /order-privacy-note/);
});
