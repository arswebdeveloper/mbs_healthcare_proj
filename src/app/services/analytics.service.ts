import { Injectable, computed, inject, signal } from '@angular/core';
import {
  EnquiryMail,
  MonthlyMetric,
  ProductInterest,
  SecurityEvent,
} from '../models/mbs.models';
import { AuthService } from './auth.service';
import { apiFetch } from './api-client';
import { LoadingService } from './loading.service';

const LEGACY_ANALYTICS_KEY = 'mbs_analytics_v1';
const VISIT_SESSION_KEY = 'mbs_visit_recorded_v2';

interface AnalyticsState {
  monthly: MonthlyMetric[];
  mails: EnquiryMail[];
  productInterests: ProductInterest[];
  securityEvents?: SecurityEvent[];
}

@Injectable({
  providedIn: 'root',
})
export class AnalyticsService {
  private readonly auth = inject(AuthService);
  private readonly loadingSvc = inject(LoadingService);
  private readonly stateSignal = signal<AnalyticsState>(this.buildEmptyState());
  private readonly loadingDataSignal = signal(false);

  readonly isLoading = this.loadingDataSignal.asReadonly();
  readonly monthlyMetrics = computed(() => this.stateSignal().monthly);
  readonly mails = computed(() => this.stateSignal().mails);
  readonly productInterests = computed(() =>
    [...this.stateSignal().productInterests].sort(
      (a, b) => b.views + b.enquiries * 3 - (a.views + a.enquiries * 3)
    )
  );
  readonly securityEvents = computed(
    () => this.stateSignal().securityEvents ?? []
  );

  readonly totalMails = computed(() =>
    this.stateSignal().monthly.reduce((sum, m) => sum + m.mailsCount, 0)
  );

  readonly totalVisitors = computed(() =>
    this.stateSignal().monthly.reduce((sum, m) => sum + m.visitorsCount, 0)
  );

  readonly totalInterests = computed(() =>
    this.stateSignal().monthly.reduce((sum, m) => sum + m.interestsCount, 0)
  );

  readonly currentMonthMetric = computed(() => {
    const key = this.getMonthKey(new Date());
    const list = this.stateSignal().monthly;
    return (
      list.find((m) => m.monthKey === key) ?? {
        monthKey: key,
        label: this.getMonthLabel(new Date()),
        visitorsCount: 0,
        interestsCount: 0,
        mailsCount: 0,
      }
    );
  });

  readonly newMailsCount = computed(
    () => this.stateSignal().mails.filter((m) => m.status === 'New').length
  );

  constructor() {
    // Purge any legacy dummy seed data
    try {
      localStorage.removeItem(LEGACY_ANALYTICS_KEY);
    } catch {
      // ignore
    }
  }

