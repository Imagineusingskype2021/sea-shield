import { initializeApp } from "firebase/app";
import { getDatabase } from "firebase/database";
import { getAuth, signInAnonymously } from "firebase/auth";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const missingSettings = Object.keys(config).filter((key) => !config[key]);
const app = missingSettings.length ? null : initializeApp(config);
export const db = app && getDatabase(app);
// Anonymous sign-in lets the database rules require auth without a login screen.
export const ready = app && signInAnonymously(getAuth(app));
