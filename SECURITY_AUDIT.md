# Security Audit & Bug Hunt Report — MBS Healthcare

**Audit Scope:** `src/**`, `public/**`, `server/**`, `angular.json`, `package.json`, `dist/mbs-healthcare/**`, and live `http://localhost:3000` runtime.

---

## 1. Findings & Fix Status

| ID | Severity | File : Line | Description | Proof (Before -> After) | Status |
|---|---|---|---|---|---|
| **F-01** | **Critical** | `src/app/pages/admin-users/admin-users.component.ts:24-31`, `admin-users.component.html:8,58,214`, `server/store.js:20-21` | Default admin password `'MBS@yrs#26'` was hardcoded in frontend code and shipped in `dist/` JS bundle (`chunk-EEYZFCVM.js`). | Before: `Select-String` found `MBS@yrs` in `dist/mbs-healthcare/browser/chunk-EEYZFCVM.js`. After: removed all hardcoded passwords; added CSPRNG password generator; `npm run security:scan-build` passes (`0 leaked secrets`). | **Fixed** |
| **F-02** | **Critical** | `server/index.js:283`, `src/app/services/auth.service.ts:173-189` | `/api/auth/forgot-password/request` returned `otpForOtpService` to the browser client inside an ECDH-encrypted response decryptable by the caller. | Before: OTP left the backend to the requesting client. After: removed `otpForOtpService` completely; `server/otp-mailer.js` dispatches OTP strictly server-side (`EMAILJS_OTP_PRIVATE_KEY` or `OTP_SMTP_*` / Brevo / Resend). Verified in `server/test-crypto-auth.js`. | **Fixed** |
| **F-03** | **High** | `server/index.js:24-62`, `firebase.json` | `X-Powered-By: Express` exposed and all security headers (CSP, HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy, COOP, CORP, `no-store`) were absent. | Before: `Invoke-WebRequest http://localhost:3000/` showed `X-Powered-By: Express` and 0 security headers. After: `app.disable('x-powered-by')`, global security headers + `Cache-Control: no-store` on `/api/*`, plus `firebase.json`. Verified via `npm run security:headers` (`HEADERS_OK`). | **Fixed** |
| **F-04** | **High** | `server/index.js:128-235, 928-1000`, `admin-mails.component.html:48-57` | No login/OTP brute-force rate limit; `POST /api/mails` echoed customer PII in response; `GET /api/analytics` returned unmasked customer phones/emails. | After: sliding-window rate limits + lockouts on login/OTP/mails; `POST /api/mails` returns minimal `{ ok, id, createdAt }` DTO; `GET /api/analytics` masks phone/email by default with audited `POST /api/mails/:id/reveal`. Verified in `server/test-crypto-auth.js`. | **Fixed** |
| **F-05** | **High** | `src/app/pages/admin-login/admin-login.component.ts:96-98` | Unvalidated `returnUrl` query parameter passed directly to `router.navigateByUrl()`. | After: validated via `safeRedirectAdminPath()` (`^\/admin(\/[a-z0-9\-_/?=&%]*)?$/i`, rejecting `//` or external URLs). Verified in `src/app/app.spec.ts`. | **Fixed** |
| **F-06** | **Medium** | `server/crypto-envelope.js:21-54`, `server/store.js:33-42` | Stored password hashes used fast single-round salted SHA-256 instead of a memory-hard KDF. | After: upgraded stored credentials to `scrypt$v1$` (`crypto.scryptSync`) with transparent upgrade on login. Verified in `server/test-crypto-auth.js`. | **Fixed** |
| **F-07** | **Medium** | `src/app/pages/home/home.component.html`, `home.component.ts`, `server/index.js` | Enquiry forms lacked input length caps, phone character allow-list, honeypot field, minimum fill-time check, and `?product=` validation. | After: added `maxlength`, phone allow-list, hidden `website` honeypot, minimum fill-time check, `url-safety.ts` sanitization, and `?product=` allow-list lookup. Verified in `src/app/app.spec.ts` and `server/test-crypto-auth.js`. | **Fixed** |
| **F-08** | **Medium** | `src/app/pages/home/home.component.html:870, 900, 906, 1096` | External `target="_blank"` links used `rel="noopener"` without `noreferrer`. | After: updated all `target="_blank"` links to `rel="noopener noreferrer"`. | **Fixed** |
| **F-09** | **Medium (UI Bug)** | `src/app/pages/admin-layout/admin-layout.component.html:111`, `src/styles.scss:181-194`, `admin-products.component.scss:253-276` | Add/Edit Product & Reset Password modals were trapped inside `.fade-enter` (`transform: translateY(0)`), forcing users to scroll down to view modals. | After: removed `fade-enter` from `<main class="content">`, converted `.fade-enter` to opacity-only, anchored `.modal-backdrop` to viewport (`z-index: 90; place-items: center`), added `Esc` handler & body scroll lock. Verified in `app.spec.ts`. | **Fixed** |
| **F-10** | **Low** | `src/app/services/auth.service.ts:7-68`, `server/index.js` | Session bearer token stored in `sessionStorage`. | After: server issues `HttpOnly; SameSite=Strict` cookie (`mbs_admin_sid`) + `X-MBS-CSRF` verification; Web Storage holds zero raw session tokens. Verified in `server/test-crypto-auth.js`. | **Fixed** |
| **F-11** | **Low / Info** | `public/robots.txt`, `public/sitemap.xml`, `.github/workflows/ci.yml`, `SECURITY.md`, `README.md` | Missing SEO crawl files, CI workflow, security policy, and operational checklist. | After: added `robots.txt`, `sitemap.xml`, `.github/workflows/ci.yml`, `SECURITY.md`, `SECURITY_AUDIT.md`, and `README.md` Security & Operations guide. | **Fixed** |

