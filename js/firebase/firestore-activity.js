/* ==========================================================================
   ACTIVITY LOG
   ==========================================================================
   activity/{eventId}
     type: "login" | "logout" | "expense_added" | "expense_edited"
         | "ledger_created" | "ledger_updated" | "planning_created"
         | "planning_updated" | "import_completed" | "export_completed"
     summary: string        short human-readable line, e.g. "Groceries · ₹450"
     actor: string          uid of whoever triggered it
     at: Timestamp

   Writes are fire-and-forget from the caller's point of view: logActivity()
   never throws into the caller — a failed log write must not block or fail
   the real mutation (expense save, ledger save, etc.) it's describing.

   NOTE: reads are filtered to the last N days, but old docs are NOT deleted
   — there's no server/cron in this client-only Firebase app to run a sweep.
   Left to grow; if that ever becomes a real cost/size concern, a scheduled
   Cloud Function (or an admin "prune old activity" button) would be the fix.
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, addDoc, doc, deleteDoc, query, orderBy, limit, where, getDocs, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const activityCol = collection(db, "activity");

export const ACTIVITY_TYPES = {
  // --- The 10 types Activity History records (see ALLOWED_ACTIVITY_TYPES
  // below) ---
  LOGIN: "login",
  LOGOUT: "logout",
  EXPENSE_ADDED: "expense_added",       // "Expense Entry Created"
  EXPENSE_EDITED: "expense_edited",
  LEDGER_CREATED: "ledger_created",
  LEDGER_UPDATED: "ledger_updated",
  PLANNING_CREATED: "planning_created",
  PLANNING_UPDATED: "planning_updated",
  IMPORT_COMPLETED: "import_completed",
  EXPORT_COMPLETED: "export_completed",

  // --- Legacy / no-longer-recorded types. Kept as named constants only so
  // existing call sites elsewhere in the app (expense-entry.js's "delete"
  // log, ledger.js's wallet-asset log, Settings' own former Restore/
  // Rebuild/Reset/Sync/theme logs) keep passing a real string instead of
  // `undefined` — logActivity() below silently drops anything not in
  // ALLOWED_ACTIVITY_TYPES, so these are now permanently inert. ---
  EXPENSE_DELETED: "expense_deleted",
  WALLET_UPDATED: "wallet_updated",
  SETTINGS_CHANGED: "settings_changed",
  RESTORE_COMPLETED: "restore_completed",
  REBUILD_COMPLETED: "rebuild_completed",
  RESET_COMPLETED: "reset_completed",
  SYNC_COMPLETED: "sync_completed"
};

/** The exhaustive whitelist: Activity History records ONLY these 10 types.
 *  logActivity() enforces this centrally (see below) and settings-
 *  activity.js's filteredRecords() enforces it again on the read side, so
 *  even activity docs written before this change (e.g. old theme-change
 *  entries) stop appearing without needing a data migration or a Firestore
 *  composite index. */
export const ALLOWED_ACTIVITY_TYPES = new Set([
  ACTIVITY_TYPES.LOGIN,
  ACTIVITY_TYPES.LOGOUT,
  ACTIVITY_TYPES.EXPENSE_ADDED,
  ACTIVITY_TYPES.EXPENSE_EDITED,
  ACTIVITY_TYPES.LEDGER_CREATED,
  ACTIVITY_TYPES.LEDGER_UPDATED,
  ACTIVITY_TYPES.PLANNING_CREATED,
  ACTIVITY_TYPES.PLANNING_UPDATED,
  ACTIVITY_TYPES.IMPORT_COMPLETED,
  ACTIVITY_TYPES.EXPORT_COMPLETED
]);

const LABELS = {
  login: { icon: "login", label: "Login" },
  logout: { icon: "logout", label: "Logout" },
  expense_added: { icon: "add_circle", label: "Expense Entry Created" },
  expense_edited: { icon: "edit", label: "Expense Edited" },
  ledger_created: { icon: "receipt_long", label: "Ledger Created" },
  ledger_updated: { icon: "receipt_long", label: "Ledger Updated" },
  planning_created: { icon: "event_available", label: "Planning Created" },
  planning_updated: { icon: "event_repeat", label: "Planning Updated" },
  import_completed: { icon: "file_upload", label: "Import" },
  export_completed: { icon: "file_download", label: "Export" },

  // Legacy labels kept only in case an old, already-written doc of one of
  // these types is ever inspected directly (e.g. via Firestore console) —
  // settings-activity.js never renders them anymore either way.
  expense_deleted: { icon: "delete", label: "Expense Deleted" },
  wallet_updated: { icon: "account_balance_wallet", label: "Wallet Updated" },
  settings_changed: { icon: "settings", label: "Settings Changed" },
  restore_completed: { icon: "restore", label: "Backup Restored" },
  rebuild_completed: { icon: "build", label: "Database Rebuilt" },
  reset_completed: { icon: "delete_sweep", label: "Database Reset" },
  sync_completed: { icon: "sync", label: "Manual Sync" }
};

