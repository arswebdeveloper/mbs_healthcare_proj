import { Injectable, signal } from '@angular/core';

const THEME_KEY = 'mbs_theme_pref_v1';

@Injectable({
  providedIn: 'root',
})
export class ThemeService {
  readonly theme = signal<'light'>('light');

  constructor() {
    try {
      localStorage.removeItem(THEME_KEY);
    } catch {
      // ignore
    }
    this.applyLightTheme();
  }

  private applyLightTheme(): void {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  }
}
