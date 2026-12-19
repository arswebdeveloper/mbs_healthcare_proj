import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { Firestore, getFirestore } from 'firebase/firestore';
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
    primaryDb = getFirestore(getFirebaseApp());
  }
  return primaryDb;
}
