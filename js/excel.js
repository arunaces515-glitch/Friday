/* ==========================================================================
   EXCEL / JSON IMPORT · EXPORT · BACKUP-RESTORE
   Uses SheetJS (loaded via CDN in settings.html as window.XLSX).

   --------------------------------------------------------------------------
   ROOT CAUSE OF THE "WALLET NOT IMPORTED" BUG (fixed 2026-07-16):
   Nothing in this file ever read a "Wallet" sheet, and nothing in this file
   ever wrote to the `wallets/{walletId}` collection — on Excel import OR on
   JSON restore. The old code only ever touched the *cached* `wallet` number
   stored on `ledger/{date}` docs (a derived total), and even that was
   deliberately left untouched by spreadsheet import. The real wallet
   balance documents (wallets/wallet1..wallet5 — name + amount) were never
   part of the import/export/restore path at all. That's not a partial bug,
   it's a missing feature — this rewrite adds it end-to-end.

   ROOT CAUSE OF THE FOLLOW-UP "WALLET SHEET STILL FAILS TO IMPORT" BUG
   (fixed 2026-07-16, later same day): the fix above assumed every Wallet
   sheet is a one-row-per-wallet snapshot (ID | Name | Amount). The user's
   actual sheet is a historical ledger instead — one row per Date, a running
   "Last Wallet Balance" total column, and one column per wallet name (e.g.
   "Cash Wallet", "Home Wallet", ...). validateRows() now auto-detects which
   of the two shapes a given sheet is and, for the historical-ledger shape,
   takes each wallet's most recent non-blank value (by Date) as its current
   balance. See the "Wallet" section of validateRows() for both branches.

   ROOT CAUSE OF THE "EXPENSE TIME DEFAULTS TO 00:00 / FALSE DUPLICATES" BUG
   (fixed 2026-07-16): the real Expense sheet's Time column mixes native
   Excel time values with plain text like "8.05 PM" — a DOT between hour and
   minute. normalizeTime()'s regex only accepted a colon, so every dot-format
   value silently fell through to the "00:00" fallback. Since the no-ID
   duplicate key included Time, many genuinely distinct same-day/
   same-category/same-amount expenses collapsed onto the same
   "date|00:00|category|amount" key and got flagged as duplicates of each
   other. Fixed in two parts: normalizeTime() now accepts both ':' and '.'
   separators (and reports, rather than silently swallows, anything still
   unparseable — see validateRows' Expenses section), and the dedupe key
   (expenseDedupeKey(), shared between validateRows and importToFirestore)
   now also includes Note for extra safety against false positives.
   --------------------------------------------------------------------------

   ROOT CAUSE OF "WALLET STILL NOT STORED PER DATE" AFTER THE FIX ABOVE
   (fixed 2026-07-16, third pass — confirmed against the user's actual file):
   two separate bugs, both now fixed:
     1. The Ledger sheet's OWN optional Wallet column is what actually
        carries the per-date wallet balance in the real file — but its
        header is lowercase ("wallet"), and the code read `row.Wallet`
        (capital W), a case-sensitive plain-JS property access. It was
        always undefined, so every Ledger row silently lost its wallet
        value. Fixed by getField() — a case-insensitive column lookup, now
        used for every column on every sheet, not just this one.
     2. The separate "Wallet" sheet isn't a snapshot OR a per-wallet-name
        breakdown — it's a plain history of ONE aggregate number per date
        (columns: Date, "Last Wallet Balance"). There's no per-wallet split
        to resolve here, so rather than writing nothing (the previous
        fix's behavior when no wallet-name columns matched), each row is
        now merged into ledger/{date}.wallet — the exact same field #1
        above feeds, and the exact same field the Dashboard's "Wallet"
        allocation bucket already reads from. See the Wallet section of
        validateRows() and the two Wallet loops in importToFirestore().
   --------------------------------------------------------------------------

   Workbook structure — PHASE 4 UPDATE (2026-07-19): the app's own export is
   now exactly 3 sheets (Expense, Ledger, Activities — see exportToExcel()
   below), which is also the format Import documents and validates against.
   Import still ALSO accepts the older hand-kept formats below for backward
   compatibility (a workbook someone edited before this phase still opens
   fine), it just no longer produces them itself.

   Sheet "Expense"/"Expenses"  columns: [ID] | Date | Time | Reason | Amount | [Note]
   Sheet "Ledger"              columns: [ID] | Date | Cash | HDFC | IND | [Wallet] |
                                  [Total|Closing] | [Status]
                                  (column names matched case-insensitively —
                                  see getField(). "Liquid Cash"/"Opening"/
                                  "Profit" are derived display-only columns
                                  this app writes on export and safely
                                  ignores on import — see exportToExcel().
                                  "Status" of "Holiday" sets isHoliday=true.)
   Sheet "Wallet"              LEGACY / import-only — no longer written by
                                  exportToExcel(), but still parsed if a
                                  user's own file has one, in ANY of these
                                  three shapes, auto-detected:
                                  (a) snapshot:  ID | Name | Amount | [LastEditedAt]
                                  (b) per-wallet-name history: Date | <one column per
                                      wallet name, e.g. "Cash Wallet" | "Home Wallet" ...>
                                      → most recent value per column updates wallets/{id}
                                  (c) aggregate history (the real-world shape seen so
                                      far): Date | <single balance column, e.g. "Last
                                      Wallet Balance"> → merges into ledger/{date}.wallet
   Sheet "Activities"          columns: ID | [Activity] | Type | Summary |
                                  Date | Time | "By Whom" | At
                                  (Date/Time/By Whom/Activity are the
                                  human-readable columns exportToExcel()
                                  adds; only ID/Type/Summary/Actor/At are
                                  actually read back on import — see below)

   ID columns are OPTIONAL on Expenses/Ledger for backward compatibility with
   a user's own legacy spreadsheet (which has none). Wallet shape (a)/(b)
   rows and Activities rows only ever resolve to one of the 5 fixed wallet
   IDs / an existing activity doc id — there is no safe way to "create" a
   wallet or a historical activity event from a bare row, so unmatched rows
   are reported as Failed (or, for Wallet, as an issue) and nothing is
   written for them. This guarantees requirement (4): wallets/{id} documents
   are only ever UPDATED, never duplicated — the 5 wallet docs are a fixed
   set seeded once by seedWalletsIfEmpty() and this file never creates a 6th.

   "Reason"/category is read and stored EXACTLY as written — never
   normalized, renamed, or matched against the default category list.
   ========================================================================== */

