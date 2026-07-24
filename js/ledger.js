/* ==========================================================================
   LEDGER — flagship page logic. Rewritten against the existing, unchanged
   Firestore data layer (js/firebase/firestore-ledger.js) and shared UI
   components (dialog / toast / expandable / nav / select-enhance).
   ========================================================================== */

import { onAuthChange } from "./auth/auth.js";
import "./components/select-enhance.js";
import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { initNav } from "./components/nav.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";
import { confirmDialog, alertDialog } from "./components/dialog.js";

import {
  DENOMINATIONS,
  saveCashCounter,
  getCashCounter,
  seedWalletsIfEmpty,
  listenToWallets,
  updateWalletsBatch,
  getWalletsTotalAndUpdated,
  getLiveBalances,
  saveLiveBalance,
  buildLedgerDraft,
  listenToLedgerHistoryForMonth,
  listenToLedgerDate,
  getPreviousLedgerEntry,
  getRecentLedgerEntries,
  getExpensesTotalForDate,
  saveLedgerEntry,
  setLedgerHoliday,
  deleteLedgerEntry
} from "./firebase/firestore-ledger.js";

initNav("ledger");

let currentUid = "unknown";

// ---------------------------------------------------------------------------
// Element cache
// ---------------------------------------------------------------------------

const els = {
  dateLabel: document.getElementById("lgDateLabel"),
  syncBtn: document.getElementById("lgSyncBtn"),
  saveBtn: document.getElementById("lgSaveBtn"),
  saveBtnLabel: document.getElementById("lgSaveBtnLabel"),

  heroTotal: document.getElementById("lgHeroTotal"),
  heroTrendBadge: document.getElementById("lgHeroTrendBadge"),
  sparkWrap: document.getElementById("lgSparkWrap"),
  sparkTip: document.getElementById("lgSparkTip"),

  tileCash: document.getElementById("lgTileCash"),
  tileCashMeta: document.getElementById("lgTileCashMeta"),
  tileHdfc: document.getElementById("lgTileHdfc"),
  tileHdfcMeta: document.getElementById("lgTileHdfcMeta"),
  tileInd: document.getElementById("lgTileInd"),
  tileIndMeta: document.getElementById("lgTileIndMeta"),
  tileWallet: document.getElementById("lgTileWallet"),
  tileWalletMeta: document.getElementById("lgTileWalletMeta"),
  tileLiquid: document.getElementById("lgTileLiquid"),

  eqCash: document.getElementById("lgEqCash"),
  eqHdfc: document.getElementById("lgEqHdfc"),
  eqInd: document.getElementById("lgEqInd"),
  eqWallet: document.getElementById("lgEqWallet"),
  eqWalletAssets: document.getElementById("lgEqWalletAssets"),
  eqTotal: document.getElementById("lgEqTotal"),

  denomGrid: document.getElementById("lgDenomGrid"),
  denomTotal: document.getElementById("lgDenomTotal"),
  updateCashBtn: document.getElementById("lgUpdateCashBtn"),
  entryTypeChips: document.getElementById("lgEntryTypeChips"),
  notesInput: document.getElementById("lgNotesInput"),
  notesRequiredBadge: document.getElementById("lgNotesRequiredBadge"),
  notesSavedLabel: document.getElementById("lgNotesSavedLabel"),
  notesRow: document.querySelector(".lg-notes-row"),

  hdfcInput: document.getElementById("lgHdfcInput"),
  hdfcMeta: document.getElementById("lgHdfcMeta"),
  hdfcUpdateBtn: document.getElementById("lgHdfcUpdateBtn"),
  indInput: document.getElementById("lgIndInput"),
  indMeta: document.getElementById("lgIndMeta"),
  indUpdateBtn: document.getElementById("lgIndUpdateBtn"),
  walletInput: document.getElementById("lgWalletInput"),
  walletMeta: document.getElementById("lgWalletMeta"),
  walletUpdateBtn: document.getElementById("lgWalletUpdateBtn"),

  walletAssetsTotal: document.getElementById("lgWalletAssetsTotal"),
  walletAssetsMeta: document.getElementById("lgWalletAssetsMeta"),
  walletAssetsOpenBtn: document.getElementById("lgWalletAssetsOpenBtn"),

  snapOpening: document.getElementById("lgSnapOpening"),
  snapCurrent: document.getElementById("lgSnapCurrent"),
  snapProfit: document.getElementById("lgSnapProfit"),
  snapExpenses: document.getElementById("lgSnapExpenses"),
  snapNet: document.getElementById("lgSnapNet"),
  snapUpdated: document.getElementById("lgSnapUpdated"),

  savedBar: document.getElementById("lgSavedBar"),
  savedBarTitle: document.getElementById("lgSavedBarTitle"),
  discardBtn: document.getElementById("lgDiscardBtn"),
  stickyUpdateBtn: document.getElementById("lgStickyUpdateBtn"),

  historyFilterToggle: document.getElementById("lgHistoryFilterToggle"),
  historyToolbar: document.getElementById("lgHistoryToolbar"),
  historySearch: document.getElementById("lgHistorySearch"),
  historyMonth: document.getElementById("lgHistoryMonth"),
  historyFrom: document.getElementById("lgHistoryFrom"),
  historyTo: document.getElementById("lgHistoryTo"),
  historySort: document.getElementById("lgHistorySort"),
  historySubtitle: document.getElementById("lgHistorySubtitle"),
  historyList: document.getElementById("lgHistoryList"),
  historyScroll: document.getElementById("lgHistoryScroll"),
  historyPagination: document.getElementById("lgHistoryPagination"),
  viewAllHistoryBtn: document.getElementById("lgViewAllHistoryBtn"),

  walletAssetsOverlay: document.getElementById("lgWalletAssetsOverlay"),
  walletAssetsList: document.getElementById("lgWalletAssetsList"),
  walletModalTotal: document.getElementById("lgWalletModalTotal"),
  walletAssetsUpdatedMeta: document.getElementById("lgWalletAssetsUpdatedMeta"),
  walletAssetsRefreshBtn: document.getElementById("lgWalletAssetsRefreshBtn"),
  walletAssetsCloseBtn: document.getElementById("lgWalletAssetsCloseBtn"),
  walletAssetsCancelBtn: document.getElementById("lgWalletAssetsCancelBtn"),
  walletAssetsSaveBtn: document.getElementById("lgWalletAssetsSaveBtn"),

  historyEditOverlay: document.getElementById("lgHistoryEditOverlay"),
  historyEditDateLabel: document.getElementById("lgHistoryEditDateLabel"),
  historyEditCash: document.getElementById("lgHistoryEditCash"),
  historyEditHdfc: document.getElementById("lgHistoryEditHdfc"),
  historyEditInd: document.getElementById("lgHistoryEditInd"),
  historyEditWallet: document.getElementById("lgHistoryEditWallet"),
  historyEditWalletAssets: document.getElementById("lgHistoryEditWalletAssets"),
  historyEditEntryTypeChips: document.getElementById("lgHistoryEditEntryTypeChips"),
  historyEditStatus: document.getElementById("lgHistoryEditStatus"),
  historyEditNotes: document.getElementById("lgHistoryEditNotes"),
  historyEditNotesRequired: document.getElementById("lgHistoryEditNotesRequired"),
  historyEditSavedMeta: document.getElementById("lgHistoryEditSavedMeta"),
  historyEditLiveTotal: document.getElementById("lgHistoryEditLiveTotal"),
  historyEditCloseBtn: document.getElementById("lgHistoryEditCloseBtn"),
  historyEditCancelBtn: document.getElementById("lgHistoryEditCancelBtn"),
  historyEditSaveBtn: document.getElementById("lgHistoryEditSaveBtn"),

  summaryDetailOverlay: document.getElementById("lgSummaryDetailOverlay"),
  summaryDetailTitle: document.getElementById("lgSummaryDetailTitle"),
  summaryDetailUpdated: document.getElementById("lgSummaryDetailUpdated"),
  summaryDetailBody: document.getElementById("lgSummaryDetailBody"),
  summaryDetailCloseBtn: document.getElementById("lgSummaryDetailCloseBtn")
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let denomCounts = Object.fromEntries(DENOMINATIONS.map((d) => [d, 0]));
let savedDenomCounts = { ...denomCounts };
const denomAmountEls = new Map();

let wallets = [];
let todayLedger = null;        // the saved ledger/{today} doc, if any
let isDirty = false;
let entryType = "regular";     // "regular" | "others" — Section 7
let editEntryType = "regular"; // same, scoped to the History Edit modal

let fullHistoryRows = [];
let historyFilteredRows = [];
let currentHistoryMonth = null;
let historyUnsub = null;
let historyPage = 1;
const HISTORY_PAGE_SIZE = 10;
let editingDocId = null; // set while the History Edit modal targets an existing doc

let activeMenuCleanup = null; // closes the currently-open 3-dot context menu
let snapshotDebounceTimer = null;

init();

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function init() {
  const now = new Date();
  els.dateLabel.textContent = now.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", weekday: "long" });

  renderDenomGrid();
  wireDenomGrid();
  wireEntryTypeChips();
  wireBankWalletFields();
  wireWalletAssetsModal();
  wireWalletAssetsCard();
  wireSaveAndDiscard();
  wireSyncButton();
  wireHistoryToolbar();
  wireHistoryEditModal();
  wireSummaryDetailPopup();
  wireHeroTiles();
  wireGlobalKeyboardShortcuts();

  if (IS_CONFIG_PLACEHOLDER) {
    els.walletAssetsList.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption)">Connect Firebase to load wallets.</p>`;
    els.historyList.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption);padding:var(--space-4)">Connect Firebase to load ledger history.</p>`;
    return;
  }

  onAuthChange((user) => {
    if (!user) { window.location.href = "../index.html"; return; }
    currentUid = user.uid;
    seedWalletsIfEmpty();
    bootstrapWorkspace();
    subscribeHistoryForMonth(todayStr().slice(0, 7));
    renderHeroTrend();
  });
}

