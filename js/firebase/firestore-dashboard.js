/* ==========================================================================
   DASHBOARD DATA LAYER
   ==========================================================================
   All figures are DERIVED, never hardcoded, per the spec's "no fixed values"
   requirement. Formulas used (documented since the brief didn't define them):

     Opening Balance  = ledger total on the last entry BEFORE the month starts
                         (falls back to the month's first entry if none exists)
     Closing Balance  = ledger total on the latest entry ON/BEFORE month end
     Monthly Flow     = Closing Balance − Opening Balance
     Monthly Expense  = sum of all expense amounts in the month
     Daily Flow       = Monthly Flow ÷ days elapsed in the ledger this month
     Daily Profit     = Daily Flow − Average Daily Expense
                         (net cash generated per day after expenses)
     Average Daily *  = the respective monthly figure ÷ days elapsed
   ========================================================================== */

import { db } from "./config.js";
import { collection, getDocs, query, where, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

/** All ledger entries within [startDate, endDate] inclusive, id ascending (=date ascending). */
export async function getLedgerRange(startDate, endDate) {
  const q = query(
    collection(db, "ledger"),
    where("__name__", ">=", startDate),
    where("__name__", "<=", endDate),
    orderBy("__name__", "asc")
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getLatestLedgerOnOrBefore(dateStr) {
  const q = query(
    collection(db, "ledger"),
    where("__name__", "<=", dateStr),
    orderBy("__name__", "desc"),
    limit(1)
  );
  const snap = await getDocs(q);
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

export async function getEarliestLedgerOnOrAfter(dateStr, ceilingDate) {
  const q = query(
    collection(db, "ledger"),
    where("__name__", ">=", dateStr),
    where("__name__", "<=", ceilingDate),
    orderBy("__name__", "asc"),
    limit(1)
  );
  const snap = await getDocs(q);
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/** Full ledger history, ascending — used for the Ledger Growth chart. */
export async function getFullLedgerHistoryAscending() {
  const q = query(collection(db, "ledger"), orderBy("__name__", "asc"));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Builds the full metric set for a given "YYYY-MM" month.
 * @param {string} yyyyMm
 * @param {{amount:number,date:string,category:string}[]} monthExpenses
 */
export async function computeDashboardMetrics(yyyyMm, monthExpenses) {
  const monthStart = `${yyyyMm}-01`;
  const monthEnd = `${yyyyMm}-31`;

  const dayBefore = await getLatestLedgerOnOrBefore(prevDay(monthStart));
  const firstInMonth = await getEarliestLedgerOnOrAfter(monthStart, monthEnd);
  const opening = dayBefore || firstInMonth;

  const closing = await getLatestLedgerOnOrBefore(monthEnd);
  const ledgerRange = await getLedgerRange(monthStart, monthEnd);

  const daysElapsed = ledgerRange.length || 1;
  const monthlyExpense = monthExpenses.reduce((s, e) => s + e.amount, 0);
  const openingBalance = opening?.total || 0;
  const closingBalance = closing?.total || openingBalance;
  const monthlyFlow = closingBalance - openingBalance;

  const avgDailyExpense = monthlyExpense / daysElapsed;
  const avgDailyFlow = monthlyFlow / daysElapsed;
  const dailyProfit = avgDailyFlow - avgDailyExpense;

  return {
    monthlyExpense,
    monthlyFlow,
    openingBalance,
    closingBalance,
    dailyFlow: avgDailyFlow,
    dailyProfit,
    avgDailyExpense,
    avgDailyFlow,
    avgDailyProfit: dailyProfit,
    daysElapsed,
    ledgerRange,
    latestAllocation: closing || opening || null
  };
}

function prevDay(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Distinct "YYYY-MM" months that have at least one ledger entry. */
export async function getMonthsWithLedgerData() {
  const snap = await getDocs(collection(db, "ledger"));
  const months = new Set();
  snap.docs.forEach(d => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d.id)) months.add(d.id.slice(0, 7));
  });
  return months;
}