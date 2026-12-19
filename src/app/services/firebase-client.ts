import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  Firestore,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import { FIREBASE_WEB_CONFIG } from '../config/firebase.config';

let primaryApp: FirebaseApp | null = null;
let primaryDb: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (!primaryApp) {
    primaryApp = getApps().length
      ? getApp()
      : initializeApp(FIREBASE_WEB_CONFIG);
  }
  return primaryApp;
}

export function getFirebaseDb(): Firestore {
  if (!primaryDb) {
    const app = getFirebaseApp();
    try {
      // Auto-detect long polling improves reliability on mobile cellular networks and WebViews
      primaryDb = initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
      });
    } catch {
      primaryDb = getFirestore(app);
    }
  }
  return primaryDb;
}
