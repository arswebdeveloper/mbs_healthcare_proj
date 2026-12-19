import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  browserSessionPersistence,
  getAuth,
  setPersistence,
} from 'firebase/auth';
import { Firestore, getFirestore } from 'firebase/firestore';
import { FIREBASE_WEB_CONFIG } from '../config/firebase.config';

let primaryApp: FirebaseApp | null = null;
let primaryAuth: Auth | null = null;
let primaryDb: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (!primaryApp) {
    primaryApp = getApps().length
      ? getApp()
      : initializeApp(FIREBASE_WEB_CONFIG);
  }
  return primaryApp;
}

export function getFirebaseAuth(): Auth {
  if (!primaryAuth) {
    primaryAuth = getAuth(getFirebaseApp());
    // Session-scoped persistence: closing tab/browser clears the admin session
    void setPersistence(primaryAuth, browserSessionPersistence).catch(() => {});
  }
  return primaryAuth;
}

export function getFirebaseDb(): Firestore {
  if (!primaryDb) {
    primaryDb = getFirestore(getFirebaseApp());
  }
  return primaryDb;
}

export function getProvisionerAuth(): Auth {
  const existing = getApps().find((a) => a.name === 'mbs-admin-provisioner');
  const app =
    existing ?? initializeApp(FIREBASE_WEB_CONFIG, 'mbs-admin-provisioner');
  return getAuth(app);
}
