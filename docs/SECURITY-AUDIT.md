# Security Audit — Asfiyae Website

**Review date:** 2026-12-27  
**Review type:** Repository-level static security review and targeted hardening  
**Status:** Incremental review; not a penetration-test certification

## Executive summary

The project is a static Astro website hosted on GitHub Pages, with a Cloudflare Worker providing administrator authentication and privileged APIs. The Worker uses Durable Objects with SQLite-backed state for administrator records, lockouts, and the portfolio publication queue; Cloudflare KV stores sessions, site settings, assistant knowledge, and time-limited security events. Portfolio writes are committed to the GitHub repository through the Git Data API and published by the GitHub Pages workflow.

No confirmed Critical or High severity vulnerability was identified in the reviewed code paths. Several material residual risks remain, especially the inability to set response-header CSP directives on GitHub Pages, browser-readable bearer session storage, lack of MFA, and supply-chain controls that are not fully pinned or enforced.

This change improves the audit trail for portfolio mutations by recording the responsible administrator and the exact affected project slugs. It does not change the administrator login flow, Worker bindings, secrets, hosting, or portfolio publication architecture.

## 1. Technology and trust boundaries

- **Frontend:** Astro-generated static HTML, CSS, and JavaScript.
- **Hosting:** GitHub Pages; the site and `/admin/` remain static Pages content.
- **Privileged backend:** Cloudflare Worker at the configured admin API origin.
- **Persistent state:** Durable Objects (SQLite storage) for admin records, lockout state, and FIFO portfolio queue; KV for sessions, settings, assistant knowledge, and expiring security events.
- **Content source of truth:** GitHub repository files, including `data/projects.json` and public portfolio media.
- **Deployment:** GitHub Actions builds and deploys GitHub Pages; the Worker accesses GitHub through a server-side token.

### Main trust boundaries

1. Public browser to GitHub Pages static assets.
2. Browser to Worker API, constrained by the configured Origin allowlist and CORS policy.
3. Worker to Durable Objects and KV.
4. Worker to GitHub API using a server-side token.
5. GitHub Actions to the Pages deployment environment.

There is no application SQL database or Supabase integration in the reviewed implementation. The SQLite database is internal to the Durable Object.

## 2. Controls verified in source

### Administrator authentication and sessions

- The existing sequence remains: shared username/password, allowlisted email, then the administrator's personal password.
- PBKDF2-SHA256 password hashing is configured for 100,000 iterations.
- Login failures are tracked with the existing three-failure threshold; repeated invalid sessions use the existing five-failure threshold.
- Automatic IP cooldown and administrator-controlled block durations are implemented.
- Sessions are HMAC-signed, IP-bound, stored server-side, expire after eight hours, and enforce a 30-minute inactivity timeout.
- Session revocation and server-side permission checks are present.
- Privileged routes enforce permissions in the Worker rather than relying on hidden frontend controls.

**Constraint:** No MFA, OTP, TOTP, passkey, or additional login stage was introduced. TOTP utility code exists, but the current login route does not invoke it.

### API and request handling

- API access requires an allowed Origin; credentialed CORS is not enabled.
- JSON endpoints validate content type and apply request-size limits.
- API responses set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, frame-related protections, and a restrictive API CSP.
- Unauthenticated requests cannot access administrator-only routes.
- Login and invalid-session abuse protections are implemented.

### Portfolio and media publishing

- Project slugs, categories, orientation, titles, descriptions, cover paths, and supported video URLs are validated server-side.
- Portfolio image uploads are limited to 8 MiB and an explicit JPEG/PNG/WebP/GIF/AVIF allowlist; file signatures are checked and SVG/HTML are not accepted.
- Portfolio writes use an atomic Git tree/commit operation and a persistent FIFO queue.
- Project changes are conflict-checked; legacy non-atomic mutation endpoints are disabled.
- The publication workflow verifies the deployed portfolio records and referenced cover assets.

### Browser and build security

