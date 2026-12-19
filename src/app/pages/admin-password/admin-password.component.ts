import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { AnalyticsService } from '../../services/analytics.service';
import { evaluatePasswordPolicy } from '../../utils/password-policy';

@Component({
  selector: 'app-admin-password',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './admin-password.component.html',
  styleUrl: './admin-password.component.scss',
})
export class AdminPasswordComponent {
  readonly auth = inject(AuthService);
  private readonly analytics = inject(AnalyticsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly isOtpResetMode = computed(
    () =>
      this.auth.otpResetPending() ||
      this.route.snapshot.queryParamMap.get('mode') === 'otp-reset'
  );

  currentPassword = '';
  readonly newPasswordSignal = signal('');
  confirmPassword = '';

  readonly showCurrent = signal(false);
  readonly showNew = signal(false);
  readonly showConfirm = signal(false);
  readonly saving = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');

  readonly policy = computed(() =>
    evaluatePasswordPolicy(this.newPasswordSignal())
  );

  async onChangePassword(): Promise<void> {
    this.errorMessage.set('');
    this.successMessage.set('');

    const viaOtpReset = this.isOtpResetMode();
    const newPw = this.newPasswordSignal();
    if (!this.policy().valid) {
      this.errorMessage.set(
        'New password does not meet the standard password policy.'
      );
      return;
    }
    if (newPw !== this.confirmPassword) {
      this.errorMessage.set('New password and confirmation do not match.');
      return;
    }

    this.saving.set(true);
    try {
      const msg = await this.auth.changeMyPassword(
        this.currentPassword,
        newPw,
        viaOtpReset
      );
      await this.analytics.loadAdminAnalytics();
      this.currentPassword = '';
      this.newPasswordSignal.set('');
      this.confirmPassword = '';

      if (viaOtpReset) {
        this.auth.logout();
        await this.router.navigate(['/admin/login'], {
          queryParams: { reset: 'success' },
        });
        return;
      }

      this.successMessage.set(msg);
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Unable to update password.'
      );
    } finally {
      this.saving.set(false);
    }
  }
}
