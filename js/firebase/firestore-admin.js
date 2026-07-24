/* ==========================================================================
   ADMIN MAINTENANCE OPS
   Rebuild recomputes derived fields; Reset is fully destructive and gated
   behind a typed confirmation in the UI (see settings.js).
   ========================================================================== */

import { db } from "./config.js";
import { collection, getDocs, doc, updateDoc, deleteDoc, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

/** Recomputes ledger.total for every entry — Dashboard and Analytics read
 *  ledger totals live, so there's nothing to rebuild there beyond this. */
export async function rebuildLedgerTotals(onProgress) {
  const snap = await getDocs(collection(db, "ledger"));
  const docs = snap.docs;
  let done = 0;
  for (const d of docs) {
    const data = d.data();
    const total = (data.cash || 0) + (data.hdfc || 0) + (data.ind || 0) + (data.wallet || 0);
    if (total !== data.total) {
      await updateDoc(doc(db, "ledger", d.id), { total });
    }
    done++;
    onProgress?.(docs.length ? done / docs.length : 1);
  }
  return docs.length;
}

/** Deletes every document in the given collections. ADMIN ONLY, irreversible. */
export async function resetDatabase(collections = ["expenses", "ledger", "cashCounter", "plans"], onProgress) {
  let totalDeleted = 0;
  for (const colName of collections) {
    const snap = await getDocs(collection(db, colName));
    const chunks = chunkArray(snap.docs, 400);
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      chunk.forEach(d => batch.delete(doc(db, colName, d.id)));
      await batch.commit();
      totalDeleted += chunk.length;
      onProgress?.(colName, totalDeleted);
    }
  }
  return totalDeleted;
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}