export function activityMeta(type) {
  return LABELS[type] || { icon: "circle", label: type };
}

/** Fire-and-forget: log one activity event — but ONLY if `type` is one of
 *  the 10 meaningful, data-changing types Activity History is scoped to
 *  (see ALLOWED_ACTIVITY_TYPES). Anything else (theme toggles, refresh,
 *  restore/rebuild/reset/sync button clicks, and any other UI-only
 *  interaction) is silently skipped — no Firestore write, no console
 *  noise, and the caller's real action is never affected either way since
 *  this was already fire-and-forget. Never throws. */
export async function logActivity(type, summary, actor) {
  if (!ALLOWED_ACTIVITY_TYPES.has(type)) return;
  try {
    await addDoc(activityCol, {
      type,
      summary: summary || "",
      actor: actor || "unknown",
      at: Timestamp.now()
    });
  } catch (err) {
    console.error("logActivity failed (non-fatal):", err);
  }
}

/** Last 30 days of activity, newest first. Capped at 200 rows so one noisy day can't blow up the read. */
export async function getRecentActivity(days = 30) {
  const since = Timestamp.fromMillis(Date.now() - days * 24 * 60 * 60 * 1000);
  const q = query(
    activityCol,
    where("at", ">=", since),
    orderBy("at", "desc"),
    limit(200)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/* ---------------------------------------------------------------------------
 * Settings → Activity History (lazy-loaded timeline)
 * ---------------------------------------------------------------------------
 * getActivityPage() is a cursor-paginated sibling of getRecentActivity()
 * above — same collection ref, same single-field range+orderBy shape on
 * "at" (no composite index needed), just parameterized for "load more"
 * instead of a fixed 30-day/200-row window. Type/search/date-range
 * refinement on top of a page happens client-side in settings-activity.js;
 * Firestore itself is only asked to page through "at" in order, so no new
 * indexes or schema changes are required.
 * ------------------------------------------------------------------------- */

/**
 * @param {{pageSize?:number, cursor?:Timestamp|null, direction?:"desc"|"asc"}} opts
 * @returns {Promise<{docs:Array, nextCursor:Timestamp|null, hasMore:boolean}>}
 */
export async function getActivityPage({ pageSize = 40, cursor = null, direction = "desc" } = {}) {
  const clauses = [];
  if (cursor) clauses.push(where("at", direction === "desc" ? "<" : ">", cursor));
  clauses.push(orderBy("at", direction));
  clauses.push(limit(pageSize));

  const snap = await getDocs(query(activityCol, ...clauses));
  const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  return {
    docs,
    nextCursor: docs.length ? docs[docs.length - 1].at : null,
    hasMore: docs.length === pageSize
  };
}

/**
 * Deletes the given activity doc ids. Firestore rules make /activity/**
 * append-only today (`allow update, delete: if false` — "history isn't
 * editable after the fact"), so this is expected to reject with
 * permission-denied until that rule is deliberately changed. That case is
 * treated as a normal, silent outcome here (not logged) so the caller can
 * show a calm "deletion is disabled" message instead of a console error;
 * any other failure is still logged since it would be unexpected.
 * @returns {Promise<{ok:boolean, permissionDenied:boolean}>}
 */
export async function deleteActivityDocs(ids) {
  if (!ids || !ids.length) return { ok: true, permissionDenied: false };
  try {
    await Promise.all(ids.map(id => deleteDoc(doc(db, "activity", id))));
    return { ok: true, permissionDenied: false };
  } catch (err) {
    if (err?.code === "permission-denied") return { ok: false, permissionDenied: true };
    console.error("deleteActivityDocs failed:", err);
    return { ok: false, permissionDenied: false };
  }
}