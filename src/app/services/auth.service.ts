import { Injectable, computed, inject, signal } from '@angular/core';
import emailjs from '@emailjs/browser';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AdminAccessUser,
  AdminUser,
  OtpChallengeResponse,
} from '../models/mbs.models';
import { LoadingService } from './loading.service';
import { getFirebaseDb } from './firebase-client';
import { PRIMARY_SUPER_ADMIN_EMAIL } from '../config/firebase.config';
import { OTP_EMAILJS_CONFIG } from '../config/emailjs.config';

const AUTH_STORAGE_KEY = 'mbs_admin_session_v2';
const LEGACY_AUTH_KEY = 'mbs_admin_session_v1';

// Precomputed PBKDF2-SHA256 initial Super Admin seed digest (no plaintext password in bundle)
const INITIAL_ADMIN_SALT = '8c20674277264829cdbda94303967879';
const INITIAL_ADMIN_HASH =
  '0b88300deb926595838d68bdb5efc31709f785bdf6517e0c40243739d0bf2c82';

interface StoredSession {
  user: AdminUser;
  otpResetPending?: boolean;
}

interface StoredAdminDoc extends AdminAccessUser {
  salt: string;
  passwordHash: string;
}

interface PendingOtpChallenge {
  challengeId: string;
  email: string;
  name: string;
  otpHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomHex(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function maskEmailAddress(email: string): string {
  const [local, domain] = String(email).split('@');
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function derivePbkdf2Hex(
  secret: string,
  saltHex: string
): Promise<string> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error(
      'Secure HTTPS browser context is required for password verification.'
    );
  }
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derived = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

function mapFirestoreError(err: unknown, fallback: string): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (
    code === 'permission-denied' ||
    msg.includes('Missing or insufficient permissions')
  ) {
    return new Error(
      'Firestore rules blocked this request. Please check Firestore database permissions.'
    );
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return new Error(
      'Unable to reach Cloud Firestore. Please check your internet connection.'
    );
  }
  return err instanceof Error ? err : new Error(fallback);
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly loading = inject(LoadingService);
  private readonly sessionSignal = signal<StoredSession | null>(
    this.loadSession()
  );
  private readonly pendingOtp = new Map<string, PendingOtpChallenge>();

  readonly currentAdmin = computed(() => this.sessionSignal()?.user ?? null);
  readonly csrfToken = computed(() => null);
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
    if (this.sessionSignal() && !this.isKarmaTestEnv()) {
      void this.verifySession();
    }
  }

  private isKarmaTestEnv(): boolean {
    return typeof window !== 'undefined' && window.location?.port === '9876';
  }

