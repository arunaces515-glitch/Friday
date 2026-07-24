/* ==========================================================================
   FIRESTORE DATA LAYER — Planning
   ==========================================================================
   plans/{planId} — one collection, several "kinds" via `type`.

   Rules for /plans: Admin has full access to every document. Wife has
   read/create/update/delete access to ONLY the documents where
   `createdBy` is her own uid (see firestore.rules) — she can add and
   manage her own plans, but never see or touch Admin's. Because Firestore
   security rules reject an entire "list" query if any candidate document
   in it wouldn't pass the rule (rather than silently filtering), Wife's
   queries below must include a matching `where("createdBy", "==", uid)`
   clause themselves — that's what `ownerUid` is for.

     mandatory | optional | savings | reminder  (original calendar plans)
       date, title, amount, note, done
     bill      — recurring monthly bill (Bills Manager)
       title, amount, dueDay (1-31), note, paidMonths: string[] ("YYYY-MM")
     goal      — financial goal (Financial Goals)
       title, target, current, date (optional deadline), note
     note      — finance note (Notes)
       title, content

   "Future Expenses" reuses mandatory/optional plans dated ahead of today —
   no new kind needed, just a different view over the same records.
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  query, where, orderBy, onSnapshot, getDocs, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const plansCol = collection(db, "plans");

function isWifeSession() {
  return sessionStorage.getItem("financeos_role") === "wife";
}

/**
 * `createdBy` (uid of Admin or Wife) is optional on the payload so existing
 * callers keep working unchanged; when provided it's stored as-is so plans
 * can later be filtered per-user the same way expenses already are. Plans
 * written before this field existed simply have no `createdBy` — treated as
 * belonging to Admin by the UI's ownership filter (see planning.js).
 */
export async function createPlan(payload) {
  const { date, type, title, amount, note, createdBy, ...extra } = payload;
  return addDoc(plansCol, {
    date, type, title,
    amount: amount === null || amount === undefined || amount === "" ? null : Number(amount),
    note: note || "",
    done: false,
    createdBy: createdBy || null,
    createdAt: Timestamp.now(),
    ...extra
  });
}

export async function updatePlan(planId, patch) {
  return updateDoc(doc(db, "plans", planId), patch);
}

export async function deletePlan(planId) {
  return deleteDoc(doc(db, "plans", planId));
}

export async function togglePlanDone(planId, done) {
  return updateDoc(doc(db, "plans", planId), { done });
}

/**
 * Realtime listener for a "YYYY-MM" month's plans. Pass `ownerUid` (the
 * signed-in user's uid) so a Wife session scopes the query to her own
 * plans — required for the security rule to allow the read at all.
 * Admin sessions ignore `ownerUid` and see everyone's plans, unchanged.
 */
export function listenToMonthPlans(yyyyMm, callback, ownerUid) {
  const constraints = [
    where("date", ">=", `${yyyyMm}-01`),
    where("date", "<=", `${yyyyMm}-31`),
  ];
  if (isWifeSession() && ownerUid) constraints.push(where("createdBy", "==", ownerUid));
  const q = query(plansCol, ...constraints, orderBy("date", "asc"));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToMonthPlans error:", err));
}

/**
 * Realtime listener for EVERY plan document, regardless of date — used by
 * Bills, Goals, Reminders and Notes, which aren't scoped to one calendar
 * month the way the Calendar tab is. Ordered by createdAt so new items
 * land predictably (newest first) in list views. See `ownerUid` note on
 * `listenToMonthPlans` above — same reasoning applies here.
 */
export function listenToAllPlans(callback, ownerUid) {
  const constraints = [];
  if (isWifeSession() && ownerUid) constraints.push(where("createdBy", "==", ownerUid));
  const q = query(plansCol, ...constraints, orderBy("createdAt", "desc"));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToAllPlans error:", err));
}

/**
 * One-shot fetch of every plan document — used by Settings' Export/Backup
 * path (which needs a snapshot-in-time, not a live listener). Admin sees
 * every plan (own + Wife's); a Wife session is scoped to her own via
 * `ownerUid`, matching the same security-rule constraint the realtime
 * listeners above apply.
 */
export async function fetchAllPlans(ownerUid) {
  const constraints = [];
  if (isWifeSession() && ownerUid) constraints.push(where("createdBy", "==", ownerUid));
  const q = query(plansCol, ...constraints);
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}