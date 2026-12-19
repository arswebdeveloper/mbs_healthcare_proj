# MBS Healthcare — Surgical Dressing Products & Admin Portal

Angular 20 web application and Express API for MBS Healthcare (Thane).

## Development & Local Server

- Install dependencies: `npm ci`
- Start API + Angular dev proxy: `npm start`
- Start API server only: `npm run server`
- Production build: `npm run build`
- Unit tests: `npx ng test --watch=false --browsers=ChromeHeadless`

## Security & Operations

### 1. Security Headers & Hosting Configuration
- Production static hosting configuration is in `firebase.json`, applying:
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
  - `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'` required for Angular encapsulated component `<style>` injection, `connect-src 'self' https://api.emailjs.com`, `frame-ancestors 'none'`, `object-src 'none'`)
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`
  - `Cache-Control: public, max-age=31536000, immutable` for hashed assets; `no-cache` for `index.html`; `no-store` for `/api/*`
- Express (`server/index.js`) disables `X-Powered-By` and enforces matching security headers and `HttpOnly; SameSite=Strict` session cookies with `X-MBS-CSRF` verification.

### 2. Automated Security Checks
- Verify security headers locally or against staging: `npm run security:headers` (or `node scripts/check-headers.js https://your-domain`)
- Scan `dist/mbs-healthcare/browser` for source maps, hardcoded passwords, or secrets: `npm run security:scan-build`
- Run backend encryption, OTP, cookie/CSRF, PII masking, and persistence tests: `npm run security:backend`

### 3. Key Management & Safe Deployment
- Never commit `server/.env` or `server/data/store.json`.
- Rotate credentials immediately if ever exposed in logs or screenshots:
  - **EmailJS Private Key (`EMAILJS_OTP_PRIVATE_KEY`):** Refresh in EmailJS -> Account -> API keys and enable **Allow EmailJS API for non-browser applications** in EmailJS -> Account -> Security, then store in `server/.env` (or configure `OTP_SMTP_USER` + `OTP_SMTP_PASS`).
  - **Admin Initial Passwords:** Never hardcode default passwords in frontend code. Set `INITIAL_ADMIN_PASSWORD` temporarily in `server/.env` before initial setup, then remove it after admins set unique passwords.
- Place your domain behind Cloudflare (Free tier) with **Always Use HTTPS**, **Automatic HTTPS Rewrites**, **Bot Fight Mode**, and rate-limiting rules on `/api/*`.
- Configure **2FA** on your registrar, hosting console, GitHub, and receiving Gmail account (`sales.mbshealthcare@gmail.com`), plus **SPF, DKIM, and DMARC** DNS records.

### 4. Privacy & External Link Trade-Off
- Clicking **WhatsApp** (`wa.me`) or `mailto:`/`tel:` links hands the user off to external apps outside this site's control. Those links intentionally contain only static business greetings (`wa.me/917700981660?text=...`) and **never** embed customer emails or enquiry form payloads in URL query parameters. All external `target="_blank"` links include `rel="noopener noreferrer"`.