/** Loads everything the workspace needs on first paint: staged Cash Counter
 *  / live balances, current wallet totals, and — critically — today's ledger
 *  entry if one exists, or a freshly-built holiday-aware draft (Section 6)
 *  if it doesn't. */
async function bootstrapWorkspace() {
  try {
    const dateStr = todayStr();

    // Live subscription to today's own ledger doc — not a one-off read —
    // so a holiday toggle or an edit made through History (Section 4/6)
    // keeps todayLedger, the Save/Update bar, and the Snapshot in sync
    // automatically instead of going stale until the next full reload.
    const savedToday = await new Promise((resolve) => {
      let resolved = false;
      listenToLedgerDate(dateStr, (entry) => {
        todayLedger = entry;
        if (!resolved) { resolved = true; resolve(entry); return; }
        refreshSavedBar();
        refreshLedgerSnapshot();
      });
    });

    const [cashCounter, liveBalances, walletTotals] = await Promise.all([
      getCashCounter(dateStr),
      getLiveBalances(),
      getWalletsTotalAndUpdated()
    ]);

    if (savedToday) {
      entryType = savedToday.entryType === "others" ? "others" : "regular";
      const chip = els.entryTypeChips?.querySelector(`[data-entry-type="${entryType}"]`);
      if (chip) [...els.entryTypeChips.children].forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
      if (els.notesRequiredBadge) els.notesRequiredBadge.hidden = entryType !== "others";
      if (els.notesInput) els.notesInput.value = savedToday.notes || "";
      if (els.notesSavedLabel && savedToday.updatedAt?.toDate) els.notesSavedLabel.textContent = `Saved ${formatUpdatedLabel(savedToday.updatedAt.toDate(), true)}`;
    }

    if (cashCounter.exists) {
      denomCounts = Object.fromEntries(DENOMINATIONS.map((d) => [d, Number(cashCounter.denominations?.[d]) || 0]));
      renderDenomGrid();
      savedDenomCounts = { ...denomCounts };
      if (els.tileCashMeta && cashCounter.updatedAt?.toDate) els.tileCashMeta.textContent = formatUpdatedLabel(cashCounter.updatedAt.toDate());
    }

    // Section 6 — Sunday/holiday logic: if neither a Cash Counter entry nor
    // a saved ledger entry exists yet for today, prefill the workspace with
    // the holiday-aware draft (Opening Cash − Holiday Expenses on a holiday;
    // HDFC/IND/Wallet simply carried forward) so the numbers on screen are
    // never wrong or blank on a fresh Sunday/holiday load.
    if (!cashCounter.exists && !savedToday) {
      const draft = await buildLedgerDraft(dateStr, false);
      if (els.hdfcInput) els.hdfcInput.value = liveBalances.hdfc ?? draft.hdfc;
      if (els.indInput) els.indInput.value = liveBalances.ind ?? draft.ind;
      if (els.walletInput) els.walletInput.value = liveBalances.wallet ?? draft.wallet;
      if (draft.isHoliday) showToast(`Holiday detected — Cash carries forward as ${formatRupee(draft.cash)}`, "info");
    } else {
      if (els.hdfcInput) els.hdfcInput.value = liveBalances.hdfc ?? (savedToday?.hdfc ?? 0);
      if (els.indInput) els.indInput.value = liveBalances.ind ?? (savedToday?.ind ?? 0);
      if (els.walletInput) els.walletInput.value = liveBalances.wallet ?? (savedToday?.wallet ?? 0);
    }

    if (els.hdfcMeta && liveBalances.hdfcUpdatedAt?.toDate) els.hdfcMeta.textContent = formatUpdatedLabel(liveBalances.hdfcUpdatedAt.toDate());
    if (els.indMeta && liveBalances.indUpdatedAt?.toDate) els.indMeta.textContent = formatUpdatedLabel(liveBalances.indUpdatedAt.toDate());
    if (els.walletMeta && liveBalances.walletUpdatedAt?.toDate) els.walletMeta.textContent = formatUpdatedLabel(liveBalances.walletUpdatedAt.toDate());

    renderWalletAssetsCard(walletTotals.total, walletTotals.latest);

    refreshSavedBar();
    refreshLedgerSnapshot();
  } catch (err) {
    console.error("bootstrapWorkspace error:", err);
    showToast("Couldn't load today's workspace", "error");
  }
}

// ---------------------------------------------------------------------------
// Section 1 + 5 — Cash Counter
// ---------------------------------------------------------------------------

