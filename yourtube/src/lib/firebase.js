// Import the functions you need from the SDKs you need
import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

// Web app Firebase configuration (environment-driven, defaulting non-secret metadata to yourtube-84e10)
const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
  authDomain:
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
    "yourtube-84e10.firebaseapp.com",
  projectId:
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    "yourtube-84e10",
  storageBucket:
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
    "yourtube-84e10.firebasestorage.app",
  messagingSenderId:
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ||
    "924509060523",
  appId:
    process.env.NEXT_PUBLIC_FIREBASE_APP_ID ||
    "1:924509060523:web:b1d20dbbbfeab8d3bde6ee",
};

let app = null;
let auth = null;
const provider = new GoogleAuthProvider();

if (firebaseConfig.apiKey) {
  app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  auth = getAuth(app);
} else if (typeof window !== "undefined") {
  console.warn(
    "[Firebase] Missing NEXT_PUBLIC_FIREBASE_API_KEY environment variable."
  );
}

export { auth, provider, firebaseConfig };
