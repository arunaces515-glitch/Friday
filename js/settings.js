import { onAuthChange } from "./auth/auth.js";
import { db, auth, IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { collection, getDocs, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { updatePassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { showToast } from "./components/toast.js";
import { promptDialog } from "./components/dialog.js";
import { initNav } from "./components/nav.js";
import { getAppConfig, saveAppConfig, recordSync, recordImport, recordExport } from "./firebase/firestore-settings.js";
import { rebuildLedgerTotals, resetDatabase } from "./firebase/firestore-admin.js";
// Phase 4: Settings only exposes the Excel workbook export/import path now
// (exportToCSV/exportToJSON/restoreFromJSON still exist in excel.js for
// anyone restoring an older JSON backup, but nothing else is wired to a
// visible button anymore — see the removed Export row buttons in
// settings.html).
import { parseWorkbookFile, validateRows, importToFirestore, exportToExcel, restoreFromJSON } from "./excel.js";
// Note: Logout, Export, and Import are the only settings.js actions that
// call logActivity() (see wireLogout(), exportWorkbook(), runImport()
// below) — theme, restore, rebuild, reset, and sync are not among the 10
// types Activity History records (see firestore-activity.js's
// ALLOWED_ACTIVITY_TYPES). initActivitySection() below still needs
// currentUid purely to tell "You" apart from other users in the list.
import { playSuccessSound } from "./components/sound.js";
import "./components/select-enhance.js";
import { initActivitySection } from "./settings-activity.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";


let currentUid = "unknown";

initNav("settings");

const els = {
  acctName: document.getElementById("acctName"),
  acctRole: document.getElementById("acctRole"),
  changePasswordBtn: document.getElementById("changePasswordBtn"),

  soundToggle: document.getElementById("soundToggle"),
  vibrationToggle: document.getElementById("vibrationToggle"),

  importRow: document.getElementById("importRow"),
  restoreRow: document.getElementById("restoreRow"),
  rebuildRow: document.getElementById("rebuildRow"),
  openWizardBtn: document.getElementById("openWizardBtn"),
  exportExcelBtn: document.getElementById("exportExcelBtn"),
  restoreFileInput: document.getElementById("restoreFileInput"),
  rebuildBtn: document.getElementById("rebuildBtn"),
  resetRow: document.getElementById("resetRow"),
  resetBtn: document.getElementById("resetBtn"),
  logoutBtn: document.getElementById("logoutBtn"),

  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  lastSyncText: document.getElementById("lastSyncText"),
  exportBackupHint: document.getElementById("exportBackupHint"),
  manualSyncBtn: document.getElementById("manualSyncBtn"),

  wizardOverlay: document.getElementById("wizardOverlay"),
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("fileInput"),
  previewBody: document.getElementById("previewBody"),
  validationSummary: document.getElementById("validationSummary"),
  issuesList: document.getElementById("issuesList"),
  wizardCancelBtn1: document.getElementById("wizardCancelBtn1"),
  wizardCancelBtn2: document.getElementById("wizardCancelBtn2"),
  wizardXBtn: document.getElementById("wizardXBtn"),
  wizardBackBtn: document.getElementById("wizardBackBtn"),
  wizardImportBtn: document.getElementById("wizardImportBtn"),
  importProgressFill: document.getElementById("importProgressFill"),
  importProgressLabel: document.getElementById("importProgressLabel"),
  importSummaryBody: document.getElementById("importSummaryBody"),
  importSkippedList: document.getElementById("importSkippedList"),
  wizardCloseBtn: document.getElementById("wizardCloseBtn"),

  resetOverlay: document.getElementById("resetOverlay"),
  resetConfirmInput: document.getElementById("resetConfirmInput"),
  cancelResetBtn: document.getElementById("cancelResetBtn"),
  confirmResetBtn: document.getElementById("confirmResetBtn"),

  activitySection: document.getElementById("activitySection")
};

let currentRole = null;
let parsedData = { validExpenses: [], validLedger: [], validWallets: [], validActivities: [], validPlans: [], issues: [], preImportFailed: { expenses: 0, ledger: 0, wallet: 0, activities: 0, plans: 0 } };

init();

function init() {
  els.acctName.textContent = sessionStorage.getItem("financeos_name") || "—";
  currentRole = sessionStorage.getItem("financeos_role") || "admin";
  applyRoleUI();

  wireAccount();
  wireAppearance();
  wireDataManagement();
  wireWizard();
  wireReset();
  wireLogout();
  wireFirebaseStatus();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast("Firebase not configured — Settings running in demo mode", "warning", 4000);
    return;
  }

  onAuthChange(async (user) => {
    if (!user) { window.location.href = "../index.html"; return; }
    currentUid = user.uid;

    // sessionStorage doesn't survive a fresh browser session the way
    // Firebase's local-persistence auth state does (e.g. fully closing and
    // reopening the browser keeps Firebase signed in — see
    // setPersistence(browserLocalPersistence) in auth.js — but clears
    // sessionStorage). Without this, that case silently fell back to the
    // "admin" default above and showed a Wife account every Admin-only
    // control, which would then just fail server-side with a permission
    // error. Re-derive the real profile from Firestore instead, once,
    // and refresh both sessionStorage and the UI to match.
    if (!sessionStorage.getItem("financeos_role")) {
      try {
        const profileSnap = await getDoc(doc(db, "users", user.uid));
        if (profileSnap.exists()) {
          const profile = profileSnap.data();
          currentRole = profile.role || currentRole;
          sessionStorage.setItem("financeos_role", currentRole);
          sessionStorage.setItem("financeos_name", profile.name || "");
          els.acctName.textContent = profile.name || "—";
          applyRoleUI();
        }
      } catch (err) {
        console.error("Could not resolve account profile after session refresh:", err);
      }
    }

    if (currentRole === "admin") {
      initActivitySection({ isAdmin: true, getCurrentUid: () => currentUid });
    }
  });
}

/** Shows/hides the Admin-only rows (Reset, Import, Restore, Rebuild,
 * Activity History) based on currentRole. Callable more than once, since
 * currentRole can be corrected after the fact — see the sessionStorage
 * fallback in init() above. */
function applyRoleUI() {
  els.acctRole.textContent = currentRole === "admin" ? "Full Access" : "Expense Entry Only";
  const hideForWife = currentRole !== "admin";
  els.resetRow.style.display = hideForWife ? "none" : "";
  // Import/Restore/Rebuild all write to Firestore paths that are
  // Admin-only server-side (ledger writes, or the createdBy:"import"
  // marker — see firestore.rules) — hiding them here just avoids
  // showing Wife a button that can only ever fail with a permission error.
  els.importRow.style.display = hideForWife ? "none" : "";
  els.restoreRow.style.display = hideForWife ? "none" : "";
  els.rebuildRow.style.display = hideForWife ? "none" : "";
  // Activity log reads are Admin-only server-side too (see firestore.rules
  // — Wife's own actions still get logged, just not readable back here).
  if (els.activitySection) els.activitySection.style.display = hideForWife ? "none" : "";
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

function wireAccount() {
  els.changePasswordBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't update — Firebase not configured", "error"); return; }
    const newPassword = await promptDialog("Choose a new password for your account.", {
      title: "Change Password",
      type: "password",
      placeholder: "New password",
      confirmLabel: "Update Password",
      minLength: 6
    });
    if (!newPassword) return;
    try {
      await updatePassword(auth.currentUser, newPassword);
      showToast("Password updated", "success");
    } catch (err) {
      console.error(err);
      showToast("Re-login required to change password", "error");
    }
  });
}

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

function wireAppearance() {
  document.querySelectorAll("[data-theme-choice]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const theme = btn.dataset.themeChoice;
      document.documentElement.setAttribute("data-theme", theme === "neumorphism" ? "" : theme);
      document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      localStorage.setItem("financeos_theme", theme);
      if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ theme }).catch(() => {});
    });
  });

  els.soundToggle.addEventListener("click", async () => {
    const on = els.soundToggle.getAttribute("aria-checked") === "true";
    els.soundToggle.setAttribute("aria-checked", String(!on));
    localStorage.setItem("soundEnabled", String(!on));
    if (!on) {
      playSuccessSound();
      if (navigator.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
        navigator.vibrate([70, 50, 100]);
      }
    }
    if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ soundEnabled: !on }).catch(() => {});
  });

  els.vibrationToggle.addEventListener("click", async () => {
    const on = els.vibrationToggle.getAttribute("aria-checked") === "true";
    els.vibrationToggle.setAttribute("aria-checked", String(!on));
    localStorage.setItem("vibrationEnabled", String(!on));

    if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ vibrationEnabled: !on }).catch(() => {});
  });

  const savedTheme = localStorage.getItem("financeos_theme");
  if (savedTheme && savedTheme !== "neumorphism") {
    document.documentElement.setAttribute("data-theme", savedTheme);
    document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", b.dataset.themeChoice === savedTheme ? "true" : "false"));
  }
  const savedSound = localStorage.getItem("soundEnabled");
  if (savedSound === "false") els.soundToggle.setAttribute("aria-checked", "false");
  const savedVibration = localStorage.getItem("vibrationEnabled");
  if (savedVibration === "false") els.vibrationToggle.setAttribute("aria-checked", "false");
}

