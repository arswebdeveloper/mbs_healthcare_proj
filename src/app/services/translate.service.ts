import { Injectable, computed, signal } from '@angular/core';

export interface TranslateLanguage {
  code: string;
  label: string;
  short: string;
}

export const TRANSLATE_LANGUAGES: TranslateLanguage[] = [
  { code: 'af', label: 'Afrikaans', short: 'AF' },
  { code: 'ar', label: 'Arabic', short: 'AR' },
  { code: 'bn', label: 'Bengali', short: 'BN' },
  { code: 'zh-CN', label: 'Chinese', short: 'ZH' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'fr', label: 'French', short: 'FR' },
  { code: 'de', label: 'German', short: 'DE' },
  { code: 'gu', label: 'Gujarati', short: 'GU' },
  { code: 'hi', label: 'Hindi', short: 'HI' },
  { code: 'id', label: 'Indonesian', short: 'ID' },
  { code: 'it', label: 'Italian', short: 'IT' },
  { code: 'ja', label: 'Japanese', short: 'JA' },
  { code: 'kn', label: 'Kannada', short: 'KN' },
  { code: 'ko', label: 'Korean', short: 'KO' },
  { code: 'ml', label: 'Malayalam', short: 'ML' },
  { code: 'mr', label: 'Marathi', short: 'MR' },
  { code: 'pt', label: 'Portuguese', short: 'PT' },
  { code: 'pa', label: 'Punjabi', short: 'PA' },
  { code: 'ru', label: 'Russian', short: 'RU' },
  { code: 'es', label: 'Spanish', short: 'ES' },
  { code: 'sw', label: 'Swahili', short: 'SW' },
  { code: 'ta', label: 'Tamil', short: 'TA' },
  { code: 'te', label: 'Telugu', short: 'TE' },
  { code: 'tr', label: 'Turkish', short: 'TR' },
  { code: 'ur', label: 'Urdu', short: 'UR' },
];

declare global {
  interface Window {
    googleTranslateElementInit?: () => void;
    google?: {
      translate?: {
        TranslateElement?: new (
          options: {
            pageLanguage: string;
            includedLanguages: string;
            autoDisplay: boolean;
          },
          elementId: string
        ) => unknown;
      };
    };
  }
}

@Injectable({
  providedIn: 'root',
})
export class TranslateService {
  readonly languages = TRANSLATE_LANGUAGES;
  readonly activeLangCode = signal<string>(this.readCookieLang());
  readonly menuOpen = signal<boolean>(false);
  readonly currentLanguage = computed(
    () =>
      this.languages.find((l) => l.code === this.activeLangCode()) ??
      this.languages.find((l) => l.code === 'en')!
  );

  private scriptInjected = false;
  private hostObserver: MutationObserver | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private originalNodeText = new WeakMap<Text, string>();
  private usedFallbackTranslation = false;

  private isKarmaTestEnv(): boolean {
    return typeof window !== 'undefined' && window.location?.port === '9876';
  }

  private readCookieLang(): string {
    if (typeof document === 'undefined') return 'en';
    const match = document.cookie.match(/(?:^|;\s*)googtrans=\/en\/([^;]+)/);
    const code = match?.[1]?.trim();
    if (code && TRANSLATE_LANGUAGES.some((l) => l.code === code)) {
      return code;
    }
    return 'en';
  }

  private setGoogTransCookie(code: string): void {
    if (typeof document === 'undefined') return;
    const host = window.location.hostname;
    if (code === 'en') {
      document.cookie = 'googtrans=; path=/; max-age=0';
      if (host) {
        document.cookie = `googtrans=; path=/; domain=.${host}; max-age=0`;
      }
      return;
    }
    const val = `/en/${code}`;
    document.cookie = `googtrans=${val}; path=/`;
    if (host && host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      document.cookie = `googtrans=${val}; path=/; domain=.${host}`;
    }
  }

  initGoogleTranslate(hostElementId = 'google_translate_element'): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (this.isKarmaTestEnv()) return;

    const mountWidget = () => {
      const host = document.getElementById(hostElementId);
      const Ctor = window.google?.translate?.TranslateElement;
      if (!host || !Ctor) return;

      if (!this.hostObserver) {
        this.hostObserver = new MutationObserver(() => {
          const desired = this.activeLangCode();
          if (desired !== 'en' && this.hasComboOption(desired)) {
            this.triggerGoogleCombo(desired);
          }
        });
        this.hostObserver.observe(host, { childList: true, subtree: true });
      }

      if (!host.querySelector('.goog-te-combo')) {
        new Ctor(
          {
            pageLanguage: 'en',
            includedLanguages: this.languages.map((l) => l.code).join(','),
            autoDisplay: false,
          },
          hostElementId
        );
      }

      const desired = this.activeLangCode();
      if (desired !== 'en') {
        this.applyToGoogleCombo(desired, 0);
      }
    };

    window.googleTranslateElementInit = mountWidget;

    if (window.google?.translate?.TranslateElement) {
      mountWidget();
      return;
    }

    if (this.scriptInjected) return;
    this.scriptInjected = true;

