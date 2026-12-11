import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  connectAuthEmulator,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
  type Functions,
} from 'firebase/functions';
import appletConfig from '../../firebase-applet-config.json';

interface FirebaseRuntimeConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

const DEVICE_ID_STORAGE_KEY = 'al-rally-device-id';

const runtimeConfig: FirebaseRuntimeConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId,
  firestoreDatabaseId:
    import.meta.env.VITE_FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId,
};

const useEmulators = import.meta.env.VITE_USE_EMULATORS === 'true';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedFunctions: Functions | null = null;
let authEmulatorConnected = false;
let dbEmulatorConnected = false;
let functionsEmulatorConnected = false;

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  cachedApp =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          apiKey: runtimeConfig.apiKey,
          authDomain: runtimeConfig.authDomain,
          projectId: runtimeConfig.projectId,
          storageBucket: runtimeConfig.storageBucket,
          messagingSenderId: runtimeConfig.messagingSenderId,
          appId: runtimeConfig.appId,
        });
  return cachedApp;
}

export function getFirebaseAuth(): Auth {
  if (!cachedAuth) {
    const app = getFirebaseApp();
    cachedAuth = getAuth(app);
    // Keep session across page refresh using Firebase IndexedDB persistence
    void setPersistence(cachedAuth, browserLocalPersistence).catch(() => {
      // Fallback safely if browser storage restricts persistence
    });
  }
  if (useEmulators && !authEmulatorConnected) {
    authEmulatorConnected = true;
    connectAuthEmulator(cachedAuth, 'http://127.0.0.1:9099', {
      disableWarnings: true,
    });
  }
  return cachedAuth;
}

export function getFirebaseDb(): Firestore {
  if (!cachedDb) {
    const app = getFirebaseApp();
    const databaseId = runtimeConfig.firestoreDatabaseId?.trim();
    if (!useEmulators && databaseId && databaseId !== '(default)') {
      cachedDb = initializeFirestore(app, {}, databaseId);
    } else {
      cachedDb = getFirestore(app);
    }
  }
  if (useEmulators && !dbEmulatorConnected) {
    dbEmulatorConnected = true;
    connectFirestoreEmulator(cachedDb, '127.0.0.1', 8080);
  }
  return cachedDb;
}

export function getFirebaseFunctions(): Functions {
  if (!cachedFunctions) {
    const app = getFirebaseApp();
    const region = import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || 'us-central1';
    cachedFunctions = getFunctions(app, region);
  }
  if (useEmulators && !functionsEmulatorConnected) {
    functionsEmulatorConnected = true;
    connectFunctionsEmulator(cachedFunctions, '127.0.0.1', 5001);
  }
  return cachedFunctions;
}

export async function callCloudFunction<TRequest, TResponse>(
  name: string,
  payload: TRequest,
): Promise<TResponse> {
  const functionsInstance = getFirebaseFunctions();
  const callable = httpsCallable<TRequest, TResponse>(functionsInstance, name);
  const response = await callable(payload);
  return response.data;
}

export function getOrCreateAnonymousDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8 && existing.length <= 128) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev-${crypto.randomUUID()}`
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev-ephemeral-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function extractCallableError(error: unknown): {
  code: string;
  message: string;
  retryAfterSeconds: number | null;
} {
  if (typeof error === 'object' && error !== null) {
    const err = error as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    const rawCode = typeof err.code === 'string' ? err.code : '';
    const normalizedCode = rawCode.replace(/^functions\//, '');
    const detailsObj =
      typeof err.details === 'object' && err.details !== null
        ? (err.details as Record<string, unknown>)
        : null;
    const retryAfterSeconds =
      detailsObj &&
      typeof detailsObj.retryAfterSeconds === 'number' &&
      Number.isFinite(detailsObj.retryAfterSeconds) &&
      detailsObj.retryAfterSeconds > 0
        ? Math.ceil(detailsObj.retryAfterSeconds)
        : null;

    return {
      code: normalizedCode,
      message: typeof err.message === 'string' ? err.message : '',
      retryAfterSeconds,
    };
  }

  return {
    code: 'unknown',
    message: '',
    retryAfterSeconds: null,
  };
}

export function extractCallableErrorDetails(error: unknown): Record<string, unknown> | null {
  if (typeof error === 'object' && error !== null) {
    const details = (error as { details?: unknown }).details;
    if (typeof details === 'object' && details !== null) {
      return details as Record<string, unknown>;
    }
  }
  return null;
}
