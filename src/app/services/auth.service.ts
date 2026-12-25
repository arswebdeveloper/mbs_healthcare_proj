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
import {
  FIREBASE_WEB_CONFIG,
  PRIMARY_SUPER_ADMIN_EMAIL,
} from '../config/firebase.config';
import { OTP_EMAILJS_CONFIG } from '../config/emailjs.config';

const AUTH_STORAGE_KEY = 'mbs_admin_session_v2';
const LEGACY_AUTH_KEY = 'mbs_admin_session_v1';
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents`;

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

interface RestFirestoreDoc {
  fields?: Record<
    string,
    { stringValue?: string; booleanValue?: boolean; nullValue?: unknown }
  >;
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

function normalizeEmailInput(email: string): string {
  return String(email || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .toLowerCase();
}

// Pure-JS SHA-256 + PBKDF2 fallback when Web Crypto subtle is unavailable (e.g. non-HTTPS WebView)
function sha256BytesFallback(msg: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i], false);
  return out;
}

function hmacSha256Fallback(key: Uint8Array, data: Uint8Array): Uint8Array {
  const k = key.length > 64 ? sha256BytesFallback(key) : key;
  const ipad = new Uint8Array(64 + data.length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  ipad.set(data, 64);
  opad.set(sha256BytesFallback(ipad), 64);
  return sha256BytesFallback(opad);
}

function pbkdf2Sha256FallbackHex(secret: string, saltHex: string): string {
  const pwBytes = new TextEncoder().encode(secret);
  const saltBytes = hexToBytes(saltHex);
  const block1 = new Uint8Array(saltBytes.length + 4);
  block1.set(saltBytes, 0);
  block1[saltBytes.length + 3] = 1;
  let u = hmacSha256Fallback(pwBytes, block1);
  const out = new Uint8Array(u);
  for (let i = 1; i < 100000; i++) {
    u = hmacSha256Fallback(pwBytes, u);
    for (let j = 0; j < 32; j++) out[j] ^= u[j];
  }
  return bytesToHex(out);
}

async function derivePbkdf2Hex(
  secret: string,
  saltHex: string
): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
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
    } catch {
      // fall back to pure-JS implementation if Web Crypto fails
    }
  }
  return pbkdf2Sha256FallbackHex(secret, saltHex);
}

function withTimeout<T>(promise: Promise<T>, ms = 6000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('FIRESTORE_SDK_TIMEOUT')),
      ms
    );
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function parseRestAdminDoc(
  docId: string,
  rest: RestFirestoreDoc
): StoredAdminDoc | null {
  const f = rest.fields;
  if (!f) return null;
  return {
    id: f['id']?.stringValue || docId,
    name: f['name']?.stringValue || 'Admin',
    email: f['email']?.stringValue || docId,
    role: f['role']?.stringValue || 'Admin',
    hasAccess: Boolean(f['hasAccess']?.booleanValue),
    isPrimary: Boolean(f['isPrimary']?.booleanValue),
    salt: f['salt']?.stringValue || '',
    passwordHash: f['passwordHash']?.stringValue || '',
    createdAt: f['createdAt']?.stringValue || '',
    lastLoginAt: f['lastLoginAt']?.stringValue ?? null,
    passwordUpdatedAt: f['passwordUpdatedAt']?.stringValue ?? null,
  };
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
  if (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg === 'FIRESTORE_SDK_TIMEOUT'
  ) {
    return new Error(
      'Unable to reach Cloud Firestore. Please check your mobile data or Wi-Fi connection.'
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

  private async fetchAdminDocRest(
    cleanEmail: string
  ): Promise<StoredAdminDoc | null> {
    const resp = await fetch(
      `${FIRESTORE_REST_BASE}/admin_users/${encodeURIComponent(cleanEmail)}`,
      { cache: 'no-store' }
    );
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error('Unable to reach MBS database.');
    }
    const restDoc = (await resp.json()) as RestFirestoreDoc;
    return parseRestAdminDoc(cleanEmail, restDoc);
  }

  private async readAdminDoc(cleanEmail: string): Promise<StoredAdminDoc | null> {
    try {
      const db = getFirebaseDb();
      const snap = await withTimeout(
        getDoc(doc(db, 'admin_users', cleanEmail)),
        5500
      );
      return snap.exists() ? (snap.data() as StoredAdminDoc) : null;
    } catch {
      // Transparent HTTPS REST fallback if Firestore WebChannel stalls on mobile cellular/WebViews
      return this.fetchAdminDocRest(cleanEmail);
    }
  }

  private async patchLastLogin(cleanEmail: string, nowIso: string): Promise<void> {
    try {
      const db = getFirebaseDb();
      await withTimeout(
        updateDoc(doc(db, 'admin_users', cleanEmail), { lastLoginAt: nowIso }),
        4000
      );
    } catch {
      void fetch(
        `${FIRESTORE_REST_BASE}/admin_users/${encodeURIComponent(cleanEmail)}?updateMask.fieldPaths=lastLoginAt`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: { lastLoginAt: { stringValue: nowIso } },
          }),
        }
      ).catch(() => {});
    }
  }

  private async ensurePrimaryAdminExists(): Promise<void> {
    const existing = await this.readAdminDoc(PRIMARY_SUPER_ADMIN_EMAIL);
    if (existing) return;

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
    const db = getFirebaseDb();
    await withTimeout(
      setDoc(doc(db, 'admin_users', PRIMARY_SUPER_ADMIN_EMAIL), primary),
      6000
    );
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
      await withTimeout(
        setDoc(doc(db, 'security_events', id), {
          id,
          type,
          email,
          name,
          detail,
          timestamp: new Date().toISOString(),
        }),
        4000
      );
    } catch {
      // non-fatal audit log
    }
  }

  async verifySession(): Promise<boolean> {
    const cur = this.sessionSignal();
    if (!cur?.user?.email) return false;
    if (this.isKarmaTestEnv()) return true;

    try {
      const d = await this.readAdminDoc(normalizeEmailInput(cur.user.email));
      if (!d || d.hasAccess !== true) {
        this.saveSession(null);
        return false;
      }
      this.saveSession({
        user: {
          id: d.id || cur.user.email,
          name: d.name || cur.user.name,
          email: d.email || cur.user.email,
          role: d.role || cur.user.role,
        },
        otpResetPending: cur.otpResetPending,
      });
      return true;
    } catch {
      return true;
    }
  }

  async login(email: string, password: string): Promise<AdminUser> {
    const cleanEmail = normalizeEmailInput(email);
    this.loading.startTask('Signing in…');
    try {
      let d = await this.readAdminDoc(cleanEmail);
      if (!d && cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
        await this.ensurePrimaryAdminExists();
        d = await this.readAdminDoc(cleanEmail);
      }

      if (!d) {
        throw new Error(
          'Access denied. Contact your administrator or check your Email ID spelling.'
        );
      }

      if (d.hasAccess !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }

      const candidateHash = await derivePbkdf2Hex(password, d.salt);
      if (!timingSafeEqualStr(candidateHash, d.passwordHash)) {
        throw new Error('Invalid email ID or password.');
      }

      void this.patchLastLogin(cleanEmail, new Date().toISOString());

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
    const cleanEmail = normalizeEmailInput(cur.user.email);
    this.loading.startTask('Updating password…');

    try {
      const d = await this.readAdminDoc(cleanEmail);
      if (!d || d.hasAccess !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }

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

      const db = getFirebaseDb();
      await updateDoc(doc(db, 'admin_users', cleanEmail), {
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
    const cleanEmail = normalizeEmailInput(email);
    this.loading.startTask('Sending 6-digit OTP to your email…');

    try {
      await this.ensurePrimaryAdminExists();
      const d = await this.readAdminDoc(cleanEmail);
      if (!d || d.hasAccess !== true) {
        throw new Error('Access denied. Contact your administrator.');
      }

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
    const cleanEmail = normalizeEmailInput(email);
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

      const d = await this.readAdminDoc(cleanEmail);
      if (!d || d.hasAccess !== true) {
        this.pendingOtp.delete(challengeId);
        throw new Error('Access denied. Contact your administrator.');
      }

      this.pendingOtp.delete(challengeId);
      void this.patchLastLogin(cleanEmail, new Date().toISOString());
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
    const cleanEmail = normalizeEmailInput(payload.email);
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
      const ref = doc(db, 'admin_users', normalizeEmailInput(id));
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

  async updateAccessUser(
    id: string,
    payload: { name: string; role: string }
  ): Promise<AdminAccessUser> {
    const cleanName = payload.name.trim();
    const cleanRole = payload.role.trim() || 'Admin';
    if (!cleanName) {
      throw new Error('Username / Full Name is required.');
    }

    this.loading.startTask('Updating user details…');
    try {
      const cleanId = normalizeEmailInput(id);
      const d = await this.readAdminDoc(cleanId);
      if (!d) {
        throw new Error('User not found.');
      }

      try {
        const db = getFirebaseDb();
        const ref = doc(db, 'admin_users', cleanId);
        await withTimeout(
          updateDoc(ref, {
            name: cleanName,
            role: cleanRole,
          }),
          5500
        );
      } catch {
        const resp = await fetch(
          `${FIRESTORE_REST_BASE}/admin_users/${encodeURIComponent(cleanId)}?updateMask.fieldPaths=name&updateMask.fieldPaths=role`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fields: {
                name: { stringValue: cleanName },
                role: { stringValue: cleanRole },
              },
            }),
          }
        );
        if (!resp.ok) {
          throw new Error('Unable to update user details.');
        }
      }

      const current = this.currentAdmin();
      if (current && normalizeEmailInput(current.email) === normalizeEmailInput(d.email)) {
        this.saveSession({
          user: {
            ...current,
            name: cleanName,
            role: cleanRole,
          },
          otpResetPending: this.sessionSignal()?.otpResetPending,
        });
      }

      return {
        id: d.id || cleanId,
        name: cleanName,
        email: d.email,
        role: cleanRole,
        hasAccess: Boolean(d.hasAccess),
        isPrimary: Boolean(d.isPrimary),
        createdAt: d.createdAt,
        lastLoginAt: d.lastLoginAt ?? null,
        passwordUpdatedAt: d.passwordUpdatedAt ?? null,
      };
    } catch (err) {
      throw mapFirestoreError(err, 'Unable to update user details.');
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
      const ref = doc(db, 'admin_users', normalizeEmailInput(id));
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
      const ref = doc(db, 'admin_users', normalizeEmailInput(id));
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
