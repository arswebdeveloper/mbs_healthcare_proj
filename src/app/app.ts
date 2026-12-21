import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterOutlet,
} from '@angular/router';
import { Subscription } from 'rxjs';
import { PageLoaderComponent } from './components/page-loader/page-loader.component';
import { LoadingService } from './services/loading.service';
import { ThemeService } from './services/theme.service';
import { SeoService } from './services/seo.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, PageLoaderComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly loading = inject(LoadingService);
  private readonly seo = inject(SeoService);
  // Ensure ThemeService initializes on boot
  readonly themeService = inject(ThemeService);

  private navSub: Subscription | null = null;

  ngOnInit(): void {
    this.loading.finishBoot();
    this.seo.applyForRoute(this.router.url);
    this.navSub = this.router.events.subscribe((ev) => {
      if (ev instanceof NavigationStart) {
        this.loading.setRouteLoading(true, 'Loading page…');
      } else if (ev instanceof NavigationEnd) {
        this.loading.setRouteLoading(false);
        this.seo.applyForRoute(ev.urlAfterRedirects || ev.url);
      } else if (
        ev instanceof NavigationCancel ||
        ev instanceof NavigationError
      ) {
        this.loading.setRouteLoading(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.navSub?.unsubscribe();
  }
}
