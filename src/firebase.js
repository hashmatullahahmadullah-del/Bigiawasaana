import { initializeApp } from "firebase/app";
import { initializeFirestore } from "firebase/firestore";
import { getFunctions } from "firebase/functions";

// Determine active environment
// In development mode (Vite dev server on localhost), ALWAYS use bigi-awasaana-staging.
// Never silently fall back to production.
const isDev = Boolean(import.meta.env?.DEV);

const STAGING_FIREBASE_CONFIG = {
  apiKey: import.meta.env?.VITE_FIREBASE_API_KEY || "AIzaSyAYzv0VbauBd7D7vp7JgA3oxXksTPXoI38",
  authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN || "bigi-awasaana-staging.firebaseapp.com",
  projectId: "bigi-awasaana-staging",
  storageBucket: import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET || "bigi-awasaana-staging.firebasestorage.app",
  messagingSenderId: import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID || "760384891645",
  appId: import.meta.env?.VITE_FIREBASE_APP_ID || "1:760384891645:web:18a1ccd04632f171d46c94"
};

const PRODUCTION_FIREBASE_CONFIG = {
  apiKey: import.meta.env?.VITE_FIREBASE_API_KEY || "AIzaSyCGJxbu5YDjdrguMrnARfmfkkyM228tFSY",
  authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN || "bigi-awasaana-7b3ce.firebaseapp.com",
  projectId: "bigi-awasaana-7b3ce",
  storageBucket: import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET || "bigi-awasaana-7b3ce.firebasestorage.app",
  messagingSenderId: import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID || "807482124970",
  appId: import.meta.env?.VITE_FIREBASE_APP_ID || "1:807482124970:web:d819b7ea604e58b3507ed3",
  measurementId: "G-KMWPNQK580"
};

// Strict safety guard: Prohibit localhost dev from silently connecting to live production
const configuredProjectId = import.meta.env?.VITE_FIREBASE_PROJECT_ID;
if (isDev && configuredProjectId && configuredProjectId === "bigi-awasaana-7b3ce") {
  throw new Error('[SECURITY GUARD] Development environment (localhost) is strictly prohibited from connecting to production project "bigi-awasaana-7b3ce". Use "bigi-awasaana-staging".');
}

const firebaseConfig = isDev || configuredProjectId === "bigi-awasaana-staging"
  ? STAGING_FIREBASE_CONFIG
  : PRODUCTION_FIREBASE_CONFIG;

const isMobileDevice = typeof navigator !== 'undefined' && (
  /mobi|android|iphone|ipad|ipod|tablet/i.test(navigator.userAgent || '') ||
  (navigator.maxTouchPoints && navigator.maxTouchPoints > 1) ||
  (typeof window !== 'undefined' && window.innerWidth <= 1024)
);

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(
  app,
  isMobileDevice
    ? { experimentalForceLongPolling: true }
    : { experimentalAutoDetectLongPolling: true }
);
const functions = getFunctions(app, 'us-central1');

const currentProjectId = firebaseConfig.projectId;
const posDeviceApiBase = import.meta.env?.VITE_POS_DEVICE_API_BASE || `https://us-central1-${currentProjectId}.cloudfunctions.net/posDeviceApi`;

export function getPosDeviceApiBase() {
  return posDeviceApiBase;
}

export { app, db, functions, firebaseConfig, currentProjectId, posDeviceApiBase };
