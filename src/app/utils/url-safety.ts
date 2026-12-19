export function stripControlChars(value: string): string {
  return String(value || '')
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, ' ')
    .trim();
}

export function sanitizeField(value: string, maxLen = 200): string {
  return stripControlChars(value).slice(0, maxLen);
}

export function sanitizePhone(value: string): string {
  return stripControlChars(value)
    .replace(/[^0-9+\-\s()]/g, '')
    .slice(0, 24)
    .trim();
}

export function safeRedirectAdminPath(raw: string | null | undefined): string {
  const candidate = String(raw || '').trim();
  if (
    /^\/admin(\/[a-z0-9\-_/?=&%]*)?$/i.test(candidate) &&
    !candidate.includes('//')
  ) {
    return candidate;
  }
  return '/admin/dashboard';
}

export function buildSafeWhatsAppUrl(
  businessPhoneDigits: string,
  messageText: string
): string {
  const cleanDigits = String(businessPhoneDigits || '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(cleanDigits)) {
    return 'https://wa.me/';
  }
  const cleanText = stripControlChars(messageText).slice(0, 300);
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(cleanText)}`;
}

export function buildSafeMailtoUrl(
  toEmail: string,
  subject: string,
  body: string
): string {
  const cleanEmail = stripControlChars(toEmail).slice(0, 160);
  const cleanSub = stripControlChars(subject).slice(0, 120);
  const cleanBody = stripControlChars(body).slice(0, 500);
  return `mailto:${encodeURIComponent(cleanEmail)}?subject=${encodeURIComponent(cleanSub)}&body=${encodeURIComponent(cleanBody)}`;
}
