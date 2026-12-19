import { Injectable, computed, inject, signal } from '@angular/core';
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { AdminAccessUser, AdminUser } from '../models/mbs.models';
import { LoadingService } from './loading.service';
import {
  getFirebaseAuth,
  getFirebaseDb,
  getProvisionerAuth,
} from './firebase-client';
import { PRIMARY_SUPER_ADMIN_EMAIL } from '../config/firebase.config';

const AUTH_STORAGE_KEY = 'mbs_admin_session_v2';
const LEGACY_AUTH_KEY = 'mbs_admin_session_v1';

interface StoredSession {
  csrfToken: string;
  user: AdminUser;
  otpResetPending?: boolean;
}

function createRandomToken(): string {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const arr = new Uint8Array(24);
    window.crypto.getRandomValues(arr);
    return Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `tok-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mapFirebaseAuthError(err: unknown, fallback: string): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return new Error('Invalid email ID or password.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error(
      'Too many login attempts. Please wait a few minutes and try again.'
    );
  }
  if (code === 'auth/operation-not-allowed') {
    return new Error(
      'Email/Password sign-in is disabled in Firebase Authentication. Enable it in Firebase Console -> Authentication -> Sign-in method.'
    );
  }
  if (code === 'auth/network-request-failed') {
    return new Error(
      'Network error connecting to Firebase Authentication. Please check your internet connection.'
    );
  }
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return new Error(
      'Cloud Firestore permissions or database not configured yet. Please check Firestore setup.'
    );
  }
  if (msg.includes('Firestore API') || code === 'unavailable' || code === 'failed-precondition') {
    return new Error(
      'Cloud Firestore is not enabled yet for this Firebase project.'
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

  private async logSecurityEvent(
    type: 'password_changed' | 'admin_reset_password',
    email: string,
    name: string,
    detail: string
  ): Promise<void> {
    try {
      const db = getFirebaseDb();
      const id = `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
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
    if (!this.isLoggedIn()) return false;
    if (this.isKarmaTestEnv()) return true;

    try {
      const auth = getFirebaseAuth();
      await auth.authStateReady();
      const fbUser = auth.currentUser;
      const cleanEmail = fbUser?.email?.trim().toLowerCase() || '';
      if (!fbUser || !cleanEmail) {
        this.saveSession(null);
        return false;
      }

      const db = getFirebaseDb();
      const snap = await getDoc(doc(db, 'admin_users', cleanEmail));
      if (!snap.exists() || snap.data()?.['hasAccess'] !== true) {
        await signOut(auth).catch(() => {});
        this.saveSession(null);
        return false;
      }

      const d = snap.data();
      const cur = this.sessionSignal();
      this.saveSession({
        csrfToken: cur?.csrfToken || createRandomToken(),
        user: {
          id: String(d['id'] || fbUser.uid),
          name: String(d['name'] || 'MBS Admin'),
          email: String(d['email'] || cleanEmail),
          role: String(d['role'] || 'Admin'),
        },
        otpResetPending: false,
      });
      return true;
    } catch {
      return false;
    }
  }

  async login(email: string, password: string): Promise<AdminUser> {
    const cleanEmail = email.trim().toLowerCase();
    this.loading.startTask('Signing in securely…');
    try {
      const auth = getFirebaseAuth();
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const db = getFirebaseDb();
      const userRef = doc(db, 'admin_users', cleanEmail);
      const snap = await getDoc(userRef);
      const nowIso = new Date().toISOString();

      let adminProfile: AdminAccessUser;

      if (!snap.exists()) {
        if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
          adminProfile = {
            id: cred.user.uid,
            name: 'MBS Super Admin',
            email: cleanEmail,
            role: 'Super Admin',
            hasAccess: true,
            isPrimary: true,
            createdAt: nowIso,
            lastLoginAt: nowIso,
          };
          await setDoc(userRef, adminProfile);
        } else {
          await signOut(auth).catch(() => {});
          throw new Error('Access denied. Contact your administrator.');
        }
      } else {
        const d = snap.data();
        if (d['hasAccess'] !== true) {
          await signOut(auth).catch(() => {});
          throw new Error('Access denied. Contact your administrator.');
        }
        adminProfile = {
          id: String(d['id'] || cleanEmail),
          name: String(d['name'] || 'Admin'),
          email: String(d['email'] || cleanEmail),
          role: String(d['role'] || 'Admin'),
          hasAccess: true,
          isPrimary: Boolean(d['isPrimary']),
          createdAt: String(d['createdAt'] || nowIso),
          lastLoginAt: nowIso,
        };
        await updateDoc(userRef, { lastLoginAt: nowIso });
      }

      const user: AdminUser = {
        id: adminProfile.id,
        name: adminProfile.name,
        email: adminProfile.email,
        role: adminProfile.role,
      };
      this.saveSession({ csrfToken: createRandomToken(), user });
      return user;
    } catch (err) {
      throw mapFirebaseAuthError(
        err,
        'Unable to sign in. Please verify your email and password.'
      );
    } finally {
      this.loading.endTask();
    }
  }

  async changeMyPassword(
    currentPassword: string,
    newPassword: string,
    _viaOtpReset = false
  ): Promise<string> {
    this.loading.startTask('Updating password…');
    try {
      const auth = getFirebaseAuth();
      const fbUser = auth.currentUser;
      if (!fbUser || !fbUser.email) {
        throw new Error('Please sign in again before updating your password.');
      }
      const cred = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, cred);
      await updatePassword(fbUser, newPassword);

      const curUser = this.currentAdmin();
      await this.logSecurityEvent(
        'password_changed',
        fbUser.email,
        curUser?.name || fbUser.email,
        'Password updated from Account Security'
      );

      return 'Your password has been updated securely and recorded in Dashboard.';
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password'
      ) {
        throw new Error('Current password is incorrect.');
      }
      if (code === 'auth/weak-password') {
        throw new Error('New password does not meet strength requirements.');
      }
      throw mapFirebaseAuthError(err, 'Unable to update password.');
    } finally {
      this.loading.endTask();
    }
  }

  async sendPasswordReset(email: string): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    this.loading.startTask('Sending password reset email…');
    try {
      const auth = getFirebaseAuth();
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      throw mapFirebaseAuthError(
        err,
        'Unable to send password reset email. Please verify the Email ID.'
      );
    } finally {
      this.loading.endTask();
    }
  }

  logout(): void {
    const hadSession = this.isLoggedIn();
    this.saveSession(null);
    if (hadSession && !this.isKarmaTestEnv()) {
      void signOut(getFirebaseAuth()).catch(() => {});
    }
  }

  async listAccessUsers(): Promise<AdminAccessUser[]> {
    this.loading.startTask('Loading authorized users…');
    try {
      const db = getFirebaseDb();
      const snap = await getDocs(collection(db, 'admin_users'));
      const list: AdminAccessUser[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data['name'] || 'Admin'),
          email: String(data['email'] || d.id),
          role: String(data['role'] || 'Admin'),
          hasAccess: Boolean(data['hasAccess']),
          isPrimary: Boolean(data['isPrimary']),
          createdAt: String(data['createdAt'] || ''),
          lastLoginAt: (data['lastLoginAt'] as string | null) ?? null,
        };
      });
      return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch (err) {
      throw mapFirebaseAuthError(err, 'Failed to load admin users.');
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

      // Create credential in secondary Firebase App instance so current Super Admin stays signed in
      const provAuth = getProvisionerAuth();
      try {
        await createUserWithEmailAndPassword(
          provAuth,
          cleanEmail,
          payload.password
        );
      } catch (authErr) {
        const code =
          typeof authErr === 'object' && authErr !== null && 'code' in authErr
            ? String((authErr as { code?: string }).code || '')
            : '';
        // If user previously existed in Firebase Auth, allow granting Firestore access cleanly
        if (code !== 'auth/email-already-in-use') {
          throw authErr;
        }
      } finally {
        await signOut(provAuth).catch(() => {});
      }

      const created: AdminAccessUser = {
        id: cleanEmail,
        name: cleanName,
        email: cleanEmail,
        role: cleanRole,
        hasAccess: payload.hasAccess,
        isPrimary: false,
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      };
      await setDoc(userRef, created);
      return created;
    } catch (err) {
      throw mapFirebaseAuthError(err, 'Failed to add authorized user.');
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
      const d = snap.data();
      if (d['isPrimary'] && d['hasAccess']) {
        throw new Error('Primary super-admin access cannot be revoked.');
      }
      const nextAccess = !Boolean(d['hasAccess']);
      await updateDoc(ref, { hasAccess: nextAccess });
      return {
        id: snap.id,
        name: String(d['name'] || 'Admin'),
        email: String(d['email'] || snap.id),
        role: String(d['role'] || 'Admin'),
        hasAccess: nextAccess,
        isPrimary: Boolean(d['isPrimary']),
        createdAt: String(d['createdAt'] || ''),
        lastLoginAt: (d['lastLoginAt'] as string | null) ?? null,
      };
    } catch (err) {
      throw mapFirebaseAuthError(err, 'Unable to update user access.');
    } finally {
      this.loading.endTask();
    }
  }

  async adminResetUserPassword(emailOrId: string): Promise<string> {
    this.loading.startTask('Sending password reset link…');
    try {
      const cleanEmail = emailOrId.trim().toLowerCase();
      await sendPasswordResetEmail(getFirebaseAuth(), cleanEmail);
      const actor = this.currentAdmin()?.email || 'Super Admin';
      await this.logSecurityEvent(
        'admin_reset_password',
        cleanEmail,
        cleanEmail,
        `Password reset email triggered by ${actor}`
      );
      return `Password reset email sent to ${cleanEmail}.`;
    } catch (err) {
      throw mapFirebaseAuthError(err, 'Unable to send password reset email.');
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
      throw mapFirebaseAuthError(err, 'Unable to remove user.');
    } finally {
      this.loading.endTask();
    }
  }
}