import { db } from "./firebase/config.js";
import {
  collection, doc, getDocs, query, where, documentId,
  writeBatch, setDoc, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { activityMeta } from "./firebase/firestore-activity.js";

const BATCH_LIMIT = 400; // Firestore batch cap is 500; leave headroom.
const FIRESTORE_IN_LIMIT = 30; // 'in' queries accept at most 30 values.

// Mirrors the fixed wallet set defined in firebase/firestore-ledger.js.
// Duplicated here (not imported) to avoid touching an unrelated file for
// this fix — keep these two lists in sync if the wallet set ever changes.
const WALLET_IDS = ["wallet1", "wallet2", "wallet3", "wallet4", "wallet5"];
const WALLET_DEFAULTS = ["Cash Wallet", "Home Wallet", "Business Wallet", "Travel Wallet", "Savings Wallet"];

/** Normalizes a column/name string for fuzzy wallet matching: lowercase,
 * letters only (strips spaces/punctuation), so "Cash Wallet", "cash-wallet",
 * and "CASH_WALLET" all compare equal. */
function normalizeWalletName(s) {
  return String(s || "").toLowerCase().replace(/[^a-z]/g, "");
}

/** Matches a wallet sheet column header or Name cell to one of the 5 fixed
 * wallet IDs — by exact ID ("wallet1"), full default name ("Cash Wallet"),
 * or short form ("Cash"). Returns null (never invents a new wallet) if
 * nothing matches. */
function matchWalletColumnToId(label) {
  const raw = String(label || "").trim();
  if (!raw) return null;
  if (WALLET_IDS.includes(raw)) return raw;

  const norm = normalizeWalletName(raw);
  if (!norm) return null;
  for (let i = 0; i < WALLET_DEFAULTS.length; i++) {
    const full = normalizeWalletName(WALLET_DEFAULTS[i]);   // "cashwallet"
    const short = full.replace(/wallet$/, "");               // "cash"
    if (norm === full || norm === short) return WALLET_IDS[i];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export function parseWorkbookFile(file) {
  return new Promise((resolve, reject) => {
    if (typeof XLSX === "undefined") {
      reject(new Error("XLSX library not loaded"));
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: "array", cellDates: true });
        const dataSheet = wb.Sheets["Expense"] || wb.Sheets["Expenses"];
        const ledgerSheet = wb.Sheets["Ledger"];
        const walletSheet = wb.Sheets["Wallet"];
        const activitySheet = wb.Sheets["Activities"] || wb.Sheets["Activity"];
        const plansSheet = wb.Sheets["Plans"] || wb.Sheets["Planning"];

        if (!dataSheet && !ledgerSheet && !walletSheet && !activitySheet && !plansSheet) {
          reject(new Error('Workbook must contain at least one of: Expense(s), Ledger, Wallet, Activities, Plans.'));
          return;
        }

        const toRows = (sheet) => sheet ? XLSX.utils.sheet_to_json(sheet, { defval: "", raw: true }) : [];
        resolve({
          dataRows: toRows(dataSheet),
          ledgerRows: toRows(ledgerSheet),
          walletRows: toRows(walletSheet),
          activityRows: toRows(activitySheet),
          planRows: toRows(plansSheet)
        });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsArrayBuffer(file);
  });
}

// ---------------------------------------------------------------------------
// Validate
// ---------------------------------------------------------------------------

/**
 * Validates raw rows without mutating category/reason strings.
 * Returns { validExpenses, validLedger, validWallets, validActivities,
 *           issues, preImportFailed } where:
 *   - issues: human-readable strings describing what will be skipped/failed and why
 *   - preImportFailed: { expenses, ledger, wallet, activities } counts of rows
 *     rejected before ever reaching Firestore (bad data, unmatched wallet ID, etc.)
 * A missing sheet simply produces an empty rows array for that sheet —
 * callers don't need to special-case it (requirement: "skip missing sheets safely").
 */
export function validateRows(dataRows, ledgerRows, walletRows = [], activityRows = [], planRows = []) {
  const issues = [];
  const preImportFailed = { expenses: 0, ledger: 0, wallet: 0, activities: 0, plans: 0 };

  // ---- Expenses ----
  const validExpenses = [];
  const seenExpenseKeys = new Set(); // catches literal duplicate rows within the same file (only used when a row has no ID)

  dataRows.forEach((row, i) => {
    const rowNum = i + 2; // +1 for header, +1 for 1-index
    if (isBlankRow(row)) return; // silently ignore fully empty rows, not an "issue"

    const date = normalizeDate(getField(row, "Date"));
    if (!date) { issues.push(`Expense row ${rowNum}: invalid or missing Date — skipped.`); preImportFailed.expenses++; return; }

    const amount = Number(getField(row, "Amount"));
    if (!getField(row, "Amount") || isNaN(amount) || amount <= 0) { issues.push(`Expense row ${rowNum}: invalid Amount — skipped.`); preImportFailed.expenses++; return; }

    const reason = getField(row, "Reason") != null ? String(getField(row, "Reason")).trim() : "";
    if (!reason) { issues.push(`Expense row ${rowNum}: missing Reason — skipped.`); preImportFailed.expenses++; return; }

    const time = normalizeTime(getField(row, "Time"), rowNum, issues);
    const id = firstNonEmpty(row.ID, row.Id, row.id);
    const note = getField(row, "Note") != null ? String(getField(row, "Note")) : "";
    const key = expenseDedupeKey(date, time, reason, amount, note);

    if (!id) {
      if (seenExpenseKeys.has(key)) { issues.push(`Expense row ${rowNum}: duplicate of an earlier row in this file — skipped.`); return; }
      seenExpenseKeys.add(key);
    }

    validExpenses.push({
      id: id || null,
      date,
      time,
      category: reason, // preserved exactly, no renaming
      amount,
      note
    });
  });

  // ---- Ledger ----
  const validLedger = [];
  const seenLedgerDates = new Set(); // last row for a given date in the sheet wins

  ledgerRows.forEach((row, i) => {
    const rowNum = i + 2;
    if (isBlankRow(row)) return;

    const date = normalizeDate(getField(row, "Date") || getField(row, "ID"));
    if (!date) { issues.push(`Ledger row ${rowNum}: invalid or missing Date — skipped.`); preImportFailed.ledger++; return; }

    const cash = Number(getField(row, "Cash")) || 0;
    const hdfc = Number(getField(row, "HDFC")) || 0;
    const ind = Number(getField(row, "IND")) || 0;
    // Wallet is only touched if the sheet actually has a Wallet column value
    // for this row — null means "not present", distinct from an explicit 0,
    // so importToFirestore knows not to overwrite the live synced total.
    const walletRaw = getField(row, "Wallet");
    const wallet = (walletRaw !== "" && walletRaw != null && !isNaN(Number(walletRaw))) ? Number(walletRaw) : null;
    // "Closing" is the column name this app's own export now uses (it's the
    // same value previously labeled "Total"); accept either so a workbook
    // round-tripped through the new 3-sheet export still imports cleanly,
    // and older hand-kept files that still say "Total" keep working too.
    const totalRaw = firstDefined(getField(row, "Total"), getField(row, "Closing"));
    const sheetTotal = Number(totalRaw);
    const total = totalRaw !== "" && totalRaw != null && !isNaN(sheetTotal) ? sheetTotal : cash + hdfc + ind + (wallet || 0);

    // "Status" is the Holiday/Regular column the export writes (see
    // exportToExcel below) — read back here so re-importing an edited
    // export preserves the holiday flag instead of silently clearing it.
    // Optional: a sheet with no Status column simply leaves isHoliday
    // untouched (null), and importToFirestore only sets the field when it's
    // actually present, so this never overwrites an existing holiday marker
    // with a false default.
    const statusRaw = getField(row, "Status");
    const isHoliday = statusRaw != null && String(statusRaw).trim() !== ""
      ? /holiday/i.test(String(statusRaw))
      : null;

    if (seenLedgerDates.has(date)) {
      issues.push(`Ledger row ${rowNum}: duplicate date ${date} in this file — later row overrides earlier one.`);
    }
    seenLedgerDates.add(date);

    validLedger.push({ date, cash, hdfc, ind, wallet, total, isHoliday });
  });

  // ---- Wallet ---- (must resolve to one of the 5 fixed wallet IDs; never creates a new one)
  //
  // Two supported sheet shapes, auto-detected from the header row:
  //
  // (a) "Snapshot" format — one row per wallet: ID | Name | Amount | [LastEditedAt].
  //     This is what this app's own exportToExcel() writes, so round-tripping
  //     our own export always hits this branch.
  //
  // (b) "Historical ledger" format — one row per Date, with a running total
  //     column (e.g. "Last Wallet Balance") and one column per wallet name
  //     (e.g. "Cash Wallet", "Home Wallet", ...): this is the real-world
  //     shape of the user's actual spreadsheet. There's no single "Amount"
  //     column to read per row — instead, each wallet's CURRENT balance is
  //     its most recent non-blank value across all dated rows. The running
  //     total column doesn't match any wallet name, so it's naturally
  //     ignored rather than mistaken for a 6th wallet.
  const validWallets = [];
  const walletColumnKeys = new Set();
  walletRows.forEach(r => Object.keys(r).forEach(k => walletColumnKeys.add(k)));
  const hasAmountColumn = [...walletColumnKeys].some(k => /^amount$/i.test(k.trim()));
  const hasIdOrNameColumn = [...walletColumnKeys].some(k => /^(id|name)$/i.test(k.trim()));
  const isSnapshotFormat = hasAmountColumn && hasIdOrNameColumn;

  if (isSnapshotFormat) {
    walletRows.forEach((row, i) => {
      const rowNum = i + 2;
      if (isBlankRow(row)) return;

      const idRaw = firstNonEmpty(row.ID, row.Id, row.id) || "";
      const nameRaw = getField(row, "Name") != null ? String(getField(row, "Name")).trim() : "";

      let id = WALLET_IDS.includes(idRaw) ? idRaw : null;
      if (!id && nameRaw) id = matchWalletColumnToId(nameRaw);
      if (!id) {
        issues.push(`Wallet row ${rowNum}: "${idRaw || nameRaw || "(blank)"}" doesn't match a known wallet ID or name — skipped. Wallets are a fixed set and import never creates new ones.`);
        preImportFailed.wallet++;
        return;
      }

      const amountRaw = getField(row, "Amount");
      const amount = Number(amountRaw);
      if (amountRaw === "" || amountRaw == null || isNaN(amount)) {
        issues.push(`Wallet row ${rowNum}: invalid Amount — skipped.`);
        preImportFailed.wallet++;
        return;
      }

      validWallets.push({ id, name: nameRaw || null, amount });
    });
  } else if (walletRows.length) {
    // Historical-ledger format.
    const colToWalletId = {};
    walletColumnKeys.forEach(k => {
      if (/^(date|id)$/i.test(k.trim())) return; // not a wallet column
      const walletId = matchWalletColumnToId(k);
      if (walletId) colToWalletId[k] = walletId;
    });

    if (Object.keys(colToWalletId).length > 0) {
      const dated = walletRows
        .map((row, i) => ({ row, rowNum: i + 2, date: normalizeDate(getField(row, "Date")) }))
        .filter(r => r.date); // rows with no parseable Date can't be placed in the timeline — ignored for "latest balance" purposes
      const skippedNoDate = walletRows.length - dated.length;
      if (skippedNoDate > 0) {
        issues.push(`Wallet sheet: ${skippedNoDate} row(s) had no valid Date — ignored when finding each wallet's latest balance.`);
      }
      // Oldest → newest, so we can walk backward and take the first
      // non-blank value per wallet column as its most recent balance.
      dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rowNum - b.rowNum));

      const latestByWallet = {}; // walletId -> amount
      for (let idx = dated.length - 1; idx >= 0 && Object.keys(latestByWallet).length < Object.keys(colToWalletId).length; idx--) {
        const { row } = dated[idx];
        for (const [col, walletId] of Object.entries(colToWalletId)) {
          if (walletId in latestByWallet) continue; // already have a more recent value for this wallet
          const raw = row[col];
          if (raw === "" || raw == null) continue;
          const amount = Number(raw);
          if (isNaN(amount)) continue;
          latestByWallet[walletId] = amount;
        }
      }

      WALLET_IDS.forEach(id => {
        if (id in latestByWallet) validWallets.push({ id, name: null, amount: latestByWallet[id] });
      });

      const matchedCols = Object.keys(colToWalletId).length;
      const resolvedCols = Object.keys(latestByWallet).length;
      if (resolvedCols < matchedCols) {
        issues.push(`Wallet sheet: ${matchedCols - resolvedCols} wallet column(s) had no usable numeric balance in any row — left unchanged in Firestore.`);
      }
    } else {
      // No per-wallet-name columns — this is this app's actual real-world
      // shape instead: one row per Date with a single running/aggregate
      // balance column (e.g. "Last Wallet Balance"). There's no per-wallet
      // breakdown to resolve here, so rather than writing nothing, treat
      // each row as "the wallet total on this date" and merge it into
      // ledger/{date}.wallet — the exact same field the Ledger sheet's own
      // optional Wallet column feeds (see the Ledger section above). Each
      // entry below is shaped {date, wallet}, distinct from the {id, name,
      // amount} shape pushed above; importToFirestore branches on which
      // shape it sees.
      const balanceCandidates = [...walletColumnKeys].filter(
        k => !/^(date|id)$/i.test(k.trim()) && !matchWalletColumnToId(k)
      );
      const balanceColKey = balanceCandidates.length <= 1
        ? balanceCandidates[0]
        : (balanceCandidates.find(k => /balance|wallet|total|amount/i.test(k)) || balanceCandidates[0]);

      if (!balanceColKey) {
        issues.push(`Wallet sheet: couldn't find a Date column with a recognizable balance column (expected something like "Last Wallet Balance") or wallet-name columns (e.g. "Cash Wallet") — no wallet balances imported.`);
      } else {
        let written = 0;
        walletRows.forEach((row, i) => {
          const rowNum = i + 2;
          if (isBlankRow(row)) return;

          const date = normalizeDate(getField(row, "Date"));
          if (!date) { issues.push(`Wallet row ${rowNum}: invalid or missing Date — skipped.`); preImportFailed.wallet++; return; }

          const raw = row[balanceColKey];
          if (raw === "" || raw == null) return; // blank balance on this date — nothing to write, not an error

          const amount = Number(raw);
          if (isNaN(amount)) { issues.push(`Wallet row ${rowNum}: "${balanceColKey}" value isn't a number — skipped.`); preImportFailed.wallet++; return; }

          validWallets.push({ date, wallet: amount });
          written++;
        });
        if (written === 0) {
          issues.push(`Wallet sheet: found a "${balanceColKey}" column but no rows had both a valid Date and a valid balance — no wallet balances imported.`);
        }
      }
    }
  }

  // ---- Activities ---- (must have an ID — an activity log entry can't be safely
  // fabricated without its original document id, since it's an audit trail)
  const validActivities = [];
  activityRows.forEach((row, i) => {
    const rowNum = i + 2;
    if (isBlankRow(row)) return;

    const id = firstNonEmpty(row.ID, row.Id, row.id);
    if (!id) { issues.push(`Activity row ${rowNum}: missing ID — skipped (can't safely import without the original ID).`); preImportFailed.activities++; return; }

    const type = getField(row, "Type") != null ? String(getField(row, "Type")).trim() : "";
    if (!type) { issues.push(`Activity row ${rowNum}: missing Type — skipped.`); preImportFailed.activities++; return; }

    const actorRaw = firstDefined(getField(row, "Actor"), getField(row, "By Whom"));

    validActivities.push({
      id,
      type,
      summary: getField(row, "Summary") != null ? String(getField(row, "Summary")) : "",
      actor: actorRaw != null ? String(actorRaw) : "unknown",
      at: parseTimestampValue(getField(row, "At"))
    });
  });

  // ---- Plans ---- (Bills, Goals, Future/Calendar plans, Reminders, Notes —
  // all live in one "plans" collection, distinguished by Type. Like
  // Activities, an ID is required: a plan doc can't be safely fabricated
  // without its original id, so a row missing one is skipped rather than
  // risking a duplicate on every re-import.)
  const validPlans = [];
  planRows.forEach((row, i) => {
    const rowNum = i + 2;
    if (isBlankRow(row)) return;

    const id = firstNonEmpty(row.ID, row.Id, row.id);
    if (!id) { issues.push(`Plan row ${rowNum}: missing ID — skipped (can't safely import without the original ID).`); preImportFailed.plans++; return; }

    const type = getField(row, "Type") != null ? String(getField(row, "Type")).trim() : "";
    if (!type) { issues.push(`Plan row ${rowNum}: missing Type — skipped.`); preImportFailed.plans++; return; }

    const amountRaw = getField(row, "Amount");
    const targetRaw = getField(row, "Target");
    const currentRaw = getField(row, "Current");
    const dueDayRaw = getField(row, "DueDay");
    const paidMonthsRaw = getField(row, "PaidMonths");
    const doneRaw = getField(row, "Done");

    validPlans.push({
      id,
      type,
      date: normalizeDate(getField(row, "Date")) || null,
      title: getField(row, "Title") != null ? String(getField(row, "Title")) : "",
      amount: amountRaw !== "" && amountRaw != null && !isNaN(Number(amountRaw)) ? Number(amountRaw) : null,
      note: getField(row, "Note") != null ? String(getField(row, "Note")) : "",
      content: getField(row, "Content") != null ? String(getField(row, "Content")) : "",
      done: String(doneRaw).trim().toLowerCase() === "true" || doneRaw === true,
      dueDay: dueDayRaw !== "" && dueDayRaw != null && !isNaN(Number(dueDayRaw)) ? Number(dueDayRaw) : null,
      paidMonths: paidMonthsRaw ? String(paidMonthsRaw).split(";").map(s => s.trim()).filter(Boolean) : [],
      target: targetRaw !== "" && targetRaw != null && !isNaN(Number(targetRaw)) ? Number(targetRaw) : null,
      current: currentRaw !== "" && currentRaw != null && !isNaN(Number(currentRaw)) ? Number(currentRaw) : null,
      createdBy: getField(row, "CreatedBy") || null
    });
  });

  return { validExpenses, validLedger, validWallets, validActivities, validPlans, issues, preImportFailed };
}