function renderDenomGrid() {
  els.denomGrid.innerHTML = "";
  denomAmountEls.clear();
  DENOMINATIONS.forEach((value) => {
    const row = document.createElement("div");
    row.className = "lg-denom-row";
    row.innerHTML = `
      <div class="lg-denom-row__icon"><span class="material-symbols-rounded">payments</span></div>
      <div class="lg-denom-row__label">₹${value}</div>
      <input type="number" min="0" step="1" inputmode="numeric" value="${denomCounts[value] || 0}"
        class="lg-denom-row__input numeric" data-count="${value}" placeholder="0" aria-label="Number of ₹${value} notes" />
      <div class="lg-denom-row__amount numeric" id="lgDenomAmount-${value}">${formatRupee(0)}</div>
    `;
    els.denomGrid.appendChild(row);
    denomAmountEls.set(value, row.querySelector(`#lgDenomAmount-${value}`));
  });
  refreshDenomAmounts();
}

function wireDenomGrid() {
  els.denomGrid.addEventListener("input", (e) => {
    const input = e.target.closest("[data-count]");
    if (!input) return;
    let val = parseInt(input.value, 10);
    if (isNaN(val) || val < 0) val = 0;
    input.value = val;
    denomCounts[input.dataset.count] = val;
    refreshDenomAmounts();
    markDirty();
  });
  els.notesInput?.addEventListener("input", () => {
    clearNotesInvalid();
    markDirty();
  });
  els.updateCashBtn?.addEventListener("click", updateCashCounterOnly);
}

function refreshDenomAmounts() {
  DENOMINATIONS.forEach((value) => {
    const el = denomAmountEls.get(value);
    if (el) el.textContent = formatRupee(value * (denomCounts[value] || 0));
  });
  updateDenomTotal();
}

function denomCashTotal() {
  return DENOMINATIONS.reduce((sum, d) => sum + d * (denomCounts[d] || 0), 0);
}

function updateDenomTotal() {
  const total = denomCashTotal();
  setNumberWithPulse(els.denomTotal, total);
  refreshLedgerSnapshot();
  return total;
}

