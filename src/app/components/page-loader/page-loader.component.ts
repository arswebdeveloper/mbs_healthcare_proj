import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LoadingService } from '../../services/loading.service';

@Component({
  selector: 'app-page-loader',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (loading.isBooting()) {
      <div class="boot-splash" aria-label="Loading application">
        <div class="splash-card">
          <div class="pulse-ring"></div>
          <div class="splash-logo">
            <img src="assets/images/logo.jpg" alt="MBS Healthcare" />
          </div>
          <div class="splash-title">MBS Healthcare</div>
          <div class="splash-sub">Surgical Dressings &amp; Hospital Supply</div>
          <div class="progress-track">
            <div class="progress-bar"></div>
          </div>
        </div>
      </div>
    }

    @if (!loading.isBooting() && loading.isLoading()) {
      <div class="route-loader-bar" aria-hidden="true">
        <div class="route-loader-fill"></div>
      </div>
      <div class="data-toast-loader" role="status">
        <span class="mini-spinner"></span>
        <span>{{ loading.label() }}</span>
      </div>
    }
  `,
  styles: [
    `
      .boot-splash {
        position: fixed;
        inset: 0;
        z-index: 9999;
        display: grid;
        place-items: center;
        background: radial-gradient(circle at 20% 20%, #1b3654, #091321 75%);
        color: #fff;
        animation: fadeIn 0.2s ease;
      }
      .splash-card {
        position: relative;
        text-align: center;
        padding: 36px 32px;
        display: grid;
        justify-items: center;
        gap: 10px;
      }
      .pulse-ring {
        position: absolute;
        top: 22px;
        width: 118px;
        height: 118px;
        border-radius: 50%;
        border: 2px solid rgba(232, 86, 30, 0.55);
        animation: ringPulse 1.6s ease-out infinite;
      }
      .splash-logo {
        width: 92px;
        height: 92px;
        border-radius: 50%;
        background: #fff;
        display: grid;
        place-items: center;
        padding: 10px;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.4);
        position: relative;
        z-index: 1;
      }
      .splash-logo img {
        width: 100%;
        height: 100%;
        object-fit: contain;
      }
      .splash-title {
        font-size: 24px;
        font-weight: 800;
        letter-spacing: 0.5px;
        margin-top: 8px;
      }
      .splash-sub {
        font-size: 13px;
        color: #c9a56a;
        letter-spacing: 1.4px;
        text-transform: uppercase;
      }
      .progress-track {
        width: 220px;
        height: 4px;
        background: rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        overflow: hidden;
        margin-top: 8px;
      }
      .progress-bar {
        width: 55%;
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, #e8561e, #c9a56a);
        animation: slideBar 1s ease-in-out infinite;
      }
      .route-loader-bar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 3px;
        z-index: 9998;
        background: rgba(232, 86, 30, 0.16);
        overflow: hidden;
      }
      .route-loader-fill {
        width: 45%;
        height: 100%;
        background: linear-gradient(90deg, #e8561e, #c9a56a, #e8561e);
        animation: slideBar 0.9s ease-in-out infinite;
      }
      .data-toast-loader {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 9997;
        background: rgba(15, 28, 46, 0.92);
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.15);
        backdrop-filter: blur(8px);
        padding: 8px 16px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        font-size: 13px;
        font-weight: 600;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
      }
      .mini-spinner {
        width: 15px;
        height: 15px;
        border-radius: 50%;
        border: 2px solid rgba(255, 255, 255, 0.25);
        border-top-color: #e8561e;
        animation: spin 0.7s linear infinite;
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
      @keyframes slideBar {
        0% {
          transform: translateX(-100%);
        }
        100% {
          transform: translateX(260%);
        }
      }
      @keyframes ringPulse {
        0% {
          transform: scale(0.82);
          opacity: 0.9;
        }
        100% {
          transform: scale(1.42);
          opacity: 0;
        }
      }
      @keyframes fadeIn {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `,
  ],
})
export class PageLoaderComponent {
  readonly loading = inject(LoadingService);
}
