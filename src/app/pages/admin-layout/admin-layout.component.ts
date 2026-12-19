import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { AnalyticsService } from '../../services/analytics.service';
import { ProductService } from '../../services/product.service';
import { ThemeService } from '../../services/theme.service';

@Component({
  selector: 'app-admin-layout',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './admin-layout.component.html',
  styleUrl: './admin-layout.component.scss',
})
export class AdminLayoutComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  readonly analytics = inject(AnalyticsService);
  readonly products = inject(ProductService);
  readonly themeService = inject(ThemeService);
  private readonly router = inject(Router);

  readonly sidebarOpen = signal(false);

  ngOnInit(): void {
    void this.analytics.loadAdminAnalytics();
    void this.products.refreshFromServer();
  }

  ngOnDestroy(): void {
    // Require re-login whenever the administrator leaves the /admin portal
    if (this.auth.isLoggedIn()) {
      this.auth.logout();
    }
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/admin/login');
  }
}