function isBlankRow(row) {
  return Object.values(row).every(v => v === "" || v == null);
}

/** Case-insensitive column lookup — SheetJS turns header cells into object
 * keys verbatim, so a header like "wallet" (lowercase) is NOT the same
 * property as row.Wallet in plain JS. This was the actual root cause of the
 * Ledger sheet's own Wallet column never being read (see file header). Used
 * everywhere a column is read from a row, not just for Wallet, since the
 * same case-mismatch risk applies to any user-authored header. */
function getField(row, name) {
  if (row[name] !== undefined) return row[name]; // fast path: exact match (the common case)
  const target = name.toLowerCase();
  for (const key of Object.keys(row)) {
    if (key.trim().toLowerCase() === target) return row[key];
  }
  return undefined;
}

/** Returns the first value that isn't "" / null / undefined — unlike
 * firstNonEmpty() below, this doesn't coerce to a trimmed string, so a
 * numeric 0 (a legitimate Closing balance) is never skipped in favor of a
 * later argument. */
function firstDefined(...values) {
  for (const v of values) {
    if (v !== "" && v != null) return v;
  }
  return undefined;
}

function firstNonEmpty(...values) {
  for (const v of values) {
    if (v != null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

/**
 * Robust date parsing for values coming out of SheetJS with cellDates:true.
 * Handles: JS Date objects (built from local calendar fields, never
 * toISOString — that shifts by the local UTC offset and silently rolls
 * the date back a day for anyone east of UTC, e.g. IST), raw Excel serial
 * numbers (in case a cell wasn't recognized as a date type), and strings —
 * tried as DD/MM/YYYY or DD-MM-YYYY first (the Indian convention this app
 * is built around) before falling back to native Date parsing.
 */
function normalizeDate(value) {
  if (value === "" || value == null) return null;

  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return localDateParts(value);
  }

  if (typeof value === "number") {
    // Excel serial date (days since 1899-12-30, with a leap-year quirk XLSX.SSF handles).
    if (typeof XLSX !== "undefined" && XLSX.SSF?.parse_date_code) {
      const d = XLSX.SSF.parse_date_code(value);
      if (d && d.y) return `${pad4(d.y)}-${pad2(d.m)}-${pad2(d.d)}`;
    }
    return null;
  }

  const str = String(value).trim();
  if (!str) return null;

  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    let [, d, m, y] = dmy;
    d = Number(d); m = Number(m); y = Number(y);
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const test = new Date(y, m - 1, d);
      if (test.getFullYear() === y && test.getMonth() === m - 1 && test.getDate() === d) {
        return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
      }
    }
  }

  const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${pad4(Number(y))}-${pad2(Number(m))}-${pad2(Number(d))}`;
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return localDateParts(parsed);

  return null;
}

/**
 * Parses Excel time-of-day values to "HH:MM". Defaults to "00:00" only when
 * the value is genuinely empty or truly unparseable — and in the latter
 * case, pushes a visible issue instead of silently swallowing it (see
 * validateRows' Time-column root-cause note above).
 *
 * Root cause of "Time always came in as 00:00": the real export sheet mixes
 * native Excel time values with plain text like "8.05 PM" / "9.15 AM" — text
 * using a DOT as the hour:minute separator. The old regex only accepted a
 * colon (`\d{1,2}:\d{2}`), so every dot-separated value fell through to the
 * "00:00" fallback below. Fixed by accepting either separator, plus a bare
 * "8 PM" (hour-only, no minutes) form.
 */
function normalizeTime(value, rowNum, issues) {
  if (value === "" || value == null) return "00:00";

  if (value instanceof Date) {
    if (isNaN(value.getTime())) return "00:00";
    return `${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
  }

  if (typeof value === "number") {
    // Excel stores time as a fraction of a 24h day (0.5 = 12:00).
    const totalMinutes = Math.round((value % 1) * 24 * 60);
    return `${pad2(Math.floor(totalMinutes / 60) % 24)}:${pad2(totalMinutes % 60)}`;
  }

  const str = String(value).trim();

  // "8:05 PM", "8.05 PM", "9.15AM", "20:05", "8.05.00 PM" (colon OR dot
  // between hour/minute — the actual bug — plus an optional :SS/.SS).
  const m = str.match(/^(\d{1,2})[.:](\d{2})(?:[.:]\d{2})?\s*(AM|PM|am|pm)?$/);
  if (m) {
    let [, h, min, ap] = m;
    h = Number(h); min = Number(min);
    if (ap) {
      const upper = ap.toUpperCase();
      if (upper === "PM" && h !== 12) h += 12;
      if (upper === "AM" && h === 12) h = 0;
    }
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return `${pad2(h)}:${pad2(min)}`;
  }

  // Bare "8 PM" / "8PM" — hour only, no minutes column at all.
  const hourOnly = str.match(/^(\d{1,2})\s*(AM|PM|am|pm)$/);
  if (hourOnly) {
    let [, h, ap] = hourOnly;
    h = Number(h);
    const upper = ap.toUpperCase();
    if (upper === "PM" && h !== 12) h += 12;
    if (upper === "AM" && h === 12) h = 0;
    if (h >= 0 && h <= 23) return `${pad2(h)}:00`;
  }

  if (issues && rowNum != null) {
    issues.push(`Expense row ${rowNum}: Time "${str}" wasn't recognized — defaulted to 00:00.`);
  }
  return "00:00";
}

