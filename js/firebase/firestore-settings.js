/* ==========================================================================
   FIRESTORE DATA LAYER — App Settings
   ==========================================================================
   settings/appConfig
     theme: "neumorphism" | "glass" | "dark"
     soundEnabled: boolean
     vibrationEnabled: boolean
     lastSyncAt: Timestamp | null
     lastImportAt: Timestamp | null
     lastImportSummary: { expenses: number, ledger: number } | null
     lastExportAt: Timestamp | null
     budgets: { "YYYY-MM": number } | undefined
     categoryBudgets: { "YYYY-MM": { category: number } } | undefined
   ========================================================================== */

import { db } from "./config.js";
import { doc, getDoc, setDoc, Timestamp, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const CONFIG_DOC = doc(db, "settings", "appConfig");

export async function getAppConfig() {
  const snap = await getDoc(CONFIG_DOC);
  return snap.exists() ? snap.data() : { theme: "neumorphism", soundEnabled: true, vibrationEnabled: true };
}

export function listenToAppConfig(callback) {
  return onSnapshot(CONFIG_DOC, (snap) => {
    callback(snap.exists() ? snap.data() : { theme: "neumorphism", soundEnabled: true, vibrationEnabled: true });
  });
}

export async function saveAppConfig(patch) {
  return setDoc(CONFIG_DOC, patch, { merge: true });
}

export async function recordSync() {
  return setDoc(CONFIG_DOC, { lastSyncAt: Timestamp.now() }, { merge: true });
}

/** Timestamps the last successful Export Workbook — surfaced in Settings as
 * a "last backup" reminder so a long gap since the last export is visible
 * rather than silent. */
export async function recordExport() {
  return setDoc(CONFIG_DOC, { lastExportAt: Timestamp.now() }, { merge: true });
}

export async function recordImport(summary) {
  return setDoc(CONFIG_DOC, { lastImportAt: Timestamp.now(), lastImportSummary: summary }, { merge: true });
}