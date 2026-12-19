import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AnalyticsService } from '../../services/analytics.service';
import { EnquiryMail } from '../../models/mbs.models';

@Component({
  selector: 'app-admin-mails',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-mails.component.html',
  styleUrl: './admin-mails.component.scss',
})
export class AdminMailsComponent implements OnInit {
  readonly analytics = inject(AnalyticsService);

  readonly statusFilter = signal<'All' | EnquiryMail['status']>('All');
  readonly searchQuery = signal('');

  ngOnInit(): void {
    void this.analytics.loadAdminAnalytics();
  }

  readonly filteredMails = computed(() => {
    const st = this.statusFilter();
    const q = this.searchQuery().trim().toLowerCase();
    return this.analytics.mails().filter((m) => {
      if (st !== 'All' && m.status !== st) return false;
      if (!q) return true;
      return `${m.name} ${m.phone} ${m.email || ''} ${m.product || ''} ${m.message}`
        .toLowerCase()
        .includes(q);
    });
  });

  changeStatus(id: string, status: EnquiryMail['status']): void {
    this.analytics.updateMailStatus(id, status);
  }

  deleteMail(id: string): void {
    if (!confirm('Remove this enquiry mail from the inbox?')) return;
    this.analytics.deleteMail(id);
  }

  revealContact(id: string): void {
    void this.analytics.revealMailContact(id);
  }
}
