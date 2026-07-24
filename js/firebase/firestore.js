/* ==========================================================================
   FIRESTORE DATA LAYER
   ==========================================================================
   COLLECTIONS (full schema — later phases will add ledger/wallets/plans):

   expenses/{expenseId}
     amount: number
     category: string        (kept EXACTLY as entered/imported, never renamed)
     note: string
     date: string             "YYYY-MM-DD"
     time: string              "HH:MM" (auto-generated on save, not user-entered)
     createdBy: string         uid of Admin or Wife
     createdAt: Timestamp
     updatedAt: Timestamp | null

   ledger/{date}                    -- Phase 3
   wallets/{walletId}                -- Phase 3
   cashCounter/{date}                -- Phase 3
   plans/{planId}                    -- Phase 5
   users/{uid}: { role, name }       -- Phase 2 (auth)
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  query, where, orderBy, onSnapshot, Timestamp, limit, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const expensesCol = collection(db, "expenses");

/** Create a new expense. Time is generated here, never taken from user input. */
export async function createExpense({ amount, category, note, date, createdBy }) {
  const now = new Date();
  const time = now.toTimeString().slice(0, 5); // "HH:MM"
  return addDoc(expensesCol, {
    amount: Number(amount),
    category,
    note: note || "",
    date,
    time,
    createdBy,
    createdAt: Timestamp.now(),
    updatedAt: null
  });
}

export async function updateExpense(expenseId, patch) {
  return updateDoc(doc(db, "expenses", expenseId), {
    ...patch,
    updatedAt: Timestamp.now()
  });
}

export async function deleteExpense(expenseId) {
  return deleteDoc(doc(db, "expenses", expenseId));
}

/** Realtime listener for a single day's expenses, newest first. */
export function listenToDayExpenses(dateStr, callback) {
  const q = query(
    expensesCol,
    where("date", "==", dateStr),
    orderBy("time", "desc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToDayExpenses error:", err));
}

/**
 * Realtime listener for recent expenses across all dates, grouped client-side.
 *
 * ROOT CAUSE FIX: this used to order by `createdAt` alone. `createdAt` is the
 * moment the Firestore doc was written — for manually-entered expenses that's
 * also roughly when the expense happened, but for IMPORTED rows `createdAt`
 * is stamped at import time (see excel.js `importToFirestore`), not the
 * expense's real date. Importing an old spreadsheet made those old rows look
 * "just created" and flooded the top of Recent Expenses with the wrong
 * months, while real recent activity got buried.
 *
 * Fix: over-fetch by createdAt (cheap, no new index needed), then sort
 * client-side by the expense's real `date` + `time`, and only return the
 * top `max` after that. No schema change, no new Firestore index required.
 */
export function listenToRecentExpenses(callback, max = 50) {
  const overfetch = Math.max(max * 6, 300);
  const q = query(expensesCol, orderBy("createdAt", "desc"), limit(overfetch));
  return onSnapshot(q, (snap) => {
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    rows.sort((a, b) => {
      const aKey = `${a.date || ""} ${a.time || ""}`;
      const bKey = `${b.date || ""} ${b.time || ""}`;
      return bKey.localeCompare(aKey);
    });
    callback(rows.slice(0, max));
  }, (err) => console.error("listenToRecentExpenses error:", err));
}

/**
 * One-time fetch of expenses between two "YYYY-MM-DD" dates (inclusive).
 * Used by the Expense Summary date filter on the Expense Entry page.
 */
export async function getExpensesInRange(startDate, endDate) {
  const q = query(
    expensesCol,
    where("date", ">=", startDate),
    where("date", "<=", endDate),
    orderBy("date", "desc")
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Realtime listener for a month's expenses (for the monthly-total stat). */
export function listenToMonthExpenses(yyyyMm, callback) {
  const q = query(
    expensesCol,
    where("date", ">=", `${yyyyMm}-01`),
    where("date", "<=", `${yyyyMm}-31`)
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToMonthExpenses error:", err));
}

/** One-time fetch of a month's expenses — used for Dashboard month-over-month insights. */
export async function getExpensesForMonthOnce(yyyyMm) {
  const q = query(
    expensesCol,
    where("date", ">=", `${yyyyMm}-01`),
    where("date", "<=", `${yyyyMm}-31`)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Distinct "YYYY-MM" months that actually contain at least one expense.
 * Only the `date` field is read, so this stays cheap even as the expenses
 * collection grows. Used to build the Dashboard month selector so it never
 * offers an empty month.
 */
export async function getMonthsWithExpenseData() {
  const snap = await getDocs(query(expensesCol, orderBy("date", "asc")));
  const months = new Set();
  snap.docs.forEach(d => {
    const date = d.data().date;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      months.add(date.slice(0, 7));
    }
  });
  return months;
}