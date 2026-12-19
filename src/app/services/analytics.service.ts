import { Injectable, computed, inject, signal } from '@angular/core';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  EnquiryMail,
  MonthlyMetric,
  ProductInterest,
  SecurityEvent,
} from '../models/mbs.models';
import { AuthService } from './auth.service';
import { LoadingService } from './loading.service';
import { getFirebaseDb } from './firebase-client';
import { sanitizeField, sanitizePhone } from '../utils/url-safety';

const LEGACY_ANALYTICS_KEY = 'mbs_analytics_v1';
const VISIT_SESSION_KEY = 'mbs_visit_recorded_v2';

interface AnalyticsState {
  monthly: MonthlyMetric[];
  mails: EnquiryMail[];
  productInterests: ProductInterest[];
  securityEvents?: SecurityEvent[];
}

function maskEmailAddress(email: string): string {
  const [local, domain] = String(email).split('@');
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function maskPhoneNumber(phone: string): string {
  const str = String(phone || '').trim();
  if (str.length <= 4) return '****';
  return `${str.slice(0, Math.min(3, str.length - 4))} ******${str.slice(-4)}`;
}

function safeDocKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .slice(0, 80);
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
    try {
      localStorage.removeItem(LEGACY_ANALYTICS_KEY);
    } catch {
      // ignore
    }
  }

  private isKarmaTestEnv(): boolean {
    return typeof window !== 'undefined' && window.location?.port === '9876';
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

  async loadAdminAnalytics(): Promise<void> {
    if (!this.auth.isLoggedIn() || this.isKarmaTestEnv()) return;
    this.loadingDataSignal.set(true);
    this.loadingSvc.startTask('Loading monthly analytics…');
    try {
      const db = getFirebaseDb();
      const [monthlySnap, mailsSnap, interestsSnap, eventsSnap] =
        await Promise.all([
          getDocs(collection(db, 'analytics_monthly')),
          getDocs(query(collection(db, 'mails'), orderBy('createdAt', 'desc'))),
          getDocs(collection(db, 'product_interests')),
          getDocs(
            query(
              collection(db, 'security_events'),
              orderBy('timestamp', 'desc'),
              limit(30)
            )
          ),
        ]);

      const now = new Date();
      const curKey = this.getMonthKey(now);
      let monthly: MonthlyMetric[] = monthlySnap.docs
        .map((d) => {
          const data = d.data();
          return {
            monthKey: String(data['monthKey'] || d.id),
            label: String(data['label'] || d.id),
            visitorsCount: Number(data['visitorsCount'] || 0),
            interestsCount: Number(data['interestsCount'] || 0),
            mailsCount: Number(data['mailsCount'] || 0),
          };
        })
        .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
        .slice(-12);

      if (!monthly.some((m) => m.monthKey === curKey)) {
        monthly = [
          ...monthly,
          {
            monthKey: curKey,
            label: this.getMonthLabel(now),
            visitorsCount: 0,
            interestsCount: 0,
            mailsCount: 0,
          },
        ].slice(-12);
      }

      const mails: EnquiryMail[] = mailsSnap.docs.map((d) => {
        const m = d.data() as EnquiryMail;
        return {
          ...m,
          id: d.id,
          phone: maskPhoneNumber(m.phone),
          email: m.email ? maskEmailAddress(m.email) : undefined,
          isMasked: true,
        };
      });

      const productInterests: ProductInterest[] = interestsSnap.docs.map((d) => {
        const p = d.data() as ProductInterest;
        return {
          productId: String(p.productId || d.id),
          productName: String(p.productName || ''),
          views: Number(p.views || 0),
          enquiries: Number(p.enquiries || 0),
          lastInterestedAt: String(p.lastInterestedAt || ''),
        };
      });

      const securityEvents: SecurityEvent[] = eventsSnap.docs.map(
        (d) => ({ ...(d.data() as SecurityEvent), id: d.id })
      );

      this.stateSignal.set({
        monthly,
        mails,
        productInterests,
        securityEvents,
      });
    } catch {
      // ignore offline or uninitialized errors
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
    if (this.isKarmaTestEnv()) return;

    const now = new Date();
    const monthKey = this.getMonthKey(now);
    const db = getFirebaseDb();
    void setDoc(
      doc(db, 'analytics_monthly', monthKey),
      {
        monthKey,
        label: this.getMonthLabel(now),
        visitorsCount: increment(1),
        interestsCount: increment(0),
        mailsCount: increment(0),
      },
      { merge: true }
    ).catch(() => {});
  }

  recordProductInterest(
    productId: string,
    productName: string,
    kind: 'view' | 'enquiry'
  ): void {
    const cleanName = sanitizeField(productName, 160);
    if (!cleanName) return;

    this.bumpLocalCurrentMonth({ interestsCount: 1 });
    const cur = this.stateSignal();
    const nowIso = new Date().toISOString();
    const existing = cur.productInterests.find(
      (i) => i.productId === productId || i.productName === cleanName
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
            productName: cleanName,
            views: kind === 'view' ? 1 : 0,
            enquiries: kind === 'enquiry' ? 1 : 0,
            lastInterestedAt: nowIso,
          },
        ];
    this.stateSignal.set({ ...cur, productInterests });

    if (this.isKarmaTestEnv()) return;

    const now = new Date();
    const monthKey = this.getMonthKey(now);
    const db = getFirebaseDb();
    void setDoc(
      doc(db, 'analytics_monthly', monthKey),
      {
        monthKey,
        label: this.getMonthLabel(now),
        visitorsCount: increment(0),
        interestsCount: increment(1),
        mailsCount: increment(0),
      },
      { merge: true }
    ).catch(() => {});

    const interestKey = safeDocKey(productId || cleanName);
    void setDoc(
      doc(db, 'product_interests', interestKey),
      {
        productId: productId || interestKey,
        productName: cleanName,
        views: increment(kind === 'view' ? 1 : 0),
        enquiries: increment(kind === 'enquiry' ? 1 : 0),
        lastInterestedAt: nowIso,
      },
      { merge: true }
    ).catch(() => {});
  }

  async recordIncomingMail(
    payload: Omit<EnquiryMail, 'id' | 'createdAt' | 'status'>
  ): Promise<EnquiryMail> {
    const id = `mail-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date();
    const createdAt = now.toISOString();

    const cleanName = sanitizeField(payload.name, 120);
    const cleanPhone = sanitizePhone(payload.phone);
    const cleanMessage = sanitizeField(payload.message, 1500);

    const created: EnquiryMail = {
      name: cleanName,
      phone: cleanPhone,
      email: payload.email ? sanitizeField(payload.email, 160) : undefined,
      product: payload.product
        ? sanitizeField(payload.product, 160)
        : undefined,
      quantity: payload.quantity
        ? sanitizeField(payload.quantity, 80)
        : undefined,
      message: cleanMessage,
      source: payload.source,
      id,
      createdAt,
      status: 'New',
    };

    if (!this.isKarmaTestEnv()) {
      try {
        const db = getFirebaseDb();
        const docPayload: Record<string, unknown> = {
          id: created.id,
          name: created.name,
          phone: created.phone,
          message: created.message,
          source: created.source,
          createdAt: created.createdAt,
          status: created.status,
        };
        if (created.email) docPayload['email'] = created.email;
        if (created.product) docPayload['product'] = created.product;
        if (created.quantity) docPayload['quantity'] = created.quantity;

        await setDoc(doc(db, 'mails', created.id), docPayload);

        const monthKey = this.getMonthKey(now);
        await setDoc(
          doc(db, 'analytics_monthly', monthKey),
          {
            monthKey,
            label: this.getMonthLabel(now),
            visitorsCount: increment(0),
            interestsCount: increment(1),
            mailsCount: increment(1),
          },
          { merge: true }
        );

        if (created.product) {
          const interestKey = safeDocKey(created.product);
          await setDoc(
            doc(db, 'product_interests', interestKey),
            {
              productId: interestKey,
              productName: created.product,
              views: increment(0),
              enquiries: increment(1),
              lastInterestedAt: createdAt,
            },
            { merge: true }
          );
        }
      } catch {
        // continue gracefully even if Firestore not yet initialized
      }
    }

    this.bumpLocalCurrentMonth({ mailsCount: 1, interestsCount: 1 });
    this.stateSignal.update((cur) => ({
      ...cur,
      mails: [created, ...cur.mails],
    }));
    return created;
  }

  async revealMailContact(id: string): Promise<void> {
    if (this.isKarmaTestEnv()) return;
    try {
      const db = getFirebaseDb();
      const snap = await getDoc(doc(db, 'mails', id));
      if (!snap.exists()) return;
      const data = snap.data() as EnquiryMail;

      const actor = this.auth.currentAdmin();
      const secId = `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      void setDoc(doc(db, 'security_events', secId), {
        id: secId,
        type: 'pii_revealed',
        email: actor?.email || 'admin',
        name: actor?.name || 'Admin',
        detail: `Revealed customer contact for enquiry ${id}`,
        timestamp: new Date().toISOString(),
      }).catch(() => {});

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
    } catch {
      // ignore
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
    if (this.isKarmaTestEnv()) return;
    try {
      await updateDoc(doc(getFirebaseDb(), 'mails', id), { status });
    } catch {
      // ignore
    }
  }

  async deleteMail(id: string): Promise<void> {
    this.stateSignal.update((cur) => ({
      ...cur,
      mails: cur.mails.filter((m) => m.id !== id),
    }));
    if (this.isKarmaTestEnv()) return;
    try {
      await deleteDoc(doc(getFirebaseDb(), 'mails', id));
    } catch {
      // ignore
    }
  }
}