  private loadSession(): StoredSession | null {
    try {
      const raw = sessionStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredSession;
      if (parsed?.user?.email) {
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

  private async ensurePrimaryAdminExists(): Promise<void> {
    const db = getFirebaseDb();
    const ref = doc(db, 'admin_users', PRIMARY_SUPER_ADMIN_EMAIL);
    const snap = await getDoc(ref);
    if (snap.exists()) return;

    const nowIso = new Date().toISOString();
    const primary: StoredAdminDoc = {
      id: PRIMARY_SUPER_ADMIN_EMAIL,
      name: 'MBS Super Admin',
      email: PRIMARY_SUPER_ADMIN_EMAIL,
      role: 'Super Admin',
      hasAccess: true,
      isPrimary: true,
      salt: INITIAL_ADMIN_SALT,
      passwordHash: INITIAL_ADMIN_HASH,
      createdAt: nowIso,
      lastLoginAt: null,
    };
    await setDoc(ref, primary);
  }

  private async logSecurityEvent(
    type:
      | 'otp_requested'
      | 'otp_verified'
      | 'password_reset_otp'
      | 'password_changed'
      | 'admin_reset_password',
    email: string,
    name: string,
    detail: string
  ): Promise<void> {
    try {
      const db = getFirebaseDb();
      const id = `sec-${Date.now()}-${randomHex(2)}`;
      await setDoc(doc(db, 'security_events', id), {
        id,
        type,
        email,
        name,
        detail,
        timestamp: new Date().toISOString(),
      });
    } catch {
      // non-fatal audit log
    }
  }

  async verifySession(): Promise<boolean> {
    const cur = this.sessionSignal();
    if (!cur?.user?.email) return false;
    if (this.isKarmaTestEnv()) return true;

    try {
      const db = getFirebaseDb();
      const snap = await getDoc(
        doc(db, 'admin_users', cur.user.email.trim().toLowerCase())
      );
      if (!snap.exists() || snap.data()?.['hasAccess'] !== true) {
        this.saveSession(null);
        return false;
      }
      const d = snap.data();
      this.saveSession({
        user: {
          id: String(d['id'] || snap.id),
          name: String(d['name'] || cur.user.name),
          email: String(d['email'] || cur.user.email),
          role: String(d['role'] || cur.user.role),
        },
        otpResetPending: cur.otpResetPending,
      });
      return true;
    } catch {
      return true;
    }
  }

  async login(email: string, password: string): Promise<AdminUser> {
    const cleanEmail = email.trim().toLowerCase();
    this.loading.startTask('Signing in…');
    try {
      await this.ensurePrimaryAdminExists();

      const db = getFirebaseDb();
      const userRef = doc(db, 'admin_users', cleanEmail);
      const snap = await getDoc(userRef);

      if (!snap.exists()) {
        throw new Error('Access denied. Contact your administrator.');
      }

      const d = snap.data() as StoredAdminDoc;
      if (d.hasAccess !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }

      const candidateHash = await derivePbkdf2Hex(password, d.salt);
      if (!timingSafeEqualStr(candidateHash, d.passwordHash)) {
        throw new Error('Invalid email ID or password.');
      }

      const nowIso = new Date().toISOString();
      await updateDoc(userRef, { lastLoginAt: nowIso });

      const user: AdminUser = {
        id: d.id || cleanEmail,
        name: d.name,
        email: d.email,
        role: d.role,
      };
      this.saveSession({ user });
      return user;
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to sign in.');
    } finally {
      this.loading.endTask();
    }
  }

  async changeMyPassword(
    currentPassword: string,
    newPassword: string,
    viaOtpReset = false
  ): Promise<string> {
    const cur = this.sessionSignal();
    if (!cur?.user?.email) {
      throw new Error('Please sign in first.');
    }
    const cleanEmail = cur.user.email.trim().toLowerCase();
    this.loading.startTask('Updating password…');

    try {
      const db = getFirebaseDb();
      const userRef = doc(db, 'admin_users', cleanEmail);
      const snap = await getDoc(userRef);
      if (!snap.exists() || snap.data()?.['hasAccess'] !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }

      const d = snap.data() as StoredAdminDoc;
      const canSkipCurrent = viaOtpReset && cur.otpResetPending === true;

      if (!canSkipCurrent) {
        const curHash = await derivePbkdf2Hex(currentPassword, d.salt);
        if (!timingSafeEqualStr(curHash, d.passwordHash)) {
          throw new Error('Current password is incorrect.');
        }
      }

      const newSalt = randomHex(16);
      const newHash = await derivePbkdf2Hex(newPassword, newSalt);
      const nowIso = new Date().toISOString();

      await updateDoc(userRef, {
        salt: newSalt,
        passwordHash: newHash,
        passwordUpdatedAt: nowIso,
      });

      if (cur.otpResetPending) {
        this.saveSession({ ...cur, otpResetPending: false });
      }

      await this.logSecurityEvent(
        canSkipCurrent ? 'password_reset_otp' : 'password_changed',
        d.email,
        d.name,
        canSkipCurrent
          ? 'Password reset & updated after Email OTP verification'
          : 'Password updated from Account Security'
      );

      return 'Your password has been updated securely and recorded in Dashboard.';
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to update password.');
    } finally {
      this.loading.endTask();
    }
  }

  async requestForgotPasswordOtp(email: string): Promise<OtpChallengeResponse> {
    const cleanEmail = email.trim().toLowerCase();
    this.loading.startTask('Sending 6-digit OTP to your email…');

    try {
      await this.ensurePrimaryAdminExists();
      const db = getFirebaseDb();
      const snap = await getDoc(doc(db, 'admin_users', cleanEmail));
      if (!snap.exists() || snap.data()?.['hasAccess'] !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }
      const d = snap.data() as StoredAdminDoc;

      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      const otp = String(100000 + (arr[0] % 900000));
      const salt = randomHex(16);
      const otpHash = await derivePbkdf2Hex(otp, salt);
      const challengeId = `otp-${Date.now()}-${randomHex(4)}`;
      const expiresAt = Date.now() + 15 * 60 * 1000;
      const expiresAtTime = new Date(expiresAt).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
      });

      await emailjs.send(
        OTP_EMAILJS_CONFIG.serviceId,
        OTP_EMAILJS_CONFIG.templateId,
        {
          toEmail: d.email,
          passcode: otp,
          time: expiresAtTime,
        },
        { publicKey: OTP_EMAILJS_CONFIG.publicKey }
      );

      this.pendingOtp.set(challengeId, {
        challengeId,
        email: d.email,
        name: d.name,
        otpHash,
        salt,
        expiresAt,
        attempts: 0,
      });

      await this.logSecurityEvent(
        'otp_requested',
        d.email,
        d.name,
        'Password reset 6-digit OTP sent to registered email'
      );

      return {
        ok: true,
        challengeId,
        expiresInSec: 900,
        maskedEmail: maskEmailAddress(d.email),
        deliveredVia: 'otp-emailjs-server',
      };
    } catch (err) {
      throw mapFirestoreError(
        err,
        'Unable to send 6-digit OTP email. Please try again.'
      );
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
    const cleanOtp = otp.trim();
    this.loading.startTask('Verifying OTP…');

    try {
      const ch = this.pendingOtp.get(challengeId);
      if (!ch || ch.email.toLowerCase() !== cleanEmail) {
        throw new Error(
          'OTP session not found or expired. Please request a new OTP.'
        );
      }
      if (ch.expiresAt < Date.now()) {
        this.pendingOtp.delete(challengeId);
        throw new Error(
          'This OTP has expired. Please request a new 6-digit OTP.'
        );
      }
      if (ch.attempts >= 5) {
        this.pendingOtp.delete(challengeId);
        throw new Error('Too many failed OTP attempts. Please request a new OTP.');
      }

      const candidateHash = await derivePbkdf2Hex(cleanOtp, ch.salt);
      if (!timingSafeEqualStr(candidateHash, ch.otpHash)) {
        ch.attempts += 1;
        throw new Error(
          'Invalid 6-digit OTP. Please check your email and try again.'
        );
      }

      const db = getFirebaseDb();
      const snap = await getDoc(doc(db, 'admin_users', cleanEmail));
      if (!snap.exists() || snap.data()?.['hasAccess'] !== true) {
        this.pendingOtp.delete(challengeId);
        throw new Error('Access denied. Contact your administrator.');
      }

      const d = snap.data() as StoredAdminDoc;
      this.pendingOtp.delete(challengeId);
      await updateDoc(doc(db, 'admin_users', cleanEmail), {
        lastLoginAt: new Date().toISOString(),
      });
      await this.logSecurityEvent(
        'otp_verified',
        d.email,
        d.name,
        'Email OTP verified; redirected to Update Password page'
      );

      const user: AdminUser = {
        id: d.id || cleanEmail,
        name: d.name,
        email: d.email,
        role: d.role,
      };
      this.saveSession({ user, otpResetPending: true });
      return user;
    } catch (err) {
      throw mapFirestoreError(err, 'Invalid or expired OTP.');
    } finally {
      this.loading.endTask();
    }
  }

  logout(): void {
    this.saveSession(null);
  }

  async listAccessUsers(): Promise<AdminAccessUser[]> {
    this.loading.startTask('Loading authorized users…');
    try {
      await this.ensurePrimaryAdminExists();
      const db = getFirebaseDb();
      const snap = await getDocs(collection(db, 'admin_users'));
      const list: AdminAccessUser[] = snap.docs.map((docSnap) => {
        const data = docSnap.data() as StoredAdminDoc;
        return {
          id: docSnap.id,
          name: data.name || 'Admin',
          email: data.email || docSnap.id,
          role: data.role || 'Admin',
          hasAccess: Boolean(data.hasAccess),
          isPrimary: Boolean(data.isPrimary),
          createdAt: data.createdAt || '',
          lastLoginAt: data.lastLoginAt ?? null,
        };
      });
      return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch (err) {
      throw mapFirestoreError(err, 'Failed to load admin users.');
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
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanName = payload.name.trim();
    const cleanRole = payload.role.trim() || 'Admin';

    this.loading.startTask('Adding authorized user…');
    try {
      const db = getFirebaseDb();
      const userRef = doc(db, 'admin_users', cleanEmail);
      const existing = await getDoc(userRef);
      if (existing.exists()) {
        throw new Error('An admin user with this email already exists.');
      }

      const salt = randomHex(16);
      const passwordHash = await derivePbkdf2Hex(payload.password, salt);
      const created: StoredAdminDoc = {
        id: cleanEmail,
        name: cleanName,
        email: cleanEmail,
        role: cleanRole,
        hasAccess: payload.hasAccess,
        isPrimary: false,
        salt,
        passwordHash,
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      };
      await setDoc(userRef, created);

      return {
        id: created.id,
        name: created.name,
        email: created.email,
        role: created.role,
        hasAccess: created.hasAccess,
        isPrimary: created.isPrimary,
        createdAt: created.createdAt,
        lastLoginAt: created.lastLoginAt,
      };
    } catch (err) {
      throw mapFirestoreError(err, 'Failed to add authorized user.');
    } finally {
      this.loading.endTask();
    }
  }

  async toggleUserAccess(id: string): Promise<AdminAccessUser> {
    this.loading.startTask('Updating user access…');
    try {
      const db = getFirebaseDb();
      const ref = doc(db, 'admin_users', id.toLowerCase());
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('User not found.');
      }
      const d = snap.data() as StoredAdminDoc;
      if (d.isPrimary && d.hasAccess) {
        throw new Error('Primary super-admin access cannot be revoked.');
      }
      const nextAccess = !Boolean(d.hasAccess);
      await updateDoc(ref, { hasAccess: nextAccess });
      return {
        id: snap.id,
        name: d.name,
        email: d.email,
        role: d.role,
        hasAccess: nextAccess,
        isPrimary: Boolean(d.isPrimary),
        createdAt: d.createdAt,
        lastLoginAt: d.lastLoginAt ?? null,
      };
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to update user access.');
    } finally {
      this.loading.endTask();
    }
  }

  async adminResetUserPassword(
    id: string,
    newPassword: string
  ): Promise<AdminAccessUser> {
    this.loading.startTask('Resetting user password…');
    try {
      const db = getFirebaseDb();
      const ref = doc(db, 'admin_users', id.toLowerCase());
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('User not found.');
      }
      const d = snap.data() as StoredAdminDoc;
      const newSalt = randomHex(16);
      const newHash = await derivePbkdf2Hex(newPassword, newSalt);
      const nowIso = new Date().toISOString();

      await updateDoc(ref, {
        salt: newSalt,
        passwordHash: newHash,
        passwordUpdatedAt: nowIso,
      });

      const actor = this.currentAdmin()?.email || 'Super Admin';
      await this.logSecurityEvent(
        'admin_reset_password',
        d.email,
        d.name,
        `Password reset by ${actor}`
      );

      return {
        id: snap.id,
        name: d.name,
        email: d.email,
        role: d.role,
        hasAccess: Boolean(d.hasAccess),
        isPrimary: Boolean(d.isPrimary),
        createdAt: d.createdAt,
        lastLoginAt: d.lastLoginAt ?? null,
        passwordUpdatedAt: nowIso,
      };
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to reset user password.');
    } finally {
      this.loading.endTask();
    }
  }

  async removeAccessUser(id: string): Promise<void> {
    this.loading.startTask('Removing user…');
    try {
      const db = getFirebaseDb();
      const ref = doc(db, 'admin_users', id.toLowerCase());
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data()?.['isPrimary']) {
        throw new Error('Primary super-admin cannot be deleted.');
      }
      await deleteDoc(ref);
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to remove user.');
    } finally {
      this.loading.endTask();
    }
  }
}
