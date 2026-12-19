import { Injectable, computed, signal } from '@angular/core';

@Injectable({
  providedIn: 'root',
})
export class LoadingService {
  private readonly activeRequests = signal(0);
  private readonly routeLoadingSignal = signal(false);
  private readonly appBootingSignal = signal(true);
  private readonly labelSignal = signal('Loading MBS Healthcare…');

  readonly isLoading = computed(
    () => this.activeRequests() > 0 || this.routeLoadingSignal()
  );
  readonly isBooting = this.appBootingSignal.asReadonly();
  readonly label = this.labelSignal.asReadonly();

  finishBoot(): void {
    setTimeout(() => {
      this.appBootingSignal.set(false);
    }, 550);
  }

  setRouteLoading(loading: boolean, label = 'Loading view…'): void {
    this.routeLoadingSignal.set(loading);
    if (loading) {
      this.labelSignal.set(label);
    }
  }

  startTask(label = 'Loading data…'): void {
    this.labelSignal.set(label);
    this.activeRequests.update((n) => n + 1);
  }

  endTask(): void {
    this.activeRequests.update((n) => Math.max(0, n - 1));
  }
}