async function updateCashCounterOnly() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
  els.updateCashBtn.disabled = true;
  try {
    const dateStr = todayStr();
    const cashTotal = await saveCashCounter(dateStr, denomCounts);
    savedDenomCounts = { ...denomCounts };
    if (els.tileCashMeta) els.tileCashMeta.textContent = formatUpdatedLabel(new Date());
    logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${dateStr} · Cash Counter · ${formatRupee(cashTotal)}`, currentUid);
    showToast(`Cash Counter updated: ${formatRupee(cashTotal)}`, "success");
    refreshLedgerSnapshot();
  } catch (err) {
    console.error(err);
    showToast("Update failed", "error");
  } finally {
    els.updateCashBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Section 7 — Entry Type / "Others" mandatory notes
// ---------------------------------------------------------------------------

function wireEntryTypeChips() {
  els.entryTypeChips?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-entry-type]");
    if (!chip) return;
    entryType = chip.dataset.entryType;
    [...els.entryTypeChips.children].forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    if (els.notesRequiredBadge) els.notesRequiredBadge.hidden = entryType !== "others";
    if (entryType !== "others") clearNotesInvalid();
    markDirty();
  });

  els.historyEditEntryTypeChips?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-entry-type]");
    if (!chip) return;
    editEntryType = chip.dataset.entryType;
    [...els.historyEditEntryTypeChips.children].forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    if (els.historyEditNotesRequired) els.historyEditNotesRequired.hidden = editEntryType !== "others";
  });
}

function clearNotesInvalid() {
  els.notesRow?.classList.remove("lg-field-invalid");
}

/** Blocks Save when Entry Type is "Others" and Notes is empty — a modern
 *  warning dialog (not a native alert) explains why, per Section 7. Returns
 *  true if the caller may proceed. */
async function validateOthersNotes(notesValue, { forEdit = false } = {}) {
  const type = forEdit ? editEntryType : entryType;
  if (type !== "others") return true;
  if (notesValue && notesValue.trim().length > 0) return true;

  if (forEdit) {
    els.historyEditNotes?.classList.add("field--error");
  } else {
    els.notesRow?.classList.add("lg-field-invalid");
    els.notesInput?.focus();
  }
  await alertDialog(
    "You've marked this entry as \u201COthers\u201D, which requires a note explaining the change before it can be saved.",
    { title: "Note required", tone: "warning", okLabel: "Got it" }
  );
  return false;
}

// ---------------------------------------------------------------------------
// Section 1 — Bank & Digital Wallet
// ---------------------------------------------------------------------------

function wireBankWalletFields() {
  els.hdfcInput?.addEventListener("input", () => { refreshLedgerSnapshot(); markDirty(); });
  els.indInput?.addEventListener("input", () => { refreshLedgerSnapshot(); markDirty(); });
  els.walletInput?.addEventListener("input", () => { refreshLedgerSnapshot(); markDirty(); });

  els.hdfcUpdateBtn?.addEventListener("click", () => updateSingleField("hdfc", els.hdfcInput, "HDFC", els.hdfcUpdateBtn, els.hdfcMeta, els.tileHdfc, els.tileHdfcMeta));
  els.indUpdateBtn?.addEventListener("click", () => updateSingleField("ind", els.indInput, "IND Bank", els.indUpdateBtn, els.indMeta, els.tileInd, els.tileIndMeta));
  els.walletUpdateBtn?.addEventListener("click", () => updateSingleField("wallet", els.walletInput, "Digital Wallet", els.walletUpdateBtn, els.walletMeta, els.tileWallet, els.tileWalletMeta));
}

async function updateSingleField(field, input, label, btn, metaEl, tileEl, tileMetaEl) {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
  const value = Number(input?.value || 0);
  if (btn) btn.disabled = true;
  try {
    await saveLiveBalance(field, value);
    const now = new Date();
    if (metaEl) metaEl.textContent = formatUpdatedLabel(now);
    if (tileEl) setNumberWithPulse(tileEl, value);
    if (tileMetaEl) tileMetaEl.textContent = formatUpdatedLabel(now);
    logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${todayStr()} · ${label} · ${formatRupee(value)}`, currentUid);
    showToast(`${label} updated: ${formatRupee(value)}`, "success");
    refreshLedgerSnapshot();
  } catch (err) {
    console.error(err);
    showToast("Update failed", "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Section 3 — Wallet Assets modal
// ---------------------------------------------------------------------------

function wireWalletAssetsModal() {
  els.walletAssetsCloseBtn?.addEventListener("click", () => closeOverlay(els.walletAssetsOverlay));
  els.walletAssetsCancelBtn?.addEventListener("click", () => closeOverlay(els.walletAssetsOverlay));
  els.walletAssetsOverlay?.addEventListener("click", (e) => { if (e.target === els.walletAssetsOverlay) closeOverlay(els.walletAssetsOverlay); });
  els.walletAssetsSaveBtn?.addEventListener("click", saveWalletAssets);
  els.walletAssetsRefreshBtn?.addEventListener("click", async () => {
    const dirty = [...els.walletAssetsList.querySelectorAll(".lg-wallet-row")].some((row) => {
      const w = wallets.find((x) => x.id === row.dataset.walletId);
      const nameNow = row.querySelector("[data-wallet-name]")?.value.trim() || "";
      const amountNow = Number(row.querySelector(".wallet-asset-row__amount")?.value || 0);
      return w && (nameNow !== (w.name || "") || amountNow !== (w.amount || 0));
    });
    if (dirty) {
      const proceed = await confirmDialog("Refreshing will discard your unsaved wallet edits. Continue?", { title: "Discard edits?", tone: "danger", confirmLabel: "Refresh" });
      if (!proceed) return;
    }
    renderWalletAssetsList();
    showToast("Wallet balances refreshed", "info");
  });
  els.walletAssetsList?.addEventListener("input", (e) => {
    if (e.target.classList.contains("wallet-asset-row__amount")) updateWalletAssetsModalTotal();
  });

  if (IS_CONFIG_PLACEHOLDER) return;
  listenToWallets((rows) => {
    wallets = rows.sort((a, b) => a.id.localeCompare(b.id));
    renderWalletAssetsList();
    refreshLedgerSnapshot();
    getWalletsTotalAndUpdated().then(({ total, latest }) => renderWalletAssetsCard(total, latest));
  });
}

function wireWalletAssetsCard() {
  els.walletAssetsOpenBtn?.addEventListener("click", () => openOverlay(els.walletAssetsOverlay));
}

function renderWalletAssetsCard(total, latest) {
  setNumberWithPulse(els.walletAssetsTotal, total || 0);
  els.walletAssetsMeta.textContent = latest ? `Last updated ${formatUpdatedLabel(latest)}` : "Not updated yet";
  setNumberWithPulse(els.tileLiquid, total || 0);
}

function renderWalletAssetsList() {
  if (!wallets.length) {
    els.walletAssetsList.innerHTML = `<div class="lg-empty-state"><span class="material-symbols-rounded">account_balance_wallet</span><p>No wallets yet.</p></div>`;
    updateWalletAssetsModalTotal();
    return;
  }
  els.walletAssetsList.innerHTML = wallets.map((w) => `
    <div class="lg-wallet-row" data-wallet-id="${escapeAttr(w.id)}">
      <div class="lg-wallet-row__icon"><span class="material-symbols-rounded">account_balance_wallet</span></div>
      <div class="lg-wallet-row__body">
        <input class="lg-wallet-row__name-input" data-wallet-name value="${escapeAttr(w.name || "")}" aria-label="Wallet name" />
        <div class="lg-wallet-row__meta">${w.lastEditedAt?.toDate ? "Updated " + formatUpdatedLabel(w.lastEditedAt.toDate()) : "Not edited yet"}</div>
      </div>
      <div class="lg-wallet-row__amount-wrap">
        <span class="lg-prefix">₹</span>
        <input type="number" class="wallet-asset-row__amount numeric" value="${w.amount || 0}" min="0" inputmode="decimal" aria-label="${escapeAttr(w.name || "Wallet")} amount" />
      </div>
    </div>
  `).join("");
  updateWalletAssetsModalTotal();
}

function updateWalletAssetsModalTotal() {
  const rows = els.walletAssetsList.querySelectorAll(".lg-wallet-row");
  let total = 0;
  rows.forEach((row) => { total += Number(row.querySelector(".wallet-asset-row__amount")?.value || 0); });
  setNumberWithPulse(els.walletModalTotal, total);
  els.walletAssetsUpdatedMeta.textContent = `${wallets.length} wallet${wallets.length === 1 ? "" : "s"}`;
}

async function saveWalletAssets() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
  const rows = els.walletAssetsList.querySelectorAll(".lg-wallet-row");
  if (!rows.length) { showToast("No wallets to update", "info"); return; }
  els.walletAssetsSaveBtn.disabled = true;
  try {
    const updates = [...rows].map((row) => ({
      walletId: row.dataset.walletId,
      name: row.querySelector("[data-wallet-name]").value.trim() || "Wallet",
      amount: Number(row.querySelector(".wallet-asset-row__amount").value || 0)
    }));
    await updateWalletsBatch(updates);
    const total = updates.reduce((sum, u) => sum + u.amount, 0);
    logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${todayStr()} · Wallet Assets · ${formatRupee(total)}`, currentUid);
    showToast("Wallet Assets updated", "success");
    closeOverlay(els.walletAssetsOverlay);
  } catch (err) {
    console.error(err);
    showToast("Update failed", "error");
  } finally {
    els.walletAssetsSaveBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Section 8 — Live Summary equation
// ---------------------------------------------------------------------------

function currentWalletAssetsTotal() {
  return wallets.reduce((sum, w) => sum + (w.amount || 0), 0);
}

function refreshLiveSummaryEquation(cash, hdfc, ind, wallet) {
  const walletAssets = currentWalletAssetsTotal();
  const total = cash + hdfc + ind + wallet + walletAssets;
  flashSet(els.eqCash, cash);
  flashSet(els.eqHdfc, hdfc);
  flashSet(els.eqInd, ind);
  flashSet(els.eqWallet, wallet);
  flashSet(els.eqWalletAssets, walletAssets);
  flashSet(els.eqTotal, total);
  setNumberWithPulse(els.heroTotal, total);
  setNumberWithPulse(els.tileCash, cash);
  setNumberWithPulse(els.tileHdfc, hdfc);
  setNumberWithPulse(els.tileInd, ind);
  setNumberWithPulse(els.tileWallet, wallet);
}

function flashSet(el, value) {
  if (!el) return;
  el.textContent = formatRupee(value);
  const term = el.closest(".lg-term");
  if (term) {
    term.classList.remove("lg-flash");
    void term.offsetWidth;
    term.classList.add("lg-flash");
  }
}

// ---------------------------------------------------------------------------
// Section 9 — Ledger Snapshot
// ---------------------------------------------------------------------------

function refreshLedgerSnapshot() {
  const cash = denomCashTotal();
  const hdfc = Number(els.hdfcInput?.value || 0);
  const ind = Number(els.indInput?.value || 0);
  const wallet = Number(els.walletInput?.value || 0);
  const walletAssets = currentWalletAssetsTotal();
  const current = cash + hdfc + ind + wallet + walletAssets;

  setNumberWithPulse(els.snapCurrent, current);
  els.snapUpdated.textContent = todayLedger?.updatedAt?.toDate ? formatUpdatedLabel(todayLedger.updatedAt.toDate(), true) : "Not saved yet";
  refreshLiveSummaryEquation(cash, hdfc, ind, wallet);
  refreshSavedBar();

  if (IS_CONFIG_PLACEHOLDER) return;
  clearTimeout(snapshotDebounceTimer);
  snapshotDebounceTimer = setTimeout(() => refreshLedgerSnapshotNetworkPart(current), 350);
}

async function refreshLedgerSnapshotNetworkPart(current) {
  try {
    const dateStr = todayStr();
    const [previous, expenses] = await Promise.all([
      getPreviousLedgerEntry(dateStr),
      getExpensesTotalForDate(dateStr)
    ]);
    const opening = previous?.total || 0;
    const profit = current - opening;
    const net = current - expenses;

    setNumberWithPulse(els.snapOpening, opening);
    setNumberWithPulse(els.snapExpenses, expenses);
    setNumberWithPulse(els.snapNet, net);
    els.snapProfit.textContent = `${profit >= 0 ? "+" : ""}${formatRupee(profit)}`;
    els.snapProfit.classList.toggle("lg-value-up", profit >= 0);
    els.snapProfit.classList.toggle("lg-value-down", profit < 0);
  } catch (err) {
    console.error("refreshLedgerSnapshot error:", err);
  }
}

// ---------------------------------------------------------------------------
// Hero total + sparkline trend (Section: hero / summary polish)
// ---------------------------------------------------------------------------

async function renderHeroTrend() {
  if (IS_CONFIG_PLACEHOLDER) return;
  try {
    const entries = await getRecentLedgerEntries(todayStr(), 10);
    if (!entries.length) return;

    const values = entries.map((e) => e.total || 0);
    const min = Math.min(...values), max = Math.max(...values);
    const range = max - min || 1;
    const w = 300, h = 56;
    const points = values.map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * w;
      const y = h - ((v - min) / range) * h;
      return [x, y];
    });
    const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");

    els.sparkWrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <path d="${path}" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        <path d="${path} L${w},${h} L0,${h} Z" fill="rgba(255,255,255,0.14)" stroke="none" />
      </svg>
      <div class="lg-spark-tip" id="lgSparkTip" hidden></div>
    `;
    els.sparkTip = document.getElementById("lgSparkTip");
    wireSparklineHover(entries, points, w);

    if (values.length >= 2) {
      const delta = values[values.length - 1] - values[values.length - 2];
      els.heroTrendBadge.textContent = `${delta >= 0 ? "+" : "-"}${formatRupee(Math.abs(delta))}`;
      els.heroTrendBadge.className = `lg-hero__badge ${delta >= 0 ? "lg-hero__badge--up" : "lg-hero__badge--down"}`;
    }
  } catch (err) {
    console.error("renderHeroTrend error:", err);
  }
}

function wireSparklineHover(entries, points, svgWidth) {
  const svg = els.sparkWrap.querySelector("svg");
  if (!svg) return;
  const showAt = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * svgWidth;
    let nearest = 0, best = Infinity;
    points.forEach((p, i) => { const d = Math.abs(p[0] - relX); if (d < best) { best = d; nearest = i; } });
    const entry = entries[nearest];
    if (!entry || !els.sparkTip) return;
    els.sparkTip.textContent = `${entry.id} · ${formatRupee(entry.total || 0)}`;
    els.sparkTip.style.left = `${(points[nearest][0] / svgWidth) * 100}%`;
    els.sparkTip.hidden = false;
  };
  els.sparkWrap.addEventListener("pointermove", (e) => showAt(e.clientX));
  els.sparkWrap.addEventListener("pointerleave", () => { if (els.sparkTip) els.sparkTip.hidden = true; });
}