- A generated CSP meta policy restricts script sources and disables inline event-handler attributes.
- The admin policy does not allow `unsafe-inline` in `script-src` or `unsafe-eval`.
- The service worker caches same-origin static assets only, not HTML documents or API responses.
- Automated security checks include dependency auditing, regression tests, CodeQL, a non-destructive live smoke test, and an OWASP ZAP passive baseline scan.

## 3. Findings and residual risks

| ID | Severity | Finding | Status |
|---|---|---|---|
| A-01 | Medium | GitHub Pages cannot deliver a response-header CSP from the repository. A CSP meta element cannot enforce `frame-ancestors`; the admin page's frame-busting script is only a fallback. | Identified; hosting/header configuration required |
| A-02 | Medium | The administrator bearer token is held in browser session storage and is therefore readable by same-origin JavaScript. A successful XSS could steal an active token. | Identified; architectural trade-off |
| A-03 | Medium (accepted constraint) | MFA is not active in the login route. The user explicitly requires the current login stages to remain unchanged, so this review does not add MFA or another step. | Intentionally unchanged |
| A-04 | Medium | Portfolio media is publicly hosted and signature-validated, but the repository does not show a malware-scanning or decode-and-re-encode pipeline. | Identified; not implemented |
| A-05 | Low/Medium | GitHub Actions dependencies use version tags (for example, `@v4`/`@v5`) rather than immutable commit-SHA pins. | Identified; supply-chain hardening recommended |
| A-06 | Low/Medium | The ZAP passive scan is configured with `continue-on-error: true`; findings do not currently fail the workflow. A passive scan is not an active penetration test. | Identified; CI policy decision required |
| A-07 | Low | Security events include raw IP addresses and administrator identifiers and are retained for 30 days. Access is restricted, but this is still personal/security-sensitive data. | Existing operational behavior; retention/privacy review recommended |
| A-08 | Not verifiable from repository | Backup policy and restoration of Durable Object/KV state have not been demonstrated by repository code or this review. | Requires Cloudflare/account-level verification |

No SQL/NoSQL injection path was identified in the reviewed Worker data access: Durable Object SQL calls use bound parameters. No public database service or client-side privileged database key was found in the reviewed architecture.

## 4. Hardening implemented in this change

Portfolio transaction audit events now include:

- The authenticated administrator email responsible for the transaction.
- Exact slugs added, updated, and removed.
- The uploaded media slug, when an image was part of the transaction.
- Existing aggregate counts and event retention remain unchanged.

Regression tests assert audit attribution and explicitly protect the established login sequence and PBKDF2 iteration setting.

## 5. Verification status

### Implemented in source

- Portfolio audit attribution and affected-item details.
- Regression tests for the audit event shape.
- Regression tests that the login route continues to use the existing three stages and does not invoke OTP/TOTP.

### Requires CI execution

- Full `npm run test:security`.
- `npm audit --omit=dev --audit-level=high`.
- Static-site production build and Pages deployment verification.
- CodeQL and live security smoke checks.

A passing static test suite does not establish that penetration testing has been completed.

### Not performed

- No credential-based production login testing.
- No destructive production tests.
- No active exploitation or authenticated penetration test.
- No verification of Cloudflare dashboard settings, account recovery, backup restoration, GitHub secret-scanning settings, or deployment-environment protection beyond what is represented in repository files.

## 6. External configuration and maintenance

1. Keep GitHub Pages as the hosting platform. If response-header controls are later required, evaluate a compatible edge/header configuration without moving the site to Cloudflare Pages.
2. Review GitHub Actions permissions, environment protection, and immutable action pinning.
3. Decide whether passive ZAP findings should block merges; retain the report artifact either way.
4. Verify Cloudflare Durable Object/KV backup and recovery capabilities and document a restoration exercise.
5. Review the 30-day security-event retention and raw-IP access policy.
6. Consider an image re-encoding/scanning pipeline if the media workflow can support it without changing the public portfolio format.
7. Continue scheduled dependency audits, CodeQL analysis, and non-destructive production smoke tests.

## 7. Authentication preservation statement

This audit does not alter the login stages, credential fields, administrator allowlist, password hash format, password iteration count, session token format, session duration, or lockout thresholds. The current login flow remains the required shared credentials → allowlisted email → personal password sequence.
