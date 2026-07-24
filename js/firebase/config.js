/* ==========================================================================
   FIREBASE CONFIG
   ⚠️ PLACEHOLDER — this app will not connect to any backend until you:
   1. Create a project at https://console.firebase.google.com
   2. Enable Authentication (Email/Password) and Cloud Firestore
   3. Replace the values below with your actual project config
      (Project Settings → General → Your apps → SDK setup and config)
   ========================================================================== */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  getFirestore,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDyMkmD0m3BmBn_97SgUi-y6lIA4A5ZOPg",
  authDomain: "expensetracker-eb25f.firebaseapp.com",
  projectId: "expensetracker-eb25f",
  storageBucket: "expensetracker-eb25f.firebasestorage.app",
  messagingSenderId: "601201431973",
  appId: "1:601201431973:web:86cfdc01267698c30b844c",
  measurementId: "G-NTFGX90C83"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Offline support (Page 5 / Settings requires this — enabled by default here)
enableIndexedDbPersistence(db).catch((err) => {
  if (err.code === "failed-precondition") {
    console.warn("Offline persistence disabled: multiple tabs open.");
  } else if (err.code === "unimplemented") {
    console.warn("Offline persistence not supported in this browser.");
  }
});

export const IS_CONFIG_PLACEHOLDER = false;