/* ==========================================================================
   FIRESTORE DATA LAYER — Ledger / Cash Counter / Wallets
   ==========================================================================
   ledger/{date}          "YYYY-MM-DD" doc id — written ONLY by saveLedgerEntry
     cash, hdfc, ind, wallet, walletAssets: number
     total: number      (cash+hdfc+ind+wallet+walletAssets, computed on write)
     isHoliday: boolean
     synced: boolean               (true once Sync has been used before Save)
     updatedAt: Timestamp

   cashCounter/{date}     — written ONLY by the Cash Counter's own Update
     denominations: { "500": count, "200": count, "100": count, "50": count }
     total: number
     updatedAt: Timestamp

   liveBalances/current   — single doc, written ONLY by the independent
                            Update HDFC / Update IND / Update Wallet actions
     hdfc, ind, wallet: number
     hdfcUpdatedAt, indUpdatedAt, walletUpdatedAt: Timestamp

   wallets/{walletId}      5 fixed docs, seeded once (see seedWallets) —
                            this is "Wallet Assets", distinct from the single
                            "wallet" (Digital Wallet) balance above
     name: string
     amount: number
     lastEditedAt: Timestamp

   None of cashCounter/{date}, liveBalances/current, or wallets/{id} ever
   touch ledger/{date}. Only saveLedgerEntry() (Save Ledger / History Edit)
   writes there — see the "Save Ledger" spec comment above saveLedgerEntry.
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, where, Timestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

export const DENOMINATIONS = [500, 200, 100, 50];
const WALLET_IDS = ["wallet1", "wallet2", "wallet3", "wallet4", "wallet5"];
const WALLET_DEFAULTS = ["Cash Wallet", "Home Wallet", "Business Wallet", "Travel Wallet", "Savings Wallet"];

// ---------------------------------------------------------------------------
// Cash Counter
// ---------------------------------------------------------------------------

/** Saves only the cashCounter/{date} doc — the running note-count total shown
 *  live on the workspace's Cash row. This never touches the ledger/{date}
 *  doc; writing to the actual ledger entry only happens through an explicit
 *  ledger-saving action (Workspace's "Save to Ledger", "Sync", or
 *  Update/Cross Check's Save/Sync). */
export async function saveCashCounter(dateStr, denominationCounts) {
  const total = DENOMINATIONS.reduce((sum, d) => sum + d * (denominationCounts[d] || 0), 0);
  await setDoc(doc(db, "cashCounter", dateStr), {
    denominations: denominationCounts,
    total,
    updatedAt: Timestamp.now()
  });
  return total;
}

export async function getCashCounter(dateStr) {
  const snap = await getDoc(doc(db, "cashCounter", dateStr));
  return snap.exists()
    ? { exists: true, ...snap.data() }
    : { exists: false, denominations: {}, total: 0 };
}

// ---------------------------------------------------------------------------
// Wallets
// ---------------------------------------------------------------------------

export async function seedWalletsIfEmpty() {
  const snap = await getDocs(collection(db, "wallets"));
  if (!snap.empty) return;
  const batch = writeBatch(db);
  WALLET_IDS.forEach((id, i) => {
    batch.set(doc(db, "wallets", id), {
      name: WALLET_DEFAULTS[i],
      amount: 0,
      lastEditedAt: null
    });
  });
  await batch.commit();
}

