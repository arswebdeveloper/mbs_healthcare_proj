# Security Policy — MBS Healthcare

## Supported Scope
This policy covers the MBS Healthcare Angular 20 web application (`src/`) and its companion Node/Express API (`server/`).

## Reporting a Vulnerability
If you discover a security vulnerability or data exposure issue:
- **Do not** publicly disclose details or probe non-owned third-party systems.
- Report findings directly to the site administrator at `sales.mbshealthcare@gmail.com` with steps to reproduce and affected routes.

## Data Handled & Privacy Practices
- **Public Catalog (`src/assets/data/seed-products.json`):** Contains non-sensitive surgical dressing product specifications, stock availability, and standardized `"Ask Price"` status (no prices).
- **Customer Enquiries (`POST /api/mails` & EmailJS):** Collects customer name, mobile number, email ID, selected product, quantity, and enquiry message solely to respond to quotations. Customer contact details are stored server-side (`server/data/store.json`), masked by default in the Admin Portal (`Reveal Contact` action is authenticated & audited), and never returned in public API responses or URLs.
- **Administrator Sessions:** Authenticated via ECDH P-256 + AES-256-GCM encrypted login/password envelopes, `scrypt` salted hashes on disk, `HttpOnly; SameSite=Strict` session cookies, CSRF header validation (`X-MBS-CSRF`), and automatic logout upon leaving `/admin`.