    const script = document.createElement('script');
    script.src =
      'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    script.async = true;
    script.onerror = () => {
      const desired = this.activeLangCode();
      if (desired !== 'en') {
        void this.translateDomFallback(desired);
      }
    };
    document.head.appendChild(script);
  }

  selectLanguage(code: string): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    this.activeLangCode.set(code);
    this.menuOpen.set(false);
    this.setGoogTransCookie(code);

    if (typeof document === 'undefined' || this.isKarmaTestEnv()) return;

    if (code === 'en') {
      if (this.usedFallbackTranslation) {
        this.restoreFallbackTextNodes();
        this.usedFallbackTranslation = false;
        return;
      }
      const bannerFrame = document.querySelector(
        'iframe.goog-te-banner-frame'
      ) as HTMLIFrameElement | null;
      let restoreBtn: HTMLButtonElement | null = null;
      try {
        restoreBtn =
          bannerFrame?.contentDocument?.querySelector(
            'button[id$=".restore"]'
          ) as HTMLButtonElement | null;
      } catch {
        restoreBtn = null;
      }
      if (restoreBtn) {
        restoreBtn.click();
        return;
      }
      if (this.hasComboOption('en')) {
        this.triggerGoogleCombo('en');
        return;
      }
      window.location.reload();
      return;
    }

    if (this.hasComboOption(code)) {
      this.triggerGoogleCombo(code);
      return;
    }

    this.initGoogleTranslate('google_translate_element');
    this.applyToGoogleCombo(code, 0);
  }

  private getGoogleCombo(): HTMLSelectElement | null {
    return document.querySelector(
      '#google_translate_element select.goog-te-combo'
    ) as HTMLSelectElement | null;
  }

  hasComboOption(code: string): boolean {
    const combo = this.getGoogleCombo();
    if (!combo) return false;
    return Array.from(combo.options).some((o) => o.value === code);
  }

  private triggerGoogleCombo(code: string): boolean {
    const combo = this.getGoogleCombo();
    if (!combo) return false;
    const opt = Array.from(combo.options).find((o) => o.value === code);
    if (!opt) return false;
    opt.selected = true;
    combo.value = code;
    combo.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  private applyToGoogleCombo(code: string, attempt: number): void {
    if (this.activeLangCode() !== code) return;
    if (this.triggerGoogleCombo(code)) return;

    if (attempt < 16) {
      this.retryTimer = setTimeout(
        () => this.applyToGoogleCombo(code, attempt + 1),
        250
      );
      return;
    }

    // Fallback when Google element.js is blocked by privacy extensions or slow networks
    void this.translateDomFallback(code);
  }

  private collectTranslatableNodes(): Text[] {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          const text = node as Text;
          const raw = text.nodeValue || '';
          if (!raw.trim() || /^[\d\s+\-·•✔📞📱✉📍☰▾×→]+$/.test(raw)) {
            return NodeFilter.FILTER_REJECT;
          }
          const parent = text.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (
            parent.closest(
              '.notranslate, script, style, noscript, svg, input, textarea, select, option, #google_translate_element'
            )
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );
    let cur = walker.nextNode();
    while (cur) {
      nodes.push(cur as Text);
      cur = walker.nextNode();
    }
    return nodes;
  }

  private restoreFallbackTextNodes(): void {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let cur = walker.nextNode();
    while (cur) {
      const t = cur as Text;
      const orig = this.originalNodeText.get(t);
      if (orig !== undefined) {
        t.nodeValue = orig;
      }
      cur = walker.nextNode();
    }
  }

  private async translateDomFallback(targetCode: string): Promise<void> {
    const nodes = this.collectTranslatableNodes();
    if (nodes.length === 0) return;

    for (const n of nodes) {
      if (!this.originalNodeText.has(n)) {
        this.originalNodeText.set(n, n.nodeValue || '');
      }
    }

    const CHUNK_SIZE = 20;
    const SEP = '\n[[MBS_SEP]]\n';
    this.usedFallbackTranslation = true;

    for (let i = 0; i < nodes.length; i += CHUNK_SIZE) {
      if (this.activeLangCode() !== targetCode) return;
      const batch = nodes.slice(i, i + CHUNK_SIZE);
      const joined = batch
        .map((n) => (this.originalNodeText.get(n) || '').trim())
        .join(SEP);
      try {
        const resp = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(targetCode)}&dt=t&q=${encodeURIComponent(joined)}`
        );
        if (!resp.ok) continue;
        const json = (await resp.json()) as Array<Array<[string]>>;
        const translatedFull = (json?.[0] || []).map((s) => s?.[0] || '').join('');
        const parts = translatedFull.split(/\s*\[\[MBS_SEP\]\]\s*/);
        if (parts.length === batch.length) {
          for (let j = 0; j < batch.length; j++) {
            const orig = this.originalNodeText.get(batch[j]) || '';
            const lead = orig.match(/^\s*/)?.[0] || '';
            const trail = orig.match(/\s*$/)?.[0] || '';
            batch[j].nodeValue = `${lead}${parts[j]}${trail}`;
          }
        }
      } catch {
        // ignore chunk failure
      }
    }
  }
}
