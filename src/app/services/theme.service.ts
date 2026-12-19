import { Injectable, signal } from '@angular/core';

const THEME_KEY = 'mbs_theme_pref_v1';

@Injectable({
  providedIn: 'root',
})
export class ThemeService {
  readonly theme = signal<'light' | 'dark'>(this.detectInitialTheme());

  constructor() {
    this.applyTheme(this.theme());
  }

  private detectInitialTheme(): 'light' | 'dark' {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') {
        return saved;
      }
    } catch {
      // ignore
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
    return 'light';
  }

  toggleTheme(): void {
    const next = this.theme() === 'dark' ? 'light' : 'dark';
    this.theme.set(next);
    this.applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  }

  private applyTheme(mode: 'light' | 'dark'): void {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', mode);
    }
  }
}
