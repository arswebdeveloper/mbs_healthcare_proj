import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AnalyticsService } from '../../services/analytics.service';
import { ProductService } from '../../services/product.service';
import { MonthlyMetric } from '../../models/mbs.models';

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './admin-dashboard.component.html',
  styleUrl: './admin-dashboard.component.scss',
})
export class AdminDashboardComponent implements OnInit {
  readonly analytics = inject(AnalyticsService);
  readonly products = inject(ProductService);

  ngOnInit(): void {
    void this.analytics.loadAdminAnalytics();
  }

  readonly rangeMonths = signal<6 | 12>(12);
  readonly showVisitors = signal(true);
  readonly showInterests = signal(true);
  readonly showMails = signal(true);
  readonly hoveredMonth = signal<MonthlyMetric | null>(null);

  readonly visibleMonths = computed(() => {
    const all = this.analytics.monthlyMetrics();
    return this.rangeMonths() === 6 ? all.slice(-6) : all;
  });

  readonly maxVisitorsOrInterests = computed(() => {
    let max = 100;
    for (const m of this.visibleMonths()) {
      if (this.showVisitors() && m.visitorsCount > max) max = m.visitorsCount;
      if (this.showInterests() && m.interestsCount > max) max = m.interestsCount;
    }
    return Math.ceil(max / 100) * 100;
  });

  readonly maxMails = computed(() => {
    let max = 20;
    for (const m of this.visibleMonths()) {
      if (m.mailsCount > max) max = m.mailsCount;
    }
    return Math.ceil(max / 20) * 20;
  });

  readonly currentConversionRate = computed(() => {
    const cur = this.analytics.currentMonthMetric();
    if (!cur || cur.visitorsCount === 0) return '0.0';
    return ((cur.interestsCount / cur.visitorsCount) * 100).toFixed(1);
  });

  barHeight(value: number, max: number): number {
    if (max <= 0) return 0;
    return Math.max(4, Math.round((value / max) * 100));
  }

  conversionPct(m: MonthlyMetric): string {
    if (!m.visitorsCount) return '0.0%';
    return ((m.mailsCount / m.visitorsCount) * 100).toFixed(1) + '%';
  }
}