function wireHeroTiles() {
  document.querySelectorAll(".lg-tile[data-tile]").forEach((tile) => {
    tile.addEventListener("click", () => openTileDetail(tile.dataset.tile));
  });
}

async function openTileDetail(kind) {
  const map = {
    cash: { title: "Cash", rows: [["Denomination total", formatRupee(denomCashTotal())], ["Notes", els.notesInput?.value || "—"]] },
    hdfc: { title: "HDFC Bank", rows: [["Current balance", formatRupee(Number(els.hdfcInput?.value || 0))], ["Last updated", els.hdfcMeta.textContent]] },
    ind: { title: "IND Bank", rows: [["Current balance", formatRupee(Number(els.indInput?.value || 0))], ["Last updated", els.indMeta.textContent]] },
    wallet: { title: "Digital Wallet", rows: [["Current balance", formatRupee(Number(els.walletInput?.value || 0))], ["Last updated", els.walletMeta.textContent]] },
    liquid: { title: "Liquid Cash (Wallet Assets)", rows: wallets.map((w) => [w.name, formatRupee(w.amount || 0)]) }
  };
  const data = map[kind];
  if (!data) return;
  els.summaryDetailTitle.textContent = data.title;
  els.summaryDetailUpdated.textContent = `As of ${formatUpdatedLabel(new Date(), true)}`;
  els.summaryDetailBody.innerHTML = data.rows.map(([k, v]) => `<div class="lg-detail-list__row"><span>${escapeHtml(k)}</span><span>${escapeHtml(String(v))}</span></div>`).join("") || `<p style="color:var(--text-muted);font-size:var(--fs-caption)">Nothing to show yet.</p>`;
  openOverlay(els.summaryDetailOverlay);
}

function wireSummaryDetailPopup() {
  els.summaryDetailCloseBtn?.addEventListener("click", () => closeOverlay(els.summaryDetailOverlay));
  els.summaryDetailOverlay?.addEventListener("click", (e) => { if (e.target === els.summaryDetailOverlay) closeOverlay(els.summaryDetailOverlay); });
}

// ---------------------------------------------------------------------------
// Sync — read-only reload of staged Cash / HDFC / IND / Wallet / Wallet
// Assets into the workspace. Never writes anywhere (see firestore-ledger.js
// syncLedgerDraft spec).
// ---------------------------------------------------------------------------

function wireSyncButton() {
  els.syncBtn?.addEventListener("click", doSync);
}

async function doSync() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't sync — Firebase not configured", "error"); return; }
  els.syncBtn.classList.add("is-spinning");
  els.syncBtn.disabled = true;
  try {
    const dateStr = todayStr();
    const [cashCounter, liveBalances, walletTotals] = await Promise.all([
      getCashCounter(dateStr),
      getLiveBalances(),
      getWalletsTotalAndUpdated()
    ]);

    if (cashCounter.exists) {
      denomCounts = Object.fromEntries(DENOMINATIONS.map((d) => [d, Number(cashCounter.denominations?.[d]) || 0]));
      renderDenomGrid();
      savedDenomCounts = { ...denomCounts };
    }
    if (els.hdfcInput) els.hdfcInput.value = liveBalances.hdfc ?? 0;
    if (els.indInput) els.indInput.value = liveBalances.ind ?? 0;
    if (els.walletInput) els.walletInput.value = liveBalances.wallet ?? 0;

    renderWalletAssetsCard(walletTotals.total, walletTotals.latest);
    refreshLedgerSnapshot();
    showToast("Synced latest balances", "success");
  } catch (err) {
    console.error(err);
    showToast("Sync failed", "error");
  } finally {
    els.syncBtn.classList.remove("is-spinning");
    els.syncBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Section 10 — Save Ledger / Update Ledger / Already Saved bar
// ---------------------------------------------------------------------------

function markDirty() {
  isDirty = true;
  refreshSavedBar();
}

function wireSaveAndDiscard() {
  els.saveBtn?.addEventListener("click", doSaveLedger);
  els.stickyUpdateBtn?.addEventListener("click", doSaveLedger);
  els.discardBtn?.addEventListener("click", doDiscardChanges);
}

function refreshSavedBar() {
  const hasSavedEntry = !!todayLedger;
  els.saveBtnLabel.textContent = hasSavedEntry ? "Update Ledger" : "Save Ledger";

  if (hasSavedEntry && !isDirty) {
    els.savedBarTitle.textContent = "Already saved for today";
    els.savedBar.hidden = false;
    els.stickyUpdateBtn.textContent = "Update Ledger";
  } else if (hasSavedEntry && isDirty) {
    els.savedBarTitle.textContent = "Unsaved changes";
    els.savedBar.hidden = false;
    els.stickyUpdateBtn.textContent = "Update Ledger";
  } else if (!hasSavedEntry && isDirty) {
    els.savedBarTitle.textContent = "Not saved yet";
    els.savedBar.hidden = false;
    els.stickyUpdateBtn.textContent = "Save Ledger";
  } else {
    els.savedBar.hidden = true;
  }
}

async function doSaveLedger() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }

  const ok = await validateOthersNotes(els.notesInput?.value || "");
  if (!ok) return;

  const dateStr = todayStr();
  const cash = denomCashTotal();
  const hdfc = Number(els.hdfcInput?.value || 0);
  const ind = Number(els.indInput?.value || 0);
  const wallet = Number(els.walletInput?.value || 0);
  const walletAssets = currentWalletAssetsTotal();
  const isHoliday = todayLedger?.isHoliday ?? isSundayLocal(dateStr);

  const proceed = await confirmDialog(
    todayLedger
      ? `Update today's saved ledger entry to Total ${formatRupee(cash + hdfc + ind + wallet + walletAssets)}?`
      : `Save today's ledger entry — Total ${formatRupee(cash + hdfc + ind + wallet + walletAssets)}?`,
    { title: todayLedger ? "Update Ledger" : "Save Ledger", tone: "info", confirmLabel: todayLedger ? "Update" : "Save" }
  );
  if (!proceed) return;

  els.saveBtn.disabled = true;
  els.stickyUpdateBtn.disabled = true;
  try {
    const draft = {
      date: dateStr, cash, hdfc, ind, wallet, walletAssets,
      isHoliday, synced: true,
      notes: els.notesInput?.value?.trim() || "",
      entryType
    };
    await saveLedgerEntry(draft);
    const wasNew = !todayLedger;
    todayLedger = { ...draft, id: dateStr, updatedAt: { toDate: () => new Date() } };
    isDirty = false;
    savedDenomCounts = { ...denomCounts };
    if (els.notesSavedLabel) els.notesSavedLabel.textContent = `Saved ${formatUpdatedLabel(new Date(), true)}`;

    logActivity(wasNew ? ACTIVITY_TYPES.LEDGER_CREATED : ACTIVITY_TYPES.LEDGER_UPDATED, `${dateStr} · Ledger ${wasNew ? "created" : "updated"} · ${formatRupee(draft.cash + draft.hdfc + draft.ind + draft.wallet + draft.walletAssets)}`, currentUid);
    showToast(wasNew ? "Ledger saved" : "Ledger updated", "success");
    refreshLedgerSnapshot();
    refreshSavedBar();
  } catch (err) {
    console.error(err);
    showToast("Save failed", "error");
  } finally {
    els.saveBtn.disabled = false;
    els.stickyUpdateBtn.disabled = false;
  }
}

