import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

function ensureAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  return initializeApp();
}

export function getDb(): Firestore {
  const app = ensureAdminApp();
  const databaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
  const isEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

  if (!isEmulator && databaseId && databaseId !== '(default)') {
    return getFirestore(app, databaseId);
  }
  return getFirestore(app);
}

export function getAdminAuth(): Auth {
  return getAuth(ensureAdminApp());
}