  private getMonthKey(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  private getMonthLabel(date: Date): string {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    });
  }

  private buildEmptyState(): AnalyticsState {
    const now = new Date();
    return {
      monthly: [
        {
          monthKey: this.getMonthKey(now),
          label: this.getMonthLabel(now),
          visitorsCount: 0,
          interestsCount: 0,
          mailsCount: 0,
        },
      ],
      mails: [],
      productInterests: [],
    };
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const csrf = this.auth.csrfToken();
    if (csrf) {
      headers['X-MBS-CSRF'] = csrf;
    }
    return headers;
  }

  async loadAdminAnalytics(): Promise<void> {
    if (!this.auth.isLoggedIn()) return;
    this.loadingDataSignal.set(true);
    this.loadingSvc.startTask('Loading monthly analytics…');
    try {
      const resp = await apiFetch('/api/analytics');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok: boolean;
        analytics: AnalyticsState;
      };
      if (data.ok && data.analytics) {
        this.stateSignal.set(data.analytics);
      }
    } catch {
      // ignore when running offline
    } finally {
      this.loadingDataSignal.set(false);
      this.loadingSvc.endTask();
    }
  }

  private bumpLocalCurrentMonth(
    delta: Partial<
      Pick<MonthlyMetric, 'visitorsCount' | 'interestsCount' | 'mailsCount'>
    >
  ): void {
    const now = new Date();
    const key = this.getMonthKey(now);
    const label = this.getMonthLabel(now);
    const cur = this.stateSignal();
    const exists = cur.monthly.some((m) => m.monthKey === key);
    const monthly = exists
      ? cur.monthly.map((m) =>
          m.monthKey === key
            ? {
                ...m,
                visitorsCount: m.visitorsCount + (delta.visitorsCount ?? 0),
                interestsCount: m.interestsCount + (delta.interestsCount ?? 0),
                mailsCount: m.mailsCount + (delta.mailsCount ?? 0),
              }
            : m
        )
      : [
          ...cur.monthly,
          {
            monthKey: key,
            label,
            visitorsCount: delta.visitorsCount ?? 0,
            interestsCount: delta.interestsCount ?? 0,
            mailsCount: delta.mailsCount ?? 0,
          },
        ];
    this.stateSignal.set({ ...cur, monthly });
  }

  recordSiteVisit(): void {
    try {
      if (sessionStorage.getItem(VISIT_SESSION_KEY)) return;
      sessionStorage.setItem(VISIT_SESSION_KEY, '1');
    } catch {
      // ignore
    }

    this.bumpLocalCurrentMonth({ visitorsCount: 1 });
    void apiFetch('/api/analytics/visit', { method: 'POST' }).catch(() => {});
  }

  recordProductInterest(
    productId: string,
    productName: string,
    kind: 'view' | 'enquiry'
  ): void {
    this.bumpLocalCurrentMonth({ interestsCount: 1 });
    const cur = this.stateSignal();
    const nowIso = new Date().toISOString();
    const existing = cur.productInterests.find(
      (i) => i.productId === productId || i.productName === productName
    );
    const productInterests = existing
      ? cur.productInterests.map((i) =>
          i === existing
            ? {
                ...i,
                views: i.views + (kind === 'view' ? 1 : 0),
                enquiries: i.enquiries + (kind === 'enquiry' ? 1 : 0),
                lastInterestedAt: nowIso,
              }
            : i
        )
      : [
          ...cur.productInterests,
          {
            productId,
            productName,
            views: kind === 'view' ? 1 : 0,
            enquiries: kind === 'enquiry' ? 1 : 0,
            lastInterestedAt: nowIso,
          },
        ];
    this.stateSignal.set({ ...cur, productInterests });

    void apiFetch('/api/analytics/interest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, productName, kind }),
    }).catch(() => {});
  }

  async recordIncomingMail(
    payload: Omit<EnquiryMail, 'id' | 'createdAt' | 'status'>
  ): Promise<EnquiryMail> {
    let createdId = `mail-${Date.now()}`;
    let createdAt = new Date().toISOString();
    try {
      const resp = await apiFetch('/api/mails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          ok: boolean;
          id?: string;
          createdAt?: string;
        };
        if (data.ok && data.id) {
          createdId = data.id;
          createdAt = data.createdAt || createdAt;
        }
      }
    } catch {
      // fallback for unit tests
    }

    const created: EnquiryMail = {
      ...payload,
      id: createdId,
      createdAt,
      status: 'New',
    };
    this.bumpLocalCurrentMonth({ mailsCount: 1, interestsCount: 1 });
    this.stateSignal.update((cur) => ({
      ...cur,
      mails: [created, ...cur.mails],
    }));
    return created;
  }

  async revealMailContact(id: string): Promise<void> {
    const resp = await apiFetch(`/api/mails/${encodeURIComponent(id)}/reveal`, {
      method: 'POST',
      headers: this.authHeaders(),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      ok: boolean;
      id: string;
      phone: string;
      email: string;
    };
    if (data.ok) {
      this.stateSignal.update((cur) => ({
        ...cur,
        mails: cur.mails.map((m) =>
          m.id === id
            ? {
                ...m,
                phone: data.phone,
                email: data.email || undefined,
                isMasked: false,
              }
            : m
        ),
      }));
    }
  }

  async updateMailStatus(
    id: string,
    status: EnquiryMail['status']
  ): Promise<void> {
    this.stateSignal.update((cur) => ({
      ...cur,
      mails: cur.mails.map((m) => (m.id === id ? { ...m, status } : m)),
    }));
    try {
      await apiFetch(`/api/mails/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: this.authHeaders(),
        body: JSON.stringify({ status }),
      });
    } catch {
      // ignore
    }
  }

  async deleteMail(id: string): Promise<void> {
    this.stateSignal.update((cur) => ({
      ...cur,
      mails: cur.mails.filter((m) => m.id !== id),
    }));
    try {
      await apiFetch(`/api/mails/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.authHeaders(),
      });
    } catch {
      // ignore
    }
  }
}