async function doDiscardChanges() {
  const proceed = await confirmDialog("Discard all unsaved changes on this page? This can't be undone.", { title: "Discard changes?", tone: "danger", confirmLabel: "Discard" });
  if (!proceed) return;
  denomCounts = { ...savedDenomCounts };
  renderDenomGrid();
  if (todayLedger) {
    if (els.hdfcInput) els.hdfcInput.value = todayLedger.hdfc ?? 0;
    if (els.indInput) els.indInput.value = todayLedger.ind ?? 0;
    if (els.walletInput) els.walletInput.value = todayLedger.wallet ?? 0;
    if (els.notesInput) els.notesInput.value = todayLedger.notes || "";
  }
  isDirty = false;
  refreshLedgerSnapshot();
  showToast("Changes discarded", "info");
}

/** Section 6 — Sunday logic, purely as a fallback display helper; the
 *  authoritative isHoliday flag always comes from firestore-ledger.js's own
 *  isSunday()-backed buildLedgerDraft()/saved doc, never recomputed here for
 *  writes. Only used to pre-fill the confirm-dialog wording before a first
 *  save of the day. */
function isSundayLocal(dateStr) {
  return new Date(dateStr + "T00:00:00").getDay() === 0;
}

// ---------------------------------------------------------------------------
// Section 4 + 6 — Ledger History (month-scoped, filters, pagination, 3-dot
// context menu that is always clamped to the viewport)
// ---------------------------------------------------------------------------

