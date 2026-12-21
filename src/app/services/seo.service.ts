import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

interface RouteSeoMeta {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
}

const SITE_ORIGIN = 'https://www.mbshealthcare.co.in';

const ROUTE_SEO_MAP: Record<string, RouteSeoMeta> = {
  '/': {
    title: 'MBS Healthcare | Healthcare Products & Solutions',
    description:
      'MBS Healthcare India — licensed manufacturer and exporter of surgical dressings, Sch F-II absorbent gauze, sterile gauze swabs, gamjee rolls, abdominal mops, bandages, and medical supplies in Thane, Mumbai.',
    robots: 'index, follow, max-image-preview:large',
    canonicalPath: '/',
  },
  '/admin/login': {
    title: 'Administrator Login | MBS Healthcare',
    description:
      'Authorized administrator portal login for MBS Healthcare India.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/login',
  },
  '/admin/dashboard': {
    title: 'Admin Dashboard | MBS Healthcare',
    description:
      'Monthly enquiry, visitor, and product analytics dashboard for MBS Healthcare.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/dashboard',
  },
  '/admin/products': {
    title: 'Manage Products | MBS Healthcare Admin',
    description:
      'Manage surgical dressing catalog items and live stock availability for MBS Healthcare.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/products',
  },
  '/admin/mails': {
    title: 'Enquiry Inbox | MBS Healthcare Admin',
    description:
      'Review and track customer enquiries submitted to MBS Healthcare.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/mails',
  },
  '/admin/users': {
    title: 'User Access Control | MBS Healthcare Admin',
    description:
      'Manage authorized administrator accounts for MBS Healthcare.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/users',
  },
  '/admin/password': {
    title: 'Account Security | MBS Healthcare Admin',
    description: 'Update administrator account password for MBS Healthcare.',
    robots: 'noindex, nofollow',
    canonicalPath: '/admin/password',
  },
};

@Injectable({
  providedIn: 'root',
})
export class SeoService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly doc = inject(DOCUMENT);

  applyForRoute(rawUrl: string): void {
    const cleanPath = rawUrl.split('?')[0].split('#')[0] || '/';
    const isAdmin = cleanPath.startsWith('/admin');
    const cfg =
      ROUTE_SEO_MAP[cleanPath] ??
      (isAdmin ? ROUTE_SEO_MAP['/admin/login'] : ROUTE_SEO_MAP['/']);

    this.title.setTitle(cfg.title);
    this.meta.updateTag({ name: 'description', content: cfg.description });
    this.meta.updateTag({ name: 'robots', content: cfg.robots });
    this.meta.updateTag({ property: 'og:title', content: cfg.title });
    this.meta.updateTag({
      property: 'og:description',
      content: cfg.description,
    });
    this.meta.updateTag({
      property: 'og:url',
      content: `${SITE_ORIGIN}${cfg.canonicalPath}`,
    });
    this.meta.updateTag({ name: 'twitter:title', content: cfg.title });
    this.meta.updateTag({
      name: 'twitter:description',
      content: cfg.description,
    });

    const canonicalEl = this.doc.querySelector(
      'link[rel="canonical"]'
    ) as HTMLLinkElement | null;
    if (canonicalEl) {
      canonicalEl.href = `${SITE_ORIGIN}${cfg.canonicalPath}`;
    }
  }
}
