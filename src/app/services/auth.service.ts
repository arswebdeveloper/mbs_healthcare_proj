import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AdminAccessUser,
  AdminUser,
  OtpChallengeResponse,
} from '../models/mbs.models';
import { CryptoService } from './crypto.service';
import { apiFetch } from './api-client';
import { LoadingService } from './loading.service';

const AUTH_STORAGE_KEY = 'mbs_admin_session_v2';
const LEGACY_AUTH_KEY = 'mbs_admin_session_v1';

interface StoredSession {
  csrfToken: string;
  user: AdminUser;
  otpResetPending?: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly crypto = inject(CryptoService);
  private readonly loading = inject(LoadingService);
  private readonly sessionSignal = signal<StoredSession | null>(
    this.loadSession()
  );

  readonly currentAdmin = computed(() => this.sessionSignal()?.user ?? null);
  readonly csrfToken = computed(() => this.sessionSignal()?.csrfToken ?? null);
  readonly isLoggedIn = computed(() => this.sessionSignal() !== null);
  readonly otpResetPending = computed(
    () => this.sessionSignal()?.otpResetPending === true
  );

  constructor() {
    try {
      localStorage.removeItem(LEGACY_AUTH_KEY);
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (this.sessionSignal()) {
      void this.verifySession();
    }
  }

  private loadSession(): StoredSession | null {
    try {
      const raw = sessionStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredSession;
      if (parsed?.csrfToken && parsed?.user?.email) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveSession(session: StoredSession | null): void {
    this.sessionSignal.set(session);
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      if (session) {
        sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } else {
        sessionStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }

  async verifySession(): Promise<boolean> {
    if (!this.isLoggedIn()) return false;
    try {
      const resp = await apiFetch('/api/auth/session');
      if (!resp.ok) {
        this.saveSession(null);
        return false;
      }
      const data = (await resp.json()) as {
        ok: boolean;
        csrfToken?: string;
        otpResetAuthorized?: boolean;
        user?: AdminUser;
      };
      if (data.ok && data.user && data.csrfToken) {
        this.saveSession({
          csrfToken: data.csrfToken,
          user: data.user,
          otpResetPending: Boolean(data.otpResetAuthorized),
        });
        return true;
      }
      this.saveSession(null);
      return false;
    } catch {
      return false;
    }
  }

  async login(email: string, password: string): Promise<AdminUser> {
    const cleanEmail = email.trim().toLowerCase();
    const passwordHash = await this.crypto.sha256Hex(password);

    this.loading.startTask('Verifying encrypted credentials…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        csrfToken: string;
        user: AdminUser;
      }>('/api/auth/login', {
        email: cleanEmail,
        passwordHash,
        ts: Date.now(),
      });

      this.saveSession({ csrfToken: resp.csrfToken, user: resp.user });
      return resp.user;
    } finally {
      this.loading.endTask();
    }
  }

  async changeMyPassword(
    currentPassword: string,
    newPassword: string,
    viaOtpReset = false
  ): Promise<string> {
    const currentPasswordHash = viaOtpReset
      ? ''
      : await this.crypto.sha256Hex(currentPassword);
    const newPasswordHash = await this.crypto.sha256Hex(newPassword);

    this.loading.startTask('Updating encrypted password…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        message: string;
      }>(
        '/api/auth/change-password',
        {
          currentPasswordHash,
          newPasswordHash,
          viaOtpReset,
          ts: Date.now(),
        },
        this.csrfToken()
      );
      const cur = this.sessionSignal();
      if (cur?.otpResetPending) {
        this.saveSession({ ...cur, otpResetPending: false });
      }
      return resp.message;
    } finally {
      this.loading.endTask();
    }
  }

  async requestForgotPasswordOtp(email: string): Promise<OtpChallengeResponse> {
    const cleanEmail = email.trim().toLowerCase();
    this.loading.startTask('Sending 6-digit OTP to your email…');
    try {
      const resp = await this.crypto.encryptedPost<OtpChallengeResponse>(
        '/api/auth/forgot-password/request',
        {
          email: cleanEmail,
          ts: Date.now(),
        }
      );

      return {
        ok: resp.ok,
        challengeId: resp.challengeId,
        expiresInSec: resp.expiresInSec,
        maskedEmail: resp.maskedEmail,
        deliveredVia: resp.deliveredVia,
      };
    } finally {
      this.loading.endTask();
    }
  }

  async verifyForgotPasswordOtp(
    challengeId: string,
    email: string,
    otp: string
  ): Promise<AdminUser> {
    const cleanEmail = email.trim().toLowerCase();
    const otpHash = await this.crypto.sha256Hex(otp.trim());

    this.loading.startTask('Verifying OTP…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        csrfToken: string;
        user: AdminUser;
        otpResetAuthorized?: boolean;
      }>('/api/auth/forgot-password/verify', {
        challengeId,
        email: cleanEmail,
        otpHash,
        ts: Date.now(),
      });

      this.saveSession({
        csrfToken: resp.csrfToken,
        user: resp.user,
        otpResetPending: true,
      });
      return resp.user;
    } finally {
      this.loading.endTask();
    }
  }

  logout(): void {
    const csrf = this.csrfToken();
    const hadSession = this.isLoggedIn();
    this.saveSession(null);
    if (hadSession) {
      void apiFetch('/api/auth/logout', {
        method: 'POST',
        headers: csrf ? { 'X-MBS-CSRF': csrf } : {},
      }).catch(() => {});
    }
  }

  async listAccessUsers(): Promise<AdminAccessUser[]> {
    this.loading.startTask('Loading authorized users…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        users: AdminAccessUser[];
      }>('/api/admin/users/list', { ts: Date.now() }, this.csrfToken());
      return resp.users;
    } finally {
      this.loading.endTask();
    }
  }

  async addAccessUser(payload: {
    name: string;
    email: string;
    role: string;
    password: string;
    hasAccess: boolean;
  }): Promise<AdminAccessUser> {
    const passwordHash = await this.crypto.sha256Hex(payload.password);
    this.loading.startTask('Adding authorized user…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        user: AdminAccessUser;
      }>(
        '/api/admin/users/add',
        {
          name: payload.name.trim(),
          email: payload.email.trim().toLowerCase(),
          role: payload.role.trim() || 'Admin',
          passwordHash,
          hasAccess: payload.hasAccess,
        },
        this.csrfToken()
      );
      return resp.user;
    } finally {
      this.loading.endTask();
    }
  }

  async toggleUserAccess(id: string): Promise<AdminAccessUser> {
    this.loading.startTask('Updating user access…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        user: AdminAccessUser;
      }>('/api/admin/users/toggle-access', { id }, this.csrfToken());
      return resp.user;
    } finally {
      this.loading.endTask();
    }
  }

  async adminResetUserPassword(
    id: string,
    newPassword: string
  ): Promise<AdminAccessUser> {
    const newPasswordHash = await this.crypto.sha256Hex(newPassword);
    this.loading.startTask('Resetting user password…');
    try {
      const resp = await this.crypto.encryptedPost<{
        ok: boolean;
        user: AdminAccessUser;
      }>(
        '/api/admin/users/reset-password',
        { id, newPasswordHash },
        this.csrfToken()
      );
      return resp.user;
    } finally {
      this.loading.endTask();
    }
  }

  async removeAccessUser(id: string): Promise<void> {
    this.loading.startTask('Removing user…');
    try {
      await this.crypto.encryptedPost<{ ok: boolean }>(
        '/api/admin/users/remove',
        { id },
        this.csrfToken()
      );
    } finally {
      this.loading.endTask();
    }
  }
}