function wireHistoryToolbar() {
  els.historyFilterToggle?.addEventListener("click", () => {
    els.historyToolbar.hidden = !els.historyToolbar.hidden;
  });
  els.historySearch?.addEventListener("input", () => { historyPage = 1; applyHistoryFilters(); });
  els.historyFrom?.addEventListener("change", () => { historyPage = 1; applyHistoryFilters(); });
  els.historyTo?.addEventListener("change", () => { historyPage = 1; applyHistoryFilters(); });
  els.historySort?.addEventListener("change", () => { historyPage = 1; applyHistoryFilters(); });
  els.historyMonth?.addEventListener("change", () => {
    subscribeHistoryForMonth(els.historyMonth.value);
  });
  els.viewAllHistoryBtn?.addEventListener("click", () => {
    populateMonthOptions();
    els.historyToolbar.hidden = false;
    els.historyMonth.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}

function populateMonthOptions() {
  if (els.historyMonth.dataset.populated) return;
  els.historyMonth.dataset.populated = "1";
  const now = new Date();
  const opts = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    opts.push(`<option value="${val}">${label}</option>`);
  }
  els.historyMonth.innerHTML = opts.join("");
}

function subscribeHistoryForMonth(monthStr) {
  currentHistoryMonth = monthStr;
  historyPage = 1;
  populateMonthOptions();
  if (els.historyMonth.value !== monthStr) els.historyMonth.value = monthStr;
  els.historySubtitle.textContent = new Date(monthStr + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  if (historyUnsub) historyUnsub();
  historyUnsub = listenToLedgerHistoryForMonth(monthStr, (rows) => {
    fullHistoryRows = rows;
    applyHistoryFilters();
  });
}

function applyHistoryFilters() {
  let rows = [...fullHistoryRows];

  const q = (els.historySearch?.value || "").trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.id.toLowerCase().includes(q));

  const from = els.historyFrom?.value;
  const to = els.historyTo?.value;
  if (from) rows = rows.filter((r) => r.id >= from);
  if (to) rows = rows.filter((r) => r.id <= to);

  const previousByDate = new Map();
  rows.forEach((r, i) => {
    // rows come newest-first from listenToLedgerHistoryForMonth; the
    // chronologically-previous entry is the next one in this array.
    previousByDate.set(r.id, rows[i + 1] || null);
  });

  const sort = els.historySort?.value || "newest";
  rows.sort((a, b) => {
    switch (sort) {
      case "oldest": return a.id.localeCompare(b.id);
      case "balance-high": return (b.total || 0) - (a.total || 0);
      case "balance-low": return (a.total || 0) - (b.total || 0);
      case "profit-high": return profitFor(b, previousByDate) - profitFor(a, previousByDate);
      case "profit-low": return profitFor(a, previousByDate) - profitFor(b, previousByDate);
      default: return b.id.localeCompare(a.id);
    }
  });

  historyFilteredRows = rows.map((r) => ({ ...r, __profit: profitFor(r, previousByDate) }));
  renderHistoryPage();
}

function profitFor(row, previousByDate) {
  const prev = previousByDate.get(row.id);
  return (row.total || 0) - (prev?.total || 0);
}

function renderHistoryPage() {
  closeContextMenu();
  const total = historyFilteredRows.length;
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  historyPage = Math.min(historyPage, pageCount);
  const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
  const pageRows = historyFilteredRows.slice(start, start + HISTORY_PAGE_SIZE);

  if (!pageRows.length) {
    els.historyList.innerHTML = `<div class="lg-empty-state"><span class="material-symbols-rounded">receipt_long</span><p>No ledger entries match these filters.</p></div>`;
  } else {
    const todayId = todayStr();
    els.historyList.innerHTML = pageRows.map((r) => renderHistoryRow(r, todayId)).join("");
  }
  wireHistoryRowMenus();
  renderHistoryPagination(pageCount);
}

function renderHistoryRow(r, todayId) {
  const profit = r.__profit || 0;
  const profitCls = profit >= 0 ? "lg-value-up" : "lg-value-down";
  const profitLabel = `${profit >= 0 ? "+" : ""}${formatRupee(profit)}`;
  const statusCls = r.synced ? "lg-history-row__status--synced" : "lg-history-row__status--pending";
  const statusLabel = r.synced ? "Synced" : "Pending";
  const dateLabel = new Date(r.id + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  return `
    <div class="lg-history-row ${r.id === todayId ? "lg-row-today" : ""}" data-doc-id="${escapeAttr(r.id)}">
      <div class="lg-history-row__main">
        <div class="lg-history-row__date">${dateLabel}${r.isHoliday ? `<span class="lg-history-row__holiday">Holiday</span>` : ""}</div>
        <div class="lg-history-row__cell" data-label="Cash">${formatRupee(r.cash || 0)}</div>
        <div class="lg-history-row__cell" data-label="HDFC">${formatRupee(r.hdfc || 0)}</div>
        <div class="lg-history-row__cell" data-label="IND">${formatRupee(r.ind || 0)}</div>
      </div>
      <div class="lg-history-row__cell" data-label="Wallet">${formatRupee(r.wallet || 0)}</div>
      <div class="lg-history-row__cell" data-label="Liquid">${formatRupee(r.walletAssets || 0)}</div>
      <div class="lg-history-row__cell lg-history-row__profit ${profitCls}" data-label="Profit">${profitLabel}</div>
      <div class="lg-history-row__status ${statusCls}">${statusLabel}</div>
      <button type="button" class="lg-row-menu-btn" data-menu-toggle aria-haspopup="true" aria-label="Actions for ${escapeAttr(r.id)}">
        <span class="material-symbols-rounded">more_vert</span>
      </button>
    </div>
  `;
}

function renderHistoryPagination(pageCount) {
  if (pageCount <= 1) { els.historyPagination.innerHTML = ""; return; }
  els.historyPagination.innerHTML = `
    <button type="button" data-page="prev" ${historyPage <= 1 ? "disabled" : ""} aria-label="Previous page"><span class="material-symbols-rounded">chevron_left</span></button>
    <span class="lg-history-pagination__label">Page ${historyPage} of ${pageCount}</span>
    <button type="button" data-page="next" ${historyPage >= pageCount ? "disabled" : ""} aria-label="Next page"><span class="material-symbols-rounded">chevron_right</span></button>
  `;
  els.historyPagination.querySelector('[data-page="prev"]')?.addEventListener("click", () => { historyPage--; renderHistoryPage(); });
  els.historyPagination.querySelector('[data-page="next"]')?.addEventListener("click", () => { historyPage++; renderHistoryPage(); });
}

/** 3-dot context menu — built once and re-positioned per open() call so it
 *  always appears beside the button that opened it, clamped to the viewport
 *  on both axes, on desktop and mobile alike (Section 4 bug fix). */
let contextMenuEl = null;
function ensureContextMenu() {
  if (contextMenuEl) return contextMenuEl;
  contextMenuEl = document.createElement("div");
  contextMenuEl.className = "lg-context-menu";
  contextMenuEl.setAttribute("role", "menu");
  document.body.appendChild(contextMenuEl);
  return contextMenuEl;
}

function wireHistoryRowMenus() {
  els.historyList.querySelectorAll("[data-menu-toggle]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = btn.closest(".lg-history-row");
      openHistoryRowMenu(btn, row.dataset.docId);
    });
  });
}

function openHistoryRowMenu(anchorBtn, docId) {
  const menu = ensureContextMenu();
  const row = historyFilteredRows.find((r) => r.id === docId);
  if (!row) return;

  menu.innerHTML = `
    <button type="button" role="menuitem" class="lg-context-menu__item" data-action="view"><span class="material-symbols-rounded">visibility</span>View / Edit</button>
    <button type="button" role="menuitem" class="lg-context-menu__item" data-action="holiday"><span class="material-symbols-rounded">beach_access</span>${row.isHoliday ? "Unmark Holiday" : "Mark Holiday"}</button>
    <div class="lg-context-menu__divider" role="separator"></div>
    <button type="button" role="menuitem" class="lg-context-menu__item lg-context-menu__item--danger" data-action="delete"><span class="material-symbols-rounded">delete</span>Delete Entry</button>
  `;

  positionContextMenu(menu, anchorBtn);
  requestAnimationFrame(() => menu.classList.add("is-open"));

  const onItemClick = (e) => {
    const item = e.target.closest("[data-action]");
    if (!item) return;
    closeContextMenu();
    if (item.dataset.action === "view") openHistoryEditModal(docId);
    if (item.dataset.action === "holiday") toggleHoliday(docId, !row.isHoliday);
    if (item.dataset.action === "delete") deleteHistoryEntry(docId);
  };
  menu.addEventListener("click", onItemClick);

  const onOutsideClick = (e) => { if (!menu.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) closeContextMenu(); };
  const onScroll = () => positionContextMenu(menu, anchorBtn);
  const onResize = () => closeContextMenu();
  const onKey = (e) => { if (e.key === "Escape") closeContextMenu(); };

  document.addEventListener("click", onOutsideClick, true);
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  window.addEventListener("resize", onResize);
  document.addEventListener("keydown", onKey);

  activeMenuCleanup?.();
  activeMenuCleanup = () => {
    menu.removeEventListener("click", onItemClick);
    document.removeEventListener("click", onOutsideClick, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("keydown", onKey);
  };
}

function closeContextMenu() {
  if (!contextMenuEl) return;
  contextMenuEl.classList.remove("is-open");
  activeMenuCleanup?.();
  activeMenuCleanup = null;
}

/** Places the menu directly beside the clicked button, flipping to
 *  whichever side keeps it fully on-screen — never overflowing the
 *  viewport, on any screen size. Runs after layout via getBoundingClientRect
 *  on both the anchor and (once rendered) the menu itself. */
function positionContextMenu(menu, anchorBtn) {
  const anchorRect = anchorBtn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = anchorRect.right - menuRect.width;
  let originX = "right";
  if (left < margin) { left = anchorRect.left; originX = "left"; }
  if (left + menuRect.width > vw - margin) { left = vw - margin - menuRect.width; }
  left = Math.max(margin, left);

  let top = anchorRect.bottom + 6;
  let originY = "top";
  if (top + menuRect.height > vh - margin) {
    top = anchorRect.top - menuRect.height - 6;
    originY = "bottom";
    if (top < margin) top = margin; // menu taller than viewport space either side — clamp, don't overflow
  }

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.setProperty("--lg-menu-origin", `${originY} ${originX}`);
}

async function toggleHoliday(docId, makeHoliday) {
  try {
    await setLedgerHoliday(docId, makeHoliday);
    showToast(makeHoliday ? "Marked as Holiday" : "Holiday flag removed", "success");
  } catch (err) {
    console.error(err);
    showToast("Couldn't update holiday flag", "error");
  }
}

async function deleteHistoryEntry(docId) {
  const proceed = await confirmDialog(`Permanently delete the ledger entry for ${docId}? This can't be undone.`, { title: "Delete entry?", tone: "danger", confirmLabel: "Delete" });
  if (!proceed) return;
  try {
    await deleteLedgerEntry(docId);
    if (docId === todayStr()) { todayLedger = null; refreshSavedBar(); }
    showToast("Entry deleted", "success");
  } catch (err) {
    console.error(err);
    showToast("Delete failed", "error");
  }
}

// ---------------------------------------------------------------------------
// History Edit modal
// ---------------------------------------------------------------------------

function wireHistoryEditModal() {
  els.historyEditCloseBtn?.addEventListener("click", () => { closeOverlay(els.historyEditOverlay); editingDocId = null; });
  els.historyEditCancelBtn?.addEventListener("click", () => { closeOverlay(els.historyEditOverlay); editingDocId = null; });
  els.historyEditOverlay?.addEventListener("click", (e) => { if (e.target === els.historyEditOverlay) { closeOverlay(els.historyEditOverlay); editingDocId = null; } });
  els.historyEditSaveBtn?.addEventListener("click", saveHistoryEdit);

  [els.historyEditCash, els.historyEditHdfc, els.historyEditInd, els.historyEditWalletAssets].forEach((input) => {
    input?.addEventListener("input", updateHistoryEditLiveTotal);
  });
  els.historyEditWallet?.addEventListener("input", updateHistoryEditLiveTotal);
  els.historyEditNotes?.addEventListener("input", () => els.historyEditNotes.classList.remove("field--error"));
}

function openHistoryEditModal(docId) {
  const row = historyFilteredRows.find((r) => r.id === docId) || fullHistoryRows.find((r) => r.id === docId);
  if (!row) return;
  editingDocId = docId;

  els.historyEditDateLabel.textContent = new Date(docId + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  els.historyEditCash.value = row.cash || 0;
  els.historyEditHdfc.value = row.hdfc || 0;
  els.historyEditInd.value = row.ind || 0;
  els.historyEditWallet.value = row.wallet || 0;
  els.historyEditWalletAssets.value = row.walletAssets || 0;
  els.historyEditStatus.value = row.synced ? "synced" : "pending";
  els.historyEditNotes.value = row.notes || "";
  els.historyEditSavedMeta.textContent = row.updatedAt?.toDate ? `Last saved ${formatUpdatedLabel(row.updatedAt.toDate(), true)}` : "";

  editEntryType = row.entryType === "others" ? "others" : "regular";
  [...els.historyEditEntryTypeChips.children].forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.entryType === editEntryType)));
  els.historyEditNotesRequired.hidden = editEntryType !== "others";

  updateHistoryEditLiveTotal();
  openOverlay(els.historyEditOverlay);
}