export function listenToWallets(callback) {
  return onSnapshot(collection(db, "wallets"), (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToWallets error:", err));
}

export async function updateWallet(walletId, { name, amount }) {
  await updateDoc(doc(db, "wallets", walletId), {
    name, amount: Number(amount),
    lastEditedAt: Timestamp.now()
  });
}

/** Batched version of updateWallet for saving multiple wallet rows at once
 *  (e.g. the Wallet Assets popup). A single writeBatch commit produces a
 *  single Firestore snapshot event, so listenToWallets' onSnapshot callback
 *  — and therefore renderWalletAssetsList() — fires once instead of once
 *  per row. Root cause of "Current Assets renders multiple times after
 *  Update": the previous code awaited updateWallet() in a sequential loop,
 *  one commit per row, each triggering its own snapshot + full re-render. */
export async function updateWalletsBatch(updates) {
  const batch = writeBatch(db);
  const now = Timestamp.now();
  updates.forEach(({ walletId, name, amount }) => {
    batch.update(doc(db, "wallets", walletId), {
      name, amount: Number(amount),
      lastEditedAt: now
    });
  });
  await batch.commit();
}

export async function getWalletsTotal() {
  const snap = await getDocs(collection(db, "wallets"));
  return snap.docs.reduce((sum, d) => sum + (d.data().amount || 0), 0);
}

/** Most recent edit timestamp across all Wallet Assets rows — used to show
 *  "Last Updated" on the Wallet Assets summary card without a separate doc. */
export async function getWalletsLastUpdated() {
  const snap = await getDocs(collection(db, "wallets"));
  const dates = snap.docs.map(d => d.data().lastEditedAt?.toDate?.()).filter(Boolean);
  return dates.length ? new Date(Math.max(...dates)) : null;
}

/** Combined version of getWalletsTotal() + getWalletsLastUpdated() — one
 *  getDocs() over the wallets collection instead of two identical ones.
 *  Use this wherever both values are needed together (e.g. the Wallet
 *  Assets summary card), which is exactly what those two separate calls
 *  were doing via Promise.all — same UI result, half the reads. */
export async function getWalletsTotalAndUpdated() {
  const snap = await getDocs(collection(db, "wallets"));
  const total = snap.docs.reduce((sum, d) => sum + (d.data().amount || 0), 0);
  const dates = snap.docs.map(d => d.data().lastEditedAt?.toDate?.()).filter(Boolean);
  const latest = dates.length ? new Date(Math.max(...dates)) : null;
  return { total, latest };
}

// ---------------------------------------------------------------------------
// Live Balances — the always-current HDFC / IND / Digital Wallet figures.
// Written ONLY by the independent "Update HDFC / Update IND / Update Wallet"
// actions and read ONLY by Sync. Deliberately NOT date-keyed and NEVER
// touches ledger/{date} — that separation is the whole point of the
// independent-save spec: these three fields (plus Cash Counter and Wallet
// Assets, which already have their own collections) can be edited freely
// without creating or overwriting today's ledger entry.
// ---------------------------------------------------------------------------

const LIVE_BALANCE_FIELDS = ["hdfc", "ind", "wallet"];

export async function getLiveBalances() {
  const snap = await getDoc(doc(db, "liveBalances", "current"));
  return snap.exists() ? snap.data() : {};
}

/** Saves a single field ("hdfc" | "ind" | "wallet") + its own timestamp.
 *  Merge-writes so updating one field never touches the others. */
export async function saveLiveBalance(field, value) {
  if (!LIVE_BALANCE_FIELDS.includes(field)) throw new Error(`Unknown live balance field: ${field}`);
  const now = Timestamp.now();
  await setDoc(doc(db, "liveBalances", "current"), {
    [field]: Number(value) || 0,
    [`${field}UpdatedAt`]: now
  }, { merge: true });
  return now;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

/**
 * Ledger History, scoped to a single "YYYY-MM" month — never the whole
 * collection. Range-queries doc ids between the 1st of monthStr and the 1st
 * of the following month, so switching months re-subscribes to a fresh,
 * small snapshot instead of holding every ledger doc in memory.
 */
export function listenToLedgerHistoryForMonth(monthStr, callback) {
  const [year, month] = monthStr.split("-").map(Number);
  const start = `${monthStr}-01`;
  const nextMonth = new Date(year, month, 1); // month is 1-based here, so this is correctly "next month" as a 0-based Date
  const end = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}-01`;
  const q = query(
    collection(db, "ledger"),
    where("__name__", ">=", start),
    where("__name__", "<", end),
    orderBy("__name__", "desc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToLedgerHistoryForMonth error:", err));
}

export function listenToLedgerDate(dateStr, callback) {
  return onSnapshot(doc(db, "ledger", dateStr), (snap) => {
    callback(snap.exists() ? { id: snap.id, ...snap.data() } : null);
  });
}

export async function getLedgerDate(dateStr) {
  const snap = await getDoc(doc(db, "ledger", dateStr));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * Last `days` ledger entries up to and including endDateStr, ascending by
 * date — purely additive helper for the Total Balance card's mini trend
 * graph. Never touches any other collection or existing function.
 */
export async function getRecentLedgerEntries(endDateStr, days = 10) {
  const end = new Date(endDateStr + "T00:00:00");
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  const startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  const q = query(
    collection(db, "ledger"),
    where("__name__", ">=", startStr),
    where("__name__", "<=", endDateStr),
    orderBy("__name__", "asc")
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getPreviousLedgerEntry(beforeDateStr) {
  const q = query(
    collection(db, "ledger"),
    where("__name__", "<", beforeDateStr),
    orderBy("__name__", "desc")
  );
  const snap = await getDocs(q);
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/** Sum of expense amounts recorded on a given date — used as "Holiday Expenses". */
export async function getExpensesTotalForDate(dateStr) {
  const q = query(collection(db, "expenses"), where("date", "==", dateStr));
  const snap = await getDocs(q);
  return snap.docs.reduce((sum, d) => sum + (d.data().amount || 0), 0);
}

function isSunday(dateStr) {
  return new Date(dateStr + "T00:00:00").getDay() === 0;
}

/**
 * Builds a ledger draft for dateStr, applying holiday logic when the day is
 * a holiday (Sunday, automatic, or manually toggled):
 *   Today's Cash = Previous Cash − Holiday Expenses
 *   Wallet / HDFC / IND carry over unchanged from the previous entry.
 * On a normal (non-holiday) day the draft simply carries the previous
 * HDFC/IND/Wallet forward and leaves Cash for the Cash Counter to fill in.
 */
export async function buildLedgerDraft(dateStr, manualHoliday = false) {
  const isHoliday = manualHoliday || isSunday(dateStr);
  const previous = await getPreviousLedgerEntry(dateStr);
  const prevCash = previous?.cash || 0;
  const prevHdfc = previous?.hdfc || 0;
  const prevInd = previous?.ind || 0;
  const prevWallet = previous?.wallet || 0;
  const prevWalletAssets = previous?.walletAssets || 0;

  if (isHoliday) {
    const holidayExpenses = await getExpensesTotalForDate(dateStr);
    const cash = Math.max(0, prevCash - holidayExpenses);
    return {
      date: dateStr, cash, hdfc: prevHdfc, ind: prevInd, wallet: prevWallet, walletAssets: prevWalletAssets,
      total: cash + prevHdfc + prevInd + prevWallet + prevWalletAssets,
      isHoliday: true, synced: false
    };
  }

  return {
    date: dateStr, cash: prevCash, hdfc: prevHdfc, ind: prevInd, wallet: prevWallet, walletAssets: prevWalletAssets,
    total: prevCash + prevHdfc + prevInd + prevWallet + prevWalletAssets,
    isHoliday: false, synced: false
  };
}

/** Pulls current Wallet Assets total + latest Cash Counter total into a
 *  ledger draft. This ONLY builds an in-memory object — it never writes
 *  anywhere, matching the Sync spec (read-only reload). */
export async function syncLedgerDraft(draft) {
  const walletAssetsTotal = await getWalletsTotal();
  const cashCounter = await getCashCounter(draft.date);
  // Bug fix: `cashCounter.total || draft.cash` used to silently discard a
  // genuine ₹0 cash count (0 is falsy) and fall back to the stale draft
  // value. Use the exists flag to tell "not counted yet" apart from
  // "counted, and it's zero".
  const cash = cashCounter.exists ? cashCounter.total : draft.cash;
  return {
    ...draft,
    walletAssets: walletAssetsTotal,
    cash,
    total: cash + draft.hdfc + draft.ind + draft.wallet + walletAssetsTotal,
    synced: true
  };
}

/** The ONLY function that creates/overwrites a ledger/{date} doc — reserved
 *  for the "Save Ledger" action and the History Edit popup. Individual
 *  section updates (Cash Counter, HDFC, IND, Wallet, Wallet Assets) and Sync
 *  must never call this; they read/write their own dedicated collections.
 *
 *  IMPORTANT: this is a full setDoc (no merge) — any field the caller's
 *  draft omits is gone from the saved document, not just left alone. Every
 *  call site MUST carry `isHoliday` forward explicitly (from the existing
 *  entry, or from buildLedgerDraft) or a holiday flag silently disappears
 *  the next time that date is saved through any path. */
export async function saveLedgerEntry(draft) {
  const total = (draft.cash || 0) + (draft.hdfc || 0) + (draft.ind || 0) + (draft.wallet || 0) + (draft.walletAssets || 0);
  const { id, ...rest } = draft; // don't persist the doc id as a field inside the doc itself
  await setDoc(doc(db, "ledger", draft.date), {
    ...rest,
    total,
    updatedAt: Timestamp.now()
  });
  return total;
}

/** Mark Holiday / un-mark — a lightweight targeted update (not a full
 *  saveLedgerEntry overwrite) so it can never clobber the rest of an
 *  already-saved entry's fields. */
export async function setLedgerHoliday(dateStr, isHoliday) {
  await updateDoc(doc(db, "ledger", dateStr), { isHoliday, updatedAt: Timestamp.now() });
}

export async function deleteLedgerEntry(dateStr) {
  await deleteDoc(doc(db, "ledger", dateStr));
}