/** Shared dedupe key for expense rows with no ID — used identically by the
 * in-file check below and by findExistingExpenseKeys()/importToFirestore so
 * the two can never drift out of sync. Includes Note (not just
 * date+time+category+amount) so two different same-day/same-amount/
 * same-category transactions with different notes aren't falsely flagged as
 * the same expense — "the safest possible matching logic" per the fix
 * request, while still catching a true re-import of the same row. */
function expenseDedupeKey(date, time, category, amount, note) {
  return `${date}|${time}|${category}|${amount}|${note || ""}`;
}

/** Parses a cell value for the Activities sheet's "At" column into a Firestore Timestamp. Falls back to now() if unparseable. */
function parseTimestampValue(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return Timestamp.fromDate(value);
  if (typeof value === "number" && typeof XLSX !== "undefined" && XLSX.SSF?.parse_date_code) {
    const d = XLSX.SSF.parse_date_code(value);
    if (d && d.y) return Timestamp.fromDate(new Date(d.y, d.m - 1, d.d, d.H || 0, d.M || 0, d.S || 0));
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!isNaN(parsed.getTime())) return Timestamp.fromDate(parsed);
  }
  return Timestamp.now();
}

function localDateParts(d) {
  return `${pad4(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function pad2(n) { return String(n).padStart(2, "0"); }
function pad4(n) { return String(n).padStart(4, "0"); }

// ---------------------------------------------------------------------------
// Firestore lookups (bulk, before any writes)
// ---------------------------------------------------------------------------

/**
 * Finds expenses already in Firestore that match date+time+category+amount,
 * so re-importing the same spreadsheet (or an overlapping one) doesn't
 * create duplicates. Only used for rows with no explicit ID. Chunks dates
 * into groups of 30 ('in' query limit).
 */
async function findExistingExpenseKeys(dates) {
  const uniqueDates = [...new Set(dates)];
  const keys = new Set();
  for (let i = 0; i < uniqueDates.length; i += FIRESTORE_IN_LIMIT) {
    const chunk = uniqueDates.slice(i, i + FIRESTORE_IN_LIMIT);
    if (!chunk.length) continue;
    const q = query(collection(db, "expenses"), where("date", "in", chunk));
    const snap = await getDocs(q);
    snap.forEach(d => {
      const e = d.data();
      keys.add(expenseDedupeKey(e.date, e.time, e.category, e.amount, e.note));
    });
  }
  return keys;
}

/**
 * Generic bulk existence check: which of `ids` already exist as documents
 * in `colName`. Used to tell "Added" apart from "Updated" for every sheet
 * that has a stable document ID (expenses-with-ID, ledger dates, wallet
 * IDs, activity IDs) without doing one read per row.
 */
async function findExistingDocIds(colName, ids) {
  const existing = new Set();
  const uniqueIds = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < uniqueIds.length; i += FIRESTORE_IN_LIMIT) {
    const chunk = uniqueIds.slice(i, i + FIRESTORE_IN_LIMIT);
    if (!chunk.length) continue;
    const refs = chunk.map(id => doc(db, colName, id));
    const q = query(collection(db, colName), where(documentId(), "in", refs));
    const snap = await getDocs(q);
    snap.forEach(d => existing.add(d.id));
  }
  return existing;
}

function emptyBucket() { return { added: 0, updated: 0, skipped: 0, failed: 0, skippedDetails: [] }; }

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Batched upsert into Firestore across all four sheets. For every sheet:
 *   - a document with a recognized/stable ID that already exists → Updated
 *   - a document that doesn't exist yet → Added (Wallet is the one
 *     exception: it NEVER adds, see below)
 *   - an Expense row with no ID whose date+time+category+amount already
 *     exists → Skipped (benign duplicate, nothing to change)
 *   - a Wallet row whose ID doesn't match one of the 5 fixed wallet docs →
 *     Failed, nothing written (wallets are a fixed set; import must not
 *     create a 6th)
 * Calls onProgress(fraction 0-1) as it goes.
 * Returns { expenses, ledger, wallet, activities } each shaped like
 * { added, updated, skipped, failed }.
 */
export async function importToFirestore(validExpenses, validLedger, validWallets = [], validActivities = [], validPlans = [], onProgress) {
  const summary = { expenses: emptyBucket(), ledger: emptyBucket(), wallet: emptyBucket(), activities: emptyBucket(), plans: emptyBucket() };

  const idExpenseRows = validExpenses.filter(e => e.id);
  const keyExpenseRows = validExpenses.filter(e => !e.id);

  // validWallets holds two different entry shapes (see validateRows' Wallet
  // section): {id, name, amount} for the fixed 5-doc wallets/{id} snapshot,
  // and {date, wallet} for a per-date balance that merges into
  // ledger/{date}.wallet instead. Split them up front.
  const walletDocEntries = validWallets.filter(w => w && w.id);
  const walletDailyEntries = validWallets.filter(w => w && w.date);

  const ledgerDatesNeeded = [...new Set([...validLedger.map(l => l.date), ...walletDailyEntries.map(w => w.date)])];

  const [existingExpenseIds, existingLedgerDates, existingWalletIds, existingActivityIds, existingExpenseKeys, existingPlanIds] = await Promise.all([
    findExistingDocIds("expenses", idExpenseRows.map(e => e.id)),
    findExistingDocIds("ledger", ledgerDatesNeeded),
    walletDocEntries.length ? findExistingDocIds("wallets", WALLET_IDS) : Promise.resolve(new Set()),
    findExistingDocIds("activity", validActivities.map(a => a.id)),
    findExistingExpenseKeys(keyExpenseRows.map(e => e.date)),
    findExistingDocIds("plans", validPlans.map(p => p.id))
  ]);

  const totalOps = validExpenses.length + validLedger.length + validWallets.length + validActivities.length + validPlans.length;
  let done = 0;
  const tick = () => { done++; onProgress?.(totalOps ? done / totalOps : 1); };

  let batch = writeBatch(db);
  let opsInBatch = 0;
  async function flushIfNeeded() {
    if (opsInBatch >= BATCH_LIMIT) {
      await batch.commit();
      batch = writeBatch(db);
      opsInBatch = 0;
    }
  }
  function queue(ref, data, merge) {
    batch.set(ref, data, merge ? { merge: true } : undefined);
    opsInBatch++;
  }

  // ---- Expenses ----
  for (const exp of validExpenses) {
    const payload = { date: exp.date, time: exp.time, category: exp.category, amount: exp.amount, note: exp.note };
    if (exp.id) {
      const isUpdate = existingExpenseIds.has(exp.id);
      queue(doc(db, "expenses", exp.id), { ...payload, createdBy: "import", updatedAt: Timestamp.now() }, true);
      summary.expenses[isUpdate ? "updated" : "added"]++;
    } else {
      const key = expenseDedupeKey(exp.date, exp.time, exp.category, exp.amount, exp.note);
      if (existingExpenseKeys.has(key)) {
        summary.expenses.skipped++;
        summary.expenses.skippedDetails.push(`${exp.date} ${exp.time} — ${exp.category} ₹${exp.amount} (already in database, not re-imported)`);
      } else {
        existingExpenseKeys.add(key); // guard against dupes within this same import
        queue(doc(collection(db, "expenses")), { ...payload, createdBy: "import", createdAt: Timestamp.now(), updatedAt: null });
        summary.expenses.added++;
      }
    }
    tick();
    await flushIfNeeded();
  }

  // ---- Ledger ---- (doc id = date, so this always naturally updates-if-exists/creates-if-missing)
  for (const led of validLedger) {
    const isUpdate = existingLedgerDates.has(led.date);
    const payload = { date: led.date, cash: led.cash, hdfc: led.hdfc, ind: led.ind, total: led.total, updatedAt: Timestamp.now() };
    // Only set isHoliday when the sheet's Status column actually said
    // something (see validateRows) — leaving it out on merge:true writes
    // means an existing doc's holiday flag is never silently reset to
    // false just because a re-imported row happened not to carry it.
    if (led.isHoliday != null) payload.isHoliday = led.isHoliday;
    else if (!isUpdate) payload.isHoliday = false; // brand-new ledger doc still needs a default
    if (led.wallet != null) payload.wallet = led.wallet; // only set when the sheet actually had a Wallet column value
    queue(doc(db, "ledger", led.date), payload, true);
    summary.ledger[isUpdate ? "updated" : "added"]++;
    tick();
    await flushIfNeeded();
  }

  // ---- Wallet: fixed 5-doc snapshot (ID/Name/Amount or multi-wallet-column sheets) ----
  for (const w of walletDocEntries) {
    if (!existingWalletIds.has(w.id)) {
      // Should never happen once seedWalletsIfEmpty() has run, but this is
      // the hard guarantee against ever creating a 6th wallet doc.
      summary.wallet.failed++;
      tick();
      continue;
    }
    const payload = { amount: w.amount, lastEditedAt: Timestamp.now() };
    if (w.name) payload.name = w.name;
    queue(doc(db, "wallets", w.id), payload, true);
    summary.wallet.updated++;
    tick();
    await flushIfNeeded();
  }

  // ---- Wallet: per-date balance sheets (Date + a single aggregate balance
  // column, e.g. "Last Wallet Balance") — merges into ledger/{date}.wallet,
  // the same field the Ledger sheet's own Wallet column feeds. merge:true
  // only touches the `wallet` field here, so it never clobbers cash/hdfc/ind
  // written by the Ledger loop above (whether from this same import or an
  // earlier one). ----
  for (const w of walletDailyEntries) {
    const isUpdate = existingLedgerDates.has(w.date);
    queue(doc(db, "ledger", w.date), { wallet: w.wallet, updatedAt: Timestamp.now() }, true);
    summary.wallet[isUpdate ? "updated" : "added"]++;
    tick();
    await flushIfNeeded();
  }

  // ---- Activities ---- (only ever upserts rows with a known original ID)
  for (const a of validActivities) {
    const isUpdate = existingActivityIds.has(a.id);
    queue(doc(db, "activity", a.id), { type: a.type, summary: a.summary, actor: a.actor, at: a.at }, true);
    summary.activities[isUpdate ? "updated" : "added"]++;
    tick();
    await flushIfNeeded();
  }

  // ---- Plans ---- (Bills/Goals/Reminders/Notes/Calendar plans — one
  // collection, upserted by original doc id like Activities above. merge:true
  // so a partial re-export/re-import never clobbers fields the sheet didn't
  // carry, e.g. paidMonths on a Bill.)
  for (const p of validPlans) {
    const isUpdate = existingPlanIds.has(p.id);
    const payload = { type: p.type, date: p.date, title: p.title, amount: p.amount, note: p.note, done: p.done, createdBy: p.createdBy };
    if (p.dueDay != null) payload.dueDay = p.dueDay;
    if (p.paidMonths.length) payload.paidMonths = p.paidMonths;
    if (p.target != null) payload.target = p.target;
    if (p.current != null) payload.current = p.current;
    if (p.content) payload.content = p.content;
    queue(doc(db, "plans", p.id), payload, true);
    summary.plans[isUpdate ? "updated" : "added"]++;
    tick();
    await flushIfNeeded();
  }

  if (opsInBatch > 0) await batch.commit();

  return summary;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * Builds and downloads the ONE Excel workbook Settings now offers (Phase 4:
 * "Export ONE workbook" — every other export format was removed from the
 * UI). Exactly three sheets, in this order:
 *
 *   1. Expense    — ID, Date, Time, Reason, Amount, Note
 *   2. Ledger     — Date, Cash, HDFC, IND, Wallet, Liquid Cash, Opening,
 *                   Closing, Profit, Status — i.e. every column the Ledger
 *                   History page itself shows. Cash/HDFC/IND/Wallet/Closing
 *                   are the plain stored fields; Liquid Cash/Opening/Profit/
 *                   Status are the exact same *derived* values that page
 *                   computes on the fly (see attachProfitAndOpening() and
 *                   the Liquid Cash calc in js/ledger.js) — recomputed here
 *                   from the plain ledger docs so this file never has to
 *                   import from, or duplicate a write into, js/ledger.js.
 *   3. Activities — full activity log detail (see below).
 *
 * There is deliberately no separate "Wallet" sheet anymore — the 5-pot
 * Wallet Assets breakdown lives outside this export's scope per the current
 * spec (Ledger's own "Wallet" column is the single Digital Wallet number,
 * which IS included). Any sheet with zero rows is still written (empty
 * sheet), so re-uploading this same file always finds all three sheet names.
 */
export function exportToExcel(expenses, ledgerEntries, activities = [], plans = [], filename = "my-finance-export.xlsx") {
  const expenseSheet = XLSX.utils.json_to_sheet(
    expenses.map(e => ({ ID: e.id, Date: e.date, Time: e.time, Reason: e.category, Amount: e.amount, Note: e.note || "" }))
  );

  const sortedLedger = [...ledgerEntries].sort((a, b) => {
    const da = a.date || a.id, db_ = b.date || b.id;
    return da < db_ ? -1 : da > db_ ? 1 : 0;
  });
  let prevClosing = null;
  const ledgerSheet = XLSX.utils.json_to_sheet(
    sortedLedger.map((l, i) => {
      const cash = l.cash || 0, hdfc = l.hdfc || 0, ind = l.ind || 0, wallet = l.wallet || 0;
      const closing = l.total != null ? l.total : (cash + hdfc + ind + wallet + (l.walletAssets || 0));
      const liquidCash = cash + wallet;
      const opening = i === 0 ? 0 : (prevClosing || 0);
      const profit = i === 0 ? 0 : closing - opening;
      prevClosing = closing;
      return {
        Date: l.date || l.id,
        Cash: cash,
        HDFC: hdfc,
        IND: ind,
        Wallet: wallet,
        "Liquid Cash": liquidCash,
        Opening: opening,
        Closing: closing,
        Profit: profit,
        Status: l.isHoliday ? "Holiday" : "Regular"
      };
    })
  );

  const activitySheet = XLSX.utils.json_to_sheet(
    activities.map(a => {
      const meta = activityMeta(a.type);
      const at = a.at?.toDate ? a.at.toDate() : (a.at ? new Date(a.at) : null);
      return {
        ID: a.id,
        Activity: meta.label,
        Type: a.type,
        Summary: a.summary || "",
        Date: at ? `${pad4(at.getFullYear())}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}` : "",
        Time: at ? `${pad2(at.getHours())}:${pad2(at.getMinutes())}` : "",
        "By Whom": a.actor,
        At: at ? at.toISOString() : ""
      };
    })
  );

  const plansSheet = XLSX.utils.json_to_sheet(
    plans.map(p => ({
      ID: p.id,
      Type: p.type,
      Date: p.date || "",
      Title: p.title || "",
      Amount: p.amount != null ? p.amount : "",
      Note: p.note || "",
      Done: p.done ? "TRUE" : "FALSE",
      DueDay: p.dueDay != null ? p.dueDay : "",
      PaidMonths: Array.isArray(p.paidMonths) ? p.paidMonths.join(";") : "",
      Target: p.target != null ? p.target : "",
      Current: p.current != null ? p.current : "",
      Content: p.content || "",
      CreatedBy: p.createdBy || ""
    }))
  );

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, expenseSheet, "Expense");
  XLSX.utils.book_append_sheet(wb, ledgerSheet, "Ledger");
  XLSX.utils.book_append_sheet(wb, activitySheet, "Activities");
  XLSX.utils.book_append_sheet(wb, plansSheet, "Plans");
  XLSX.writeFile(wb, filename);
}

export function exportToCSV(expenses, filename = "my-finance-expenses.csv") {
  const sheet = XLSX.utils.json_to_sheet(
    expenses.map(e => ({ Date: e.date, Time: e.time, Reason: e.category, Amount: e.amount }))
  );
  const csv = XLSX.utils.sheet_to_csv(sheet);
  downloadBlob(csv, filename, "text/csv");
}

/** Full-fidelity JSON backup: expenses, ledger, wallets, and activities — everything needed to restore state exactly, including live wallet balances (unlike the spreadsheet Import path, which deliberately never touches wallets from historical data — see file header). */
export function exportToJSON(expenses, ledgerEntries, wallets = [], activities = [], plans = [], filename = "my-finance-backup.json") {
  const payload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    expenses,
    ledger: ledgerEntries,
    wallets,
    activities: activities.map(a => ({ ...a, at: a.at ? a.at.toDate().toISOString() : null })),
    plans
  }, null, 2);
  downloadBlob(payload, filename, "application/json");
}

/**
 * Restores a JSON backup produced by exportToJSON. A JSON backup is a full
 * snapshot (not a historical-data drop like spreadsheet import), so wallets
 * and activities ARE restored here — through the same upsert path as Excel
 * import (importToFirestore), so the same Added/Updated/Failed accounting
 * and the same "never create a 6th wallet" guarantee apply.
 */
export async function restoreFromJSON(file, onProgress) {
  const text = await file.text();
  const backup = JSON.parse(text);

  const expenses = (backup.expenses || []).map(e => ({
    id: e.id || null, date: e.date, time: e.time || "00:00", category: e.category, amount: Number(e.amount), note: e.note || ""
  }));
  const ledger = (backup.ledger || []).map(l => ({
    date: l.id || l.date, cash: l.cash || 0, hdfc: l.hdfc || 0, ind: l.ind || 0,
    wallet: l.wallet != null ? Number(l.wallet) : null,
    total: (l.cash || 0) + (l.hdfc || 0) + (l.ind || 0) + (l.wallet || 0)
  }));
  const wallets = (backup.wallets || [])
    .filter(w => WALLET_IDS.includes(w.id))
    .map(w => ({ id: w.id, name: w.name || null, amount: Number(w.amount) || 0 }));
  const activities = (backup.activities || [])
    .filter(a => a.id)
    .map(a => ({ id: a.id, type: a.type, summary: a.summary || "", actor: a.actor || "unknown", at: parseTimestampValue(a.at) }));
  const plans = (backup.plans || [])
    .filter(p => p.id && p.type)
    .map(p => ({
      id: p.id, type: p.type, date: p.date || null, title: p.title || "",
      amount: p.amount != null ? Number(p.amount) : null, note: p.note || "", content: p.content || "",
      done: !!p.done, dueDay: p.dueDay != null ? Number(p.dueDay) : null,
      paidMonths: Array.isArray(p.paidMonths) ? p.paidMonths : [],
      target: p.target != null ? Number(p.target) : null, current: p.current != null ? Number(p.current) : null,
      createdBy: p.createdBy || null
    }));

  return importToFirestore(expenses, ledger, wallets, activities, plans, onProgress);
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}