---

## 2. Data Exposure Map (Before -> After Fixes)

| Surface / Endpoint | Before Fixes | After Fixes |
|---|---|---|
| `GET /` & static assets | `X-Powered-By: Express`, 0 security headers | `X-Powered-By` stripped; CSP, HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy, COOP, CORP set; immutable hashed asset caching |
| `POST /api/auth/login` | ECDH+AES-GCM encrypted; returned raw `token`; no rate limit | ECDH+AES-GCM encrypted; sets `HttpOnly; SameSite=Strict` cookie + `csrfToken`; rate-limited (`429`); upgrades stored hash to `scrypt$v1$` |
| `POST /api/auth/forgot-password/request` | Returned `otpForOtpService` to initiating browser | **Never** returns OTP to client; dispatches server-side via EmailJS REST / SMTP / Brevo / Resend; rate-limited |
| `POST /api/mails` (Public) | Echoed full submitted customer PII JSON in response | Returns minimal `{ ok, id, createdAt }` DTO only; validates length/phone/honeypot; `Cache-Control: no-store` |
| `GET /api/analytics` (Admin) | Unmasked customer phones/emails in JSON | Masks phone (`+91 ******1660`) and email (`s***@domain`) by default; explicit `POST /api/mails/:id/reveal` logged in `securityEvents` |
| `wa.me` / `tel:` / `mailto:` | Static business greeting on `wa.me`; business contact email in Contact section | Unchanged static business greeting; external links use `rel="noopener noreferrer"`; `url-safety.ts` strips CR/LF and excludes customer email |
| `sessionStorage` / `localStorage` | `sessionStorage` held raw bearer `token`; `localStorage` caches public catalog | `sessionStorage` holds only `csrfToken` & UI user metadata while inside `/admin` (cleared on leaving `/admin`) |
| `dist/mbs-healthcare/browser/` | Contained `'MBS@yrs#26'` default string in `chunk-EEYZFCVM.js` | `0` `.map` files, `0` hardcoded passwords, `0` private keys (`npm run security:scan-build` passes) |

---

## 3. Owner Console Checklist (Manual Actions Required)

1. **Rotate Credentials Exposed Earlier:**
   - Change any admin account password still set to the legacy default `MBS@yrs#26`.
   - Refresh/rotate the **EmailJS Private Key** in EmailJS (`Account -> API keys -> Refresh Keys`), enable **Allow EmailJS API for non-browser applications** (`Account -> Security`), and put the new key in `server/.env` under `EMAILJS_OTP_PRIVATE_KEY` (or configure `OTP_SMTP_USER` + `OTP_SMTP_PASS`).
2. **CDN / WAF & HTTPS (Production Hosting):**
   - Put your production domain behind Cloudflare (Free tier): enable **Always Use HTTPS**, **HSTS**, **Bot Fight Mode**, and rate-limiting rules on `/api/*`.
   - Deploy static hosting with `firebase.json` (headers already configured).
3. **DNS & Email Authentication:**
   - Configure **SPF**, **DKIM**, and **DMARC** records for your sending domain, plus **CAA** record and **DNSSEC** + **Registrar Lock** at your domain registrar.
4. **Account 2FA:**
   - Enable 2FA on your domain registrar, hosting account, GitHub, EmailJS accounts, and `sales.mbshealthcare@gmail.com`.

---

## 4. Residual Risks & Unverified Items

- **Residual Risks:**
  - Public business phone numbers, address, and `sales.mbshealthcare@gmail.com` remain visible on the Contact page by design and can be harvested by scrapers.
  - Clicking WhatsApp (`wa.me`) or `mailto:`/`tel:` hands off to third-party apps outside the site's security boundary.
  - Customer enquiries sent via EmailJS are processed by EmailJS and Gmail servers.
  - Inline `<style>` tags injected by Angular runtime encapsulation currently require `style-src 'self' 'unsafe-inline'` in CSP unless switched to SSR/nonce-based CSP.
- **Unverified – Needs Manual Check:**
  - `gitleaks` / `trufflehog` git history scan (no `.git` repository or `git` CLI exists in this local workspace).
  - `osv-scanner` offline CLI scan, OWASP ZAP baseline scan, Mozilla Observatory / securityheaders.com score against your public staging URL, Lighthouse mobile score audit, and cross-browser manual testing on Firefox, Safari/iOS Safari, and Edge.
