/* ==========================================================================
   AUTH — two-user model (Admin: full access, Wife: expense entry only)
   Firebase Auth uses email/password under the hood; UI shows "User ID".
   Map a short user ID to an email at login time (e.g. "admin" -> admin@yourapp.local).
   ========================================================================== */

import { auth, db } from "../firebase/config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// "Stay logged in until Logout" -> local persistence, not session.
setPersistence(auth, browserLocalPersistence);

/** Adjust the domain here if you provision the two accounts under a different one. */
export function userIdToEmail(userId) {
  return `${userId.trim().toLowerCase()}@financeos.local`;
}

/** Returns { uid, role, name } on success. Throws on failure. Never leaves an authenticated session behind when the role profile is missing. */
export async function login(userId, password) {
  const email = userIdToEmail(userId);
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const profileSnap = await getDoc(doc(db, "users", cred.user.uid));
  if (!profileSnap.exists()) {
    await signOut(auth); // don't leave a half-authenticated, role-less session behind
    throw new Error("No role profile found for this account. Create a users/{uid} doc with a role field.");
  }
  return { uid: cred.user.uid, ...profileSnap.data() };
}

export function logout() {
  return signOut(auth);
}

/** Subscribe to auth state; callback receives Firebase user or null. */
export function onAuthChange(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function getCurrentUserRole(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? snap.data().role : null;
}

/**
 * Creates a Firebase Auth account + matching users/{uid} profile doc.
 * Used ONLY by the Setup Wizard's first-run flow — Firestore rules only
 * allow the users/{uid} create write while no meta/setup doc exists yet,
 * so this can't be used to mint extra accounts after setup is complete.
 * Signs the caller in as the newly created user as a side effect (Firebase
 * Auth behavior) — the wizard accounts for that when creating Wife right
 * after Admin.
 * @returns {Promise<{uid:string}>}
 */
export async function createAccount(userId, password, { role, name }) {
  const email = userIdToEmail(userId);
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, "users", cred.user.uid), { role, name });
  return { uid: cred.user.uid };
}

/** Sends a Firebase password-reset email to the account for this User ID. */
export function sendReset(userId) {
  return sendPasswordResetEmail(auth, userIdToEmail(userId));
}

/** Maps common Firebase Auth error codes to plain-language messages. */
export function friendlyAuthError(err) {
  switch (err?.code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid User ID or Password.";
    case "auth/too-many-requests":
      return "Too many attempts — wait a moment and try again.";
    case "auth/email-already-in-use":
      return "That User ID is already taken.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/network-request-failed":
      return "Network error — check your connection.";
    default:
      return err?.message || "Something went wrong.";
  }
}