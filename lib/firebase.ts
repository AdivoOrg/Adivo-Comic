import { getAnalytics, isSupported } from "firebase/analytics";
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";

export const firebaseConfig = {
  apiKey: "AIzaSyCrCizQSqzmYc9Cme_bkdkfVDoPOjm46E4",
  authDomain: "adivo-comic-1.firebaseapp.com",
  databaseURL:
    "https://adivo-comic-1-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "adivo-comic-1",
  storageBucket: "adivo-comic-1.firebasestorage.app",
  messagingSenderId: "709733376863",
  appId: "1:709733376863:web:6d29108b33167cbc0f4cea",
  measurementId: "G-7F6M74C2LK"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

let analyticsStarted = false;

export function startAnalytics(): void {
  if (analyticsStarted || typeof window === "undefined") return;
  analyticsStarted = true;
  isSupported()
    .then((supported) => {
      if (supported) getAnalytics(app);
    })
    .catch(() => undefined);
}
