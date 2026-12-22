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
      document.cookie = `googtrans=; path=/; domain=.${host}; max-age=0`;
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
      if (host.querySelector('.goog-te-combo')) return;

      new Ctor(
        {
          pageLanguage: 'en',
          includedLanguages: this.languages.map((l) => l.code).join(','),
          autoDisplay: false,
        },
        hostElementId
      );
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
    document.head.appendChild(script);
  }

  selectLanguage(code: string): void {
    this.activeLangCode.set(code);
    this.menuOpen.set(false);
    this.setGoogTransCookie(code);

    if (typeof document === 'undefined') return;
    if (this.isKarmaTestEnv()) return;

    if (code === 'en') {
      const bannerFrame = document.querySelector(
        'iframe.goog-te-banner-frame'
      ) as HTMLIFrameElement | null;
      const restoreBtn =
        bannerFrame?.contentDocument?.querySelector(
          'button[id$=".restore"]'
        ) as HTMLButtonElement | null;
      if (restoreBtn) {
        restoreBtn.click();
        return;
      }
      const combo = document.querySelector(
        'select.goog-te-combo'
      ) as HTMLSelectElement | null;
      if (combo) {
        combo.value = 'en';
        combo.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      window.location.reload();
      return;
    }

    this.applyToGoogleCombo(code, 0);
  }

  private applyToGoogleCombo(code: string, attempt: number): void {
    const combo = document.querySelector(
      'select.goog-te-combo'
    ) as HTMLSelectElement | null;
    if (combo) {
      combo.value = code;
      combo.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (attempt < 14) {
      setTimeout(() => this.applyToGoogleCombo(code, attempt + 1), 250);
    }
  }
}
