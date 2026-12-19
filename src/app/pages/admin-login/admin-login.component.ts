import { Component, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { safeRedirectAdminPath } from '../../utils/url-safety';

export type LoginViewMode = 'login' | 'forgot-email' | 'forgot-otp';

@Component({
  selector: 'app-admin-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './admin-login.component.html',
  styleUrl: './admin-login.component.scss',
})
export class AdminLoginComponent implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  email = '';
  password = '';
  otp = '';

  readonly mode = signal<LoginViewMode>('login');
  readonly showPassword = signal(false);
  readonly loading = signal(false);
  readonly errorMessage = signal('');
  readonly infoMessage = signal('');
  readonly resetBanner = signal('');
  readonly challengeId = signal('');
  readonly maskedEmail = signal('');

  private errorTimer: ReturnType<typeof setTimeout> | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    if (this.auth.isLoggedIn()) {
      void this.router.navigateByUrl('/admin/dashboard');
    } else if (this.route.snapshot.queryParamMap.get('reset') === 'success') {
      this.resetBanner.set(
        'Password updated successfully! Please sign in with your new password.'
      );
      this.bannerTimer = setTimeout(() => {
        this.resetBanner.set('');
        this.bannerTimer = null;
      }, 4500);
    }
  }

  ngOnDestroy(): void {
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
    }
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
    }
  }

  private showErrorAutoDismiss(msg: string): void {
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
    }
    this.errorMessage.set(msg);
    this.errorTimer = setTimeout(() => {
      this.errorMessage.set('');
      this.errorTimer = null;
    }, 3000);
  }

  switchMode(next: LoginViewMode): void {
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
    this.errorMessage.set('');
    this.infoMessage.set('');
    if (next === 'login') {
      this.otp = '';
      this.challengeId.set('');
    }
    this.mode.set(next);
  }

  async onLogin(): Promise<void> {
    if (!this.email.trim() || !this.password) return;
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
    this.errorMessage.set('');
    this.loading.set(true);

    try {
      await this.auth.login(this.email, this.password);
      const returnUrl = safeRedirectAdminPath(
        this.route.snapshot.queryParamMap.get('returnUrl')
      );
      await this.router.navigateByUrl(returnUrl);
    } catch (err) {
      this.showErrorAutoDismiss(
        err instanceof Error
          ? err.message
          : 'Access denied. Contact your administrator.'
      );
    } finally {
      this.loading.set(false);
    }
  }

  async onRequestOtp(): Promise<void> {
    if (!this.email.trim()) return;
    this.errorMessage.set('');
    this.infoMessage.set('');
    this.loading.set(true);

    try {
      const challenge = await this.auth.requestForgotPasswordOtp(this.email);
      this.challengeId.set(challenge.challengeId);
      this.maskedEmail.set(challenge.maskedEmail);
      this.otp = '';
      this.mode.set('forgot-otp');
      this.infoMessage.set(
        `6-digit OTP sent to ${challenge.maskedEmail}. Please check your email inbox.`
      );
    } catch (err) {
      this.showErrorAutoDismiss(
        err instanceof Error
          ? err.message
          : 'Unable to send password reset OTP.'
      );
    } finally {
      this.loading.set(false);
    }
  }

  async onVerifyOtp(): Promise<void> {
    if (!this.challengeId() || !this.email.trim() || !this.otp.trim()) return;
    this.errorMessage.set('');
    this.loading.set(true);

    try {
      await this.auth.verifyForgotPasswordOtp(
        this.challengeId(),
        this.email,
        this.otp
      );
      await this.router.navigateByUrl('/admin/password?mode=otp-reset');
    } catch (err) {
      this.showErrorAutoDismiss(
        err instanceof Error ? err.message : 'Invalid or expired OTP.'
      );
    } finally {
      this.loading.set(false);
    }
  }
}