// ---------------------------------------------------------------------------
// Data Management: export / restore / rebuild
// ---------------------------------------------------------------------------

/** Backup reminder: a friendly nudge that gets more visible the longer it's
 * been since the last successful Export Workbook — never blocks anything,
 * just makes a stale backup visible instead of silent. */
function renderBackupHint(lastExportDate) {
  if (!els.exportBackupHint) return;
  if (!lastExportDate) {
    els.exportBackupHint.textContent = "No backup exported yet";
    els.exportBackupHint.style.color = "var(--accent-warning)";
    return;
  }
  const daysAgo = Math.floor((Date.now() - lastExportDate.getTime()) / 86400000);
  if (daysAgo < 1) {
    els.exportBackupHint.textContent = "Last backup: just now";
    els.exportBackupHint.style.color = "var(--accent-success)";
  } else if (daysAgo <= 7) {
    els.exportBackupHint.textContent = `Last backup: ${daysAgo} day${daysAgo === 1 ? "" : "s"} ago`;
    els.exportBackupHint.style.color = "var(--text-muted)";
  } else if (daysAgo <= 30) {
    els.exportBackupHint.textContent = `Last backup: ${daysAgo} days ago`;
    els.exportBackupHint.style.color = "var(--accent-warning)";
  } else {
    els.exportBackupHint.textContent = `Last backup: ${daysAgo} days ago — consider exporting a fresh copy`;
    els.exportBackupHint.style.color = "var(--accent-danger)";
  }
}

