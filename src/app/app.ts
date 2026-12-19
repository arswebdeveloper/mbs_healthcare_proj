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
  // Ensure ThemeService initializes on boot
  readonly themeService = inject(ThemeService);

  private navSub: Subscription | null = null;

  ngOnInit(): void {
    this.loading.finishBoot();
    this.navSub = this.router.events.subscribe((ev) => {
      if (ev instanceof NavigationStart) {
        this.loading.setRouteLoading(true, 'Loading page…');
      } else if (
        ev instanceof NavigationEnd ||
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