function updateHistoryEditLiveTotal() {
  const total = Number(els.historyEditCash.value || 0) + Number(els.historyEditHdfc.value || 0) + Number(els.historyEditInd.value || 0) + Number(els.historyEditWallet.value || 0) + Number(els.historyEditWalletAssets.value || 0);
  els.historyEditLiveTotal.textContent = formatRupee(total);
}

async function saveHistoryEdit() {
  if (!editingDocId) return;
  const ok = await validateOthersNotes(els.historyEditNotes.value, { forEdit: true });
  if (!ok) return;

  const original = fullHistoryRows.find((r) => r.id === editingDocId);
  const draft = {
    date: editingDocId,
    cash: Number(els.historyEditCash.value || 0),
    hdfc: Number(els.historyEditHdfc.value || 0),
    ind: Number(els.historyEditInd.value || 0),
    wallet: Number(els.historyEditWallet.value || 0),
    walletAssets: Number(els.historyEditWalletAssets.value || 0),
    isHoliday: original?.isHoliday ?? isSundayLocal(editingDocId), // must always be carried forward explicitly — see saveLedgerEntry spec
    synced: els.historyEditStatus.value === "synced",
    notes: els.historyEditNotes.value.trim(),
    entryType: editEntryType
  };

  els.historyEditSaveBtn.disabled = true;
  try {
    await saveLedgerEntry(draft);
    logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${editingDocId} · History Edit · ${formatRupee(draft.cash + draft.hdfc + draft.ind + draft.wallet + draft.walletAssets)}`, currentUid);
    showToast("Ledger entry updated", "success");
    if (editingDocId === todayStr()) {
      todayLedger = { ...draft, id: editingDocId, updatedAt: { toDate: () => new Date() } };
      loadTodayIntoWorkspace(todayLedger);
      refreshSavedBar();
    }
    closeOverlay(els.historyEditOverlay);
    editingDocId = null;
  } catch (err) {
    console.error(err);
    showToast("Update failed", "error");
  } finally {
    els.historyEditSaveBtn.disabled = false;
  }
}

/** Keeps the main workspace inputs in sync if the entry being edited via
 *  History happens to be today's — otherwise a save there would silently
 *  diverge from what's on-screen until the next reload. */
function loadTodayIntoWorkspace(entry) {
  if (els.hdfcInput) els.hdfcInput.value = entry.hdfc ?? 0;
  if (els.indInput) els.indInput.value = entry.ind ?? 0;
  if (els.walletInput) els.walletInput.value = entry.wallet ?? 0;
  if (els.notesInput) els.notesInput.value = entry.notes || "";
  isDirty = false;
  refreshLedgerSnapshot();
}

// ---------------------------------------------------------------------------
// Section 11/12 — overlay helpers, keyboard shortcuts
// ---------------------------------------------------------------------------

function openOverlay(overlay) {
  overlay.classList.add("popupOpen");
  document.body.style.overflow = "hidden";
}
function closeOverlay(overlay) {
  overlay.classList.remove("popupOpen");
  document.body.style.overflow = "";
}

function wireGlobalKeyboardShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      [els.walletAssetsOverlay, els.historyEditOverlay, els.summaryDetailOverlay].forEach((ov) => {
        if (ov?.classList.contains("popupOpen")) closeOverlay(ov);
      });
      closeContextMenu();
    }
    // Cmd/Ctrl+S saves the ledger from anywhere on the page.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      doSaveLedger();
    }
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Local calendar date, not toISOString().slice(0,10) — the latter converts
 *  to UTC first, which rolls the date back a day for IST (UTC+5:30) users
 *  between midnight and 5:30am local time. This drives which ledger entry
 *  counts as "today" for load/save/history-matching. */
function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatRupee(n) {
  return "₹" + Math.round(n || 0).toLocaleString("en-IN");
}

function relativeDayLabel(date) {
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays > 1 && diffDays < 7) return date.toLocaleDateString("en-IN", { weekday: "long" });
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatUpdatedLabel(date, withDate = false) {
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
  if (!withDate) return `${relativeDayLabel(date)} ${time}`;
  return `${date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}

function setNumberWithPulse(el, value) {
  if (!el) return;
  el.textContent = formatRupee(value);
  el.classList.remove("lg-pulse");
  void el.offsetWidth;
  el.classList.add("lg-pulse");
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function escapeAttr(str) {
  return String(str ?? "").replace(/"/g, "&quot;");
}