function wireDataManagement() {
  els.openWizardBtn.addEventListener("click", () => openWizard());

  els.exportExcelBtn.addEventListener("click", exportWorkbook);

  if (!IS_CONFIG_PLACEHOLDER && els.exportBackupHint) {
    getAppConfig().then(cfg => {
      renderBackupHint(cfg.lastExportAt ? cfg.lastExportAt.toDate() : null);
    }).catch(() => {});
  }

  els.restoreFileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      showToast("Restoring...", "info");
      const summary = await restoreFromJSON(file);
      const expTotal = summary.expenses.added + summary.expenses.updated;
      const ledTotal = summary.ledger.added + summary.ledger.updated;
      const walTotal = summary.wallet.updated;
      const actTotal = summary.activities.added + summary.activities.updated;
      const planTotal = summary.plans ? summary.plans.added + summary.plans.updated : 0;
      showToast(`Restored ${expTotal} expenses, ${ledTotal} ledger entries, ${walTotal} wallets, ${actTotal} activities, ${planTotal} plans`, "success");
    } catch (err) {
      console.error(err);
      showToast("Restore failed — check the file", "error");
    } finally {
      e.target.value = "";
    }
  });

  els.rebuildBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't rebuild — Firebase not configured", "error"); return; }
    els.rebuildBtn.disabled = true;
    try {
      const count = await rebuildLedgerTotals();
      showToast(`Rebuilt ${count} ledger entries`, "success");
    } catch (err) {
      console.error(err);
      showToast("Rebuild failed", "error");
    } finally {
      els.rebuildBtn.disabled = false;
    }
  });
}

