import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import fs from "fs";

let firebaseApp = null;
let firebaseAuth = null;

export const initFirebaseAdmin = () => {
  if (getApps().length > 0) {
    firebaseApp = getApps()[0];
    firebaseAuth = getAuth(firebaseApp);
    return { app: firebaseApp, auth: firebaseAuth };
  }

  const serviceAccountKeyPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const projectId = process.env.FIREBASE_PROJECT_ID || "yourtube-8cda9";

  try {
    if (serviceAccountKeyPath) {
      let serviceAccount;
      if (serviceAccountKeyPath.trim().startsWith("{")) {
        serviceAccount = JSON.parse(serviceAccountKeyPath);
      } else if (fs.existsSync(serviceAccountKeyPath)) {
        serviceAccount = JSON.parse(fs.readFileSync(serviceAccountKeyPath, "utf8"));
      }

      if (serviceAccount) {
        firebaseApp = initializeApp({
          credential: cert(serviceAccount),
          projectId: serviceAccount.project_id || projectId,
        });
        firebaseAuth = getAuth(firebaseApp);
        console.log("Firebase Admin initialized with service account.");
        return { app: firebaseApp, auth: firebaseAuth };
      }
    }

    // Default initialization with Project ID (supports token verification)
    firebaseApp = initializeApp({
      projectId,
    });
    firebaseAuth = getAuth(firebaseApp);
    console.log(`Firebase Admin initialized with project ID: ${projectId}`);
    return { app: firebaseApp, auth: firebaseAuth };
  } catch (error) {
    console.warn("Firebase Admin initialization notice:", error.message);
    return { app: null, auth: null };
  }
};

export const getFirebaseAuth = () => {
  if (!firebaseAuth) {
    initFirebaseAdmin();
  }
  return firebaseAuth;
};

export default { initFirebaseAdmin, getFirebaseAuth };