/** The ONE export path Settings offers now (Phase 4 removed the CSV and
 *  JSON export buttons — Excel is the only supported format). Builds the
 *  same 3-sheet workbook (Expense, Ledger, Activities) that Import expects,
 *  so Download → edit in Excel → re-import round-trips cleanly. */
async function exportWorkbook() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't export — Firebase not configured", "error"); return; }
  els.exportExcelBtn.disabled = true;
  try {
    const [expenses, ledger, activities, plans] = await Promise.all([
      fetchAllExpenses(), fetchAllLedger(), fetchAllActivities(), fetchAllPlans()
    ]);
    exportToExcel(expenses, ledger, activities, plans);
    logActivity(ACTIVITY_TYPES.EXPORT_COMPLETED, `${expenses.length} expenses, ${ledger.length} ledger rows, ${plans.length} plans`, currentUid);
    if (!IS_CONFIG_PLACEHOLDER) recordExport().then(() => renderBackupHint(new Date())).catch(() => {});
    showToast("Export ready", "success");
  } catch (err) {
    console.error(err);
    showToast("Export failed", "error");
  } finally {
    els.exportExcelBtn.disabled = false;
  }
}

async function fetchAllExpenses() {
  const snap = await getDocs(collection(db, "expenses"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllLedger() {
  const snap = await getDocs(collection(db, "ledger"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllActivities() {
  // Full history for backup purposes — not the 30-day/200-cap window used
  // by the Activity Log UI (getRecentActivity), a backup must be complete.
  const snap = await getDocs(collection(db, "activity"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllPlans() {
  const snap = await getDocs(collection(db, "plans"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ---------------------------------------------------------------------------
// Setup Wizard (Import)
// ---------------------------------------------------------------------------

function wireWizard() {
  els.dropzone.addEventListener("click", () => els.fileInput.click());
  els.dropzone.addEventListener("dragover", (e) => { e.preventDefault(); els.dropzone.classList.add("is-dragover"); });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("is-dragover"));
  els.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("is-dragover");
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  els.fileInput.addEventListener("change", (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  els.wizardBackBtn.addEventListener("click", () => setWizardStep(1));
  els.wizardImportBtn.addEventListener("click", runImport);
  els.wizardCloseBtn.addEventListener("click", () => els.wizardOverlay.classList.remove("popupOpen"));
  els.wizardCancelBtn1.addEventListener("click", cancelWizard);
  els.wizardCancelBtn2.addEventListener("click", cancelWizard);
  els.wizardXBtn.addEventListener("click", cancelWizard);
}

/** Closes the Import popup and clears whatever was picked/parsed, so
 *  reopening it starts clean rather than showing stale preview data.
 *  Not offered on Step 3 (write in progress) — closing there wouldn't
 *  actually stop the Firestore batch, it would just hide it. */
function cancelWizard() {
  els.wizardOverlay.classList.remove("popupOpen");
  els.fileInput.value = "";
  parsedData = { validExpenses: [], validLedger: [], validWallets: [], validActivities: [], validPlans: [], issues: [], preImportFailed: { expenses: 0, ledger: 0, wallet: 0, activities: 0, plans: 0 } };
  setWizardStep(1);
}

function openWizard() {
  setWizardStep(1);
  els.wizardOverlay.classList.add("popupOpen");
}

async function handleFile(file) {
  try {
    showToast("Validating file...", "info");
    const { dataRows, ledgerRows, walletRows, activityRows, planRows } = await parseWorkbookFile(file);
    parsedData = validateRows(dataRows, ledgerRows, walletRows, activityRows, planRows);
    renderPreview();
    setWizardStep(2);
  } catch (err) {
    console.error(err);
    showToast(err.message || "Could not parse file", "error");
  }
}

function renderPreview() {
  const { validExpenses, validLedger, validWallets, validActivities, validPlans, issues } = parsedData;
  const parts = [`${validExpenses.length} expenses`, `${validLedger.length} ledger entries`];
  if (validWallets.length) parts.push(`${validWallets.length} wallet updates`);
  if (validActivities.length) parts.push(`${validActivities.length} activity entries`);
  if (validPlans.length) parts.push(`${validPlans.length} plans`);
  els.validationSummary.textContent = `${parts.join(", ")} ready to import.`;
  els.previewBody.innerHTML = validExpenses.slice(0, 30).map(e => `
    <tr><td>${e.date}</td><td>${escapeHtml(e.category)}</td><td class="numeric">₹${e.amount}</td></tr>
  `).join("") + (validExpenses.length > 30 ? `<tr><td colspan="3" style="color:var(--text-muted)">…and ${validExpenses.length - 30} more</td></tr>` : "");

  els.issuesList.innerHTML = issues.length
    ? `⚠ ${issues.length} row(s) skipped:<br>` + issues.slice(0, 8).map(escapeHtml).join("<br>") + (issues.length > 8 ? `<br>…and ${issues.length - 8} more` : "")
    : "";
}

async function runImport() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't import — Firebase not configured", "error"); return; }
  setWizardStep(3);
  let summary;
  try {
    summary = await importToFirestore(
      parsedData.validExpenses, parsedData.validLedger, parsedData.validWallets, parsedData.validActivities, parsedData.validPlans,
      (frac) => {
        els.importProgressFill.style.width = `${Math.round(frac * 100)}%`;
        els.importProgressLabel.textContent = `${Math.round(frac * 100)}%`;
      }
    );
  } catch (err) {
    console.error(err);
    showToast("Import failed", "error");
    setWizardStep(2);
    return;
  }

  // Rows rejected during validation (bad date/amount/unmatched wallet, etc.)
  // never reached importToFirestore, so fold them into the same Failed
  // bucket the user sees per sheet — one honest number, not two.
  const failed = parsedData.preImportFailed || { expenses: 0, ledger: 0, wallet: 0, activities: 0, plans: 0 };
  summary.expenses.failed += failed.expenses || 0;
  summary.ledger.failed += failed.ledger || 0;
  summary.wallet.failed += failed.wallet || 0;
  summary.activities.failed += failed.activities || 0;
  summary.plans.failed += failed.plans || 0;

  logActivity(
    ACTIVITY_TYPES.IMPORT_COMPLETED,
    `${summary.expenses.added + summary.expenses.updated} expenses, ${summary.ledger.added + summary.ledger.updated} ledger rows`,
    currentUid
  );

  // recordImport() is just bookkeeping for the "last import" status display
  // on this page — its failure shouldn't roll back the wizard or tell the
  // person their import failed when the real writes above already succeeded.
  try {
    await recordImport(summary);
  } catch (err) {
    console.error("recordImport failed (import itself still succeeded):", err);
  }

  renderImportSummary(summary);
  setWizardStep(4);

  const totalFailed = summary.expenses.failed + summary.ledger.failed + summary.wallet.failed + summary.activities.failed + summary.plans.failed;
  showToast(totalFailed > 0 ? `Import finished with ${totalFailed} failed row(s)` : "Import complete", totalFailed > 0 ? "warning" : "success");
}

function renderImportSummary(summary) {
  // The Wallet sheet is legacy/import-only now (see excel.js) — Settings'
  // own export never produces one, so don't show a permanent all-zero row
  // for a sheet type the current workflow no longer creates.
  const rows = [
    ["Expense", summary.expenses],
    ["Ledger", summary.ledger],
    ["Activities", summary.activities]
  ];
  const walletTouched = summary.wallet.added + summary.wallet.updated + summary.wallet.skipped + summary.wallet.failed > 0;
  if (walletTouched) rows.splice(2, 0, ["Wallet (legacy sheet)", summary.wallet]);
  const plansTouched = summary.plans && (summary.plans.added + summary.plans.updated + summary.plans.skipped + summary.plans.failed > 0);
  if (plansTouched) rows.push(["Plans", summary.plans]);

  els.importSummaryBody.innerHTML = rows.map(([label, b]) => `
    <tr><td>${label}</td><td class="numeric">${b.added}</td><td class="numeric">${b.updated}</td><td class="numeric">${b.skipped}</td><td class="numeric">${b.failed}</td></tr>
  `).join("");

  const dupDetails = summary.expenses.skippedDetails || [];
  els.importSkippedList.innerHTML = dupDetails.length
    ? `${dupDetails.length} duplicate expense row(s) skipped (already in database):<br>` + dupDetails.slice(0, 8).map(escapeHtml).join("<br>") + (dupDetails.length > 8 ? `<br>…and ${dupDetails.length - 8} more` : "")
    : "";
}

function setWizardStep(step) {
  [1, 2, 3, 4].forEach(n => {
    document.getElementById(`wizardStep${n}`).style.display = n === step ? "block" : "none";
    document.querySelector(`.wizard-step-dot[data-step="${n}"]`).classList.toggle("is-active", n === step);
    document.querySelector(`.wizard-step-dot[data-step="${n}"]`).classList.toggle("is-done", n < step);
  });
  els.wizardXBtn.style.visibility = step === 3 ? "hidden" : "visible";
}

// ---------------------------------------------------------------------------
// Reset (admin only, typed confirmation)
// ---------------------------------------------------------------------------

function wireReset() {
  els.resetBtn.addEventListener("click", () => {
    els.resetConfirmInput.value = "";
    els.confirmResetBtn.disabled = true;
    els.resetOverlay.classList.add("popupOpen");
  });
  els.cancelResetBtn.addEventListener("click", () => els.resetOverlay.classList.remove("popupOpen"));
  els.resetConfirmInput.addEventListener("input", () => {
    els.confirmResetBtn.disabled = els.resetConfirmInput.value !== "RESET";
  });
  els.confirmResetBtn.addEventListener("click", async () => {
    els.confirmResetBtn.disabled = true;
    try {
      const count = await resetDatabase();
      showToast(`Deleted ${count} documents`, "success");
      els.resetOverlay.classList.remove("popupOpen");
    } catch (err) {
      console.error(err);
      showToast("Reset failed", "error");
    }
  });
}

// ---------------------------------------------------------------------------
// Firebase status
// ---------------------------------------------------------------------------

function wireFirebaseStatus() {
  function updateStatus() {
    const online = navigator.onLine && !IS_CONFIG_PLACEHOLDER;
    els.statusDot.className = `status-dot status-dot--${online ? "online" : "offline"}`;
    els.statusText.textContent = IS_CONFIG_PLACEHOLDER ? "Not configured" : (navigator.onLine ? "Connected" : "Offline");
  }
  window.addEventListener("online", updateStatus);
  window.addEventListener("offline", updateStatus);
  updateStatus();

  els.manualSyncBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't sync — Firebase not configured", "error"); return; }
    await recordSync();
    els.lastSyncText.textContent = "Just now";
    showToast("Synced", "success");
  });

  if (!IS_CONFIG_PLACEHOLDER) {
    getAppConfig().then(cfg => {
      if (cfg.lastSyncAt) {
        els.lastSyncText.textContent = cfg.lastSyncAt.toDate().toLocaleString("en-IN");
      }
    });
  }
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function wireLogout() {
  els.logoutBtn?.addEventListener("click", async () => {
    try {
      const uid = auth.currentUser?.uid;
      const name = sessionStorage.getItem("financeos_name") || "User";
      if (uid) logActivity(ACTIVITY_TYPES.LOGOUT, `${name} signed out`, uid);
      await signOut(auth);

      sessionStorage.clear();
      localStorage.removeItem("financeos_name");
      localStorage.removeItem("financeos_role");

      window.location.href = "../index.html";
    } catch (err) {
      console.error(err);
      showToast("Logout failed", "error");
    }
  });
}