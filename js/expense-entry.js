import { onAuthChange, logout } from "./auth/auth.js";
import "./components/select-enhance.js";

import {
  createExpense,
  updateExpense,
  deleteExpense,
  listenToDayExpenses,
  listenToMonthExpenses,
  listenToRecentExpenses,
  getExpensesInRange
} from "./firebase/firestore.js";

import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { confirmDialog, customDialog } from "./components/dialog.js";
import { initNav } from "./components/nav.js";
import { DEFAULT_CATEGORIES, iconForCategory, buildCategoryOrder, getFavorites, toggleFavorite } from "./categories.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";
import { initDatePicker } from "./components/datepicker.js";

const RECENT_PAGE_SIZE = 25;

const params = new URLSearchParams(location.search);
const isWifeMode = params.get("mode") === "wife" || sessionStorage.getItem("financeos_role") === "wife";

const els = {
  greeting: document.getElementById("userGreeting"),
  logoutBtn: document.getElementById("logoutBtn"),
  amount: document.getElementById("amountInput"),
  chips: document.getElementById("categoryChips"),
  date: document.getElementById("dateInput"),
  notes: document.getElementById("notesInput"),
  statToday: document.getElementById("statToday"),
  statMonth: document.getElementById("statMonth"),
  lastExpenseCard: document.getElementById("lastExpenseCard"),
  timeline: document.getElementById("timelineContainer"),
  saveBtn: document.getElementById("saveBtn"),
  saveBtnLabel: document.getElementById("saveBtnLabel"),
  clearBtn: document.getElementById("clearBtn"),
  summaryToggle: document.getElementById("summaryToggle"),
  summaryCollapsible: document.getElementById("summaryCollapsible"),
  summaryFrom: document.getElementById("summaryFrom"),
  summaryTo: document.getElementById("summaryTo"),
  summarySearch: document.getElementById("summarySearch"),
  summaryRangeLabel: document.getElementById("summaryRangeLabel"),
  summaryTotal: document.getElementById("summaryTotal"),
  summaryList: document.getElementById("summaryList"),
  topCategoriesList: document.getElementById("topCategoriesList")
};
initNav("expense-entry");

let selectedCategory = null;
let currentUid = null;
let recentPageSize = RECENT_PAGE_SIZE;
let lastRecentRows = [];
let summaryRows = [];
let summarySearchDebounce = null;

// ---- Per-user separation ----
// Wife always sees only her own expenses (no dropdown). Admin defaults to
// "My Expenses" and can switch via the dropdown. Only two accounts exist, so
// "Wife Expenses" for Admin is simply "everything not created by me".
let ownerFilter = "mine"; // "mine" | "wife" | "all" — meaningful for Admin only
function filterByOwner(rows) {
  // Excel-imported rows are tagged createdBy:"import" (Admin-only feature,
  // see excel.js) rather than a uid — treat those as Admin's own so they
  // never leak into the "Wife Expenses" view.
  if (isWifeMode) return rows.filter(r => r.createdBy === currentUid);
  if (ownerFilter === "wife") return rows.filter(r => r.createdBy !== currentUid && r.createdBy !== "import");
  if (ownerFilter === "all") return rows;
  return rows.filter(r => r.createdBy === currentUid || r.createdBy === "import"); // "mine" (default)
}

// ---- Init defaults ----
els.date.value = todayStr();
els.date.max = todayStr(); // expenses may never be logged in the future — only Future Planning allows that
els.greeting.textContent = sessionStorage.getItem("financeos_name")
  ? `Hi, ${sessionStorage.getItem("financeos_name")}`
  : "";

// Expense Summary defaults to "this month"
{
  const today = todayStr();
  els.summaryFrom.value = `${today.slice(0, 7)}-01`;
  els.summaryTo.value = today;
  els.summaryFrom.max = today;
  els.summaryTo.max = today;
}

initDatePicker(els.date);
initDatePicker(els.summaryFrom);
initDatePicker(els.summaryTo);

if (isWifeMode) {
  // Wife login: Expense Entry + Today's/Monthly Expense + Recent only. No other pages/nav.
  document.title = "Add Expense";
}

if (IS_CONFIG_PLACEHOLDER) {
  showToast("Firebase not configured — data won't save yet", "warning", 4000);
}

// ---- Auth gate ----
onAuthChange((user) => {
  if (!user && !IS_CONFIG_PLACEHOLDER) {
    window.location.href = "../index.html";
    return;
  }
  currentUid = user?.uid || "placeholder-uid";
  initRealtimeListeners();
  refreshSummary();
});

// Fallback so the page is usable while Firebase config is a placeholder.
if (IS_CONFIG_PLACEHOLDER) {
  currentUid = "placeholder-uid";
  initRealtimeListeners();
  renderChips(buildCategoryOrder([]));
}

els.logoutBtn.addEventListener("click", async () => {
  await logout().catch(() => {});
  sessionStorage.clear();
  window.location.href = "../index.html";
});

// ---- Amount input: numeric only ----
els.amount.addEventListener("input", () => {
  els.amount.value = els.amount.value.replace(/[^0-9.]/g, "");
});

// ---- Quick amount chips: tap to set the amount instantly ----
// Removed as per user request - quick amount chips (100, 200, 500, 1000) removed from UI
/*
if (els.quickAmountChips) {
  els.quickAmountChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".qa-chip");
    if (!chip) return;
    els.amount.value = chip.dataset.amt;
    els.amount.focus();
  });
}
*/

// ---- Category grid (favorites pinned first, all categories shown in a scrollable panel) ----
function renderChips(categories) {
  const favorites = new Set(getFavorites());
  els.chips.innerHTML = "";
  categories.forEach(({ key, icon }) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "cat-tile";
    tile.setAttribute("aria-pressed", String(key === selectedCategory));
    tile.innerHTML = `
      <span class="cat-tile__star${favorites.has(key) ? " is-fav" : ""}" data-star role="button"
            aria-label="${favorites.has(key) ? "Remove favorite" : "Add favorite"}">
        <span class="material-symbols-rounded" style="font-size:1rem">${favorites.has(key) ? "star" : "star_border"}</span>
      </span>
      <span class="material-symbols-rounded cat-tile__icon">${icon}</span>
      <span class="cat-tile__label">${escapeHtml(key)}</span>
    `;
    tile.addEventListener("click", (e) => {
      if (e.target.closest("[data-star]")) return;
      selectedCategory = key;
      [...els.chips.children].forEach(c => c.setAttribute("aria-pressed", "false"));
      tile.setAttribute("aria-pressed", "true");
    });
    tile.querySelector("[data-star]").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(key);
      renderChips(buildCategoryOrder(lastRecentRows)); // re-render with new favorite order
    });
    els.chips.appendChild(tile);
  });
}

// ---- Collapsible sections ----
if (els.recentToggle && els.recentCollapsible) {
  els.recentToggle.addEventListener("click", () => {
    els.recentCollapsible.classList.toggle("is-open");
  });
}
if (els.summaryToggle && els.summaryCollapsible) {
  els.summaryToggle.addEventListener("click", () => {
    els.summaryCollapsible.classList.toggle("is-open");
  });
}
// ---- Clear button ----
if (els.clearBtn) {
  els.clearBtn.addEventListener("click", () => {
    els.amount.value = "";
    els.notes.value = "";
    els.date.value = todayStr();
    els.date.max = todayStr();
    els.date.dispatchEvent(new Event("change", { bubbles: true }));
    selectedCategory = null;
    [...els.chips.children].forEach(c => c.setAttribute("aria-pressed", "false"));
    
  });
}

// ---- Save expense ----
els.saveBtn.addEventListener("click", async () => {
  const amount = parseFloat(els.amount.value);
  const missing = [];
  if (!amount || amount <= 0) missing.push({ el: els.amount, label: "Amount" });
  if (!selectedCategory) missing.push({ el: null, label: "Category" });
  if (!els.date.value) missing.push({ el: els.date, label: "Date" });

  if (missing.length) {
    clearFieldErrors();
    missing.forEach(m => m.el && m.el.classList.add("field--error"));
    showToast(`Missing: ${missing.map(m => m.label).join(", ")}`, "error");
    if (missing[0].el) missing[0].el.focus();
    else els.chips.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  clearFieldErrors();

  els.saveBtn.disabled = true;
  els.saveBtnLabel.innerHTML = '<span class="btn-spinner"></span> Saving...';

  try {
    if (IS_CONFIG_PLACEHOLDER) {
      throw new Error("Firebase not configured");
    }
    await createExpense({
      amount,
      category: selectedCategory,
      note: els.notes.value.trim(),
      date: els.date.value,
      createdBy: currentUid
    });
    logActivity(ACTIVITY_TYPES.EXPENSE_ADDED, `${selectedCategory} · ${formatRupee(amount)}`, currentUid);
showToast("Saved Successfully", "success");

els.amount.value = "";
els.notes.value = "";
els.date.value = todayStr();
selectedCategory = null;

// Clear selected category
[...els.chips.children].forEach(c =>
    c.setAttribute("aria-pressed", "false")
);

// Don't force focus back to Amount
refreshSummary();
  } catch (err) {
    console.error(err);
    showToast(
      IS_CONFIG_PLACEHOLDER ? "Can't save — Firebase not configured" : "Save failed, try again",
      "error"
    );
  } finally {
    els.saveBtn.disabled = false;
    els.saveBtnLabel.textContent = "Save Expense";
  }
});

function clearFieldErrors() {
  els.amount.classList.remove("field--error");
  els.date.classList.remove("field--error");
}

// ---- Realtime: today / month / recent ----
function initRealtimeListeners() {
  if (IS_CONFIG_PLACEHOLDER) {
    renderTimeline([]);
    renderLastExpenseCard(null);
    return;
  }

  const today = todayStr();
  const month = today.slice(0, 7);

  listenToDayExpenses(today, (rows) => {
    const total = filterByOwner(rows).reduce((s, r) => s + r.amount, 0);
    els.statToday.textContent = formatRupee(total);
  });

  listenToMonthExpenses(month, (rows) => {
    const total = filterByOwner(rows).reduce((s, r) => s + r.amount, 0);
    els.statMonth.textContent = formatRupee(total);
  });

  listenToRecentExpenses((rows) => {
    const filtered = filterByOwner(rows);
    lastRecentRows = filtered;
    renderChips(buildCategoryOrder(filtered));
    renderLastExpenseCard(filtered[0] || null);
    renderTimeline(filtered);
  }, recentPageSize);
}

if (els.loadMoreBtn) {
  els.loadMoreBtn.addEventListener("click", () => {
    recentPageSize += RECENT_PAGE_SIZE;
    initRealtimeListeners();
  });
}

// ---- Last Expense card ----
function renderLastExpenseCard(item) {
  if (!item) {
    els.lastExpenseCard.className = "last-expense-card last-expense-card--empty";
    els.lastExpenseCard.innerHTML = `<span>No expenses yet</span>`;
    return;
  }
  els.lastExpenseCard.className = "last-expense-card";
  els.lastExpenseCard.innerHTML = `
    <div class="last-expense-card__icon"><span class="material-symbols-rounded">${iconForCategory(item.category)}</span></div>
    <div class="last-expense-card__body">
      <div class="last-expense-card__title">Last Expense</div>
      <div class="last-expense-card__cat">${escapeHtml(item.category)}</div>
      ${item.note ? `<div class="last-expense-card__note">${escapeHtml(item.note)}</div>` : ""}
    </div>
    <div class="last-expense-card__meta">
      <div class="last-expense-card__amount numeric">${formatRupee(item.amount)}</div>
      <div class="last-expense-card__time">${formatDateLabel(item.date)} · ${item.time || ""}</div>
    </div>
    ${!isWifeMode ? `<button type="button" class="last-expense-card__repeat" data-repeat>
      <span class="material-symbols-rounded" style="font-size:1rem">replay</span> Quick Repeat
    </button>` : ""}
  `;
  const repeatBtn = els.lastExpenseCard.querySelector("[data-repeat]");
  if (repeatBtn) {
    repeatBtn.addEventListener("click", () => {
      els.amount.value = item.amount;
      selectedCategory = item.category;
      [...els.chips.children].forEach(c => {
        const isMatch = c.querySelector(".cat-tile__label")?.textContent === item.category;
        c.setAttribute("aria-pressed", String(isMatch));
      });
      els.amount.focus();
      showToast(`Repeated: ${item.category} · ${formatRupee(item.amount)}`, "success", 2000);
    });
  }
}

// ---- Recent Expenses: compact rows grouped by date ----
function renderTimeline(rows) {
  if (isWifeMode) {
    // Wife view still sees today's recent expenses only, per spec.
    rows = rows.filter(r => r.date === todayStr());
  }

  if (rows.length === 0) {
    els.timeline.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses yet. Add your first one above.</p>`;
    els.loadMoreBtn.style.display = "none";
    return;
  }

  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.date)) groups.set(r.date, []);
    groups.get(r.date).push(r);
  }

  els.timeline.innerHTML = "";
  for (const [date, items] of groups) {
    const dayTotal = items.reduce((s, i) => s + i.amount, 0);
    const groupEl = document.createElement("div");
    groupEl.className = "timeline-group";
    groupEl.innerHTML = `
      <div class="timeline-group__date" style="display:flex;justify-content:space-between">
        <span>${formatDateLabel(date)}</span>
        <span class="numeric recent-day-total">${formatRupee(dayTotal)}</span>
      </div>
    `;
    const list = document.createElement("div");
    items.forEach(item => list.appendChild(renderCompactRow(item)));
    groupEl.appendChild(list);
    els.timeline.appendChild(groupEl);
  }
  els.loadMoreBtn.style.display = rows.length >= recentPageSize ? "" : "none";
}

function renderCompactRow(item) {
  const icon = iconForCategory(item.category);
  const el = document.createElement("div");
  el.className = "timeline-item";
  el.innerHTML = `
    <div class="timeline-item__icon"><span class="material-symbols-rounded">${icon}</span></div>
    <div class="timeline-item__body">
      <div class="timeline-item__cat">${escapeHtml(item.category)}</div>
      <div class="timeline-item__note">${escapeHtml(item.note || "")}</div>
    </div>
    <div class="timeline-item__meta">
      <div class="timeline-item__amount numeric">${formatRupee(item.amount)}</div>
      <div class="timeline-item__time">${item.time || ""}</div>
    </div>
    ${!isWifeMode ? `
      <div style="display:flex;gap:4px">
        <button class="row-icon-btn" data-edit aria-label="Edit"><span class="material-symbols-rounded" style="font-size:1rem">edit</span></button>
        <button class="row-icon-btn" data-delete aria-label="Delete"><span class="material-symbols-rounded" style="font-size:1rem">close</span></button>
      </div>` : ""}
  `;
  if (!isWifeMode) {
    el.querySelector("[data-delete]").addEventListener("click", () => handleDelete(item));
    el.querySelector("[data-edit]").addEventListener("click", () => handleEdit(item));
  }
  return el;
}

async function handleDelete(item) {
  const ok = await confirmDialog("This expense will be permanently removed.", {
    title: "Delete this expense?",
    tone: "danger",
    confirmLabel: "Delete"
  });
  if (!ok) return;
  try {
    await deleteExpense(item.id);
    logActivity(ACTIVITY_TYPES.EXPENSE_DELETED, `${item.category} · ${formatRupee(item.amount)}`, currentUid);
    showToast("Expense Updated", "success");
    refreshSummary();
  } catch {
    showToast("Delete failed", "error");
  }
}

// ---- Edit expense (multi-field dialog) ----
async function handleEdit(item) {
  const categoryOptions = buildCategoryOrder(lastRecentRows)
    .map(c => `<option value="${escapeHtml(c.key)}" ${c.key === item.category ? "selected" : ""}>${escapeHtml(c.key)}</option>`)
    .join("");

  const html = `
    <h3 class="dialog__title">Edit Expense</h3>
    <div class="field" style="margin-bottom:var(--space-3)">
      <label class="field__label" for="editAmount">Amount</label>
      <input class="field__control" id="editAmount" type="number" inputmode="decimal" value="${item.amount}" />
    </div>
    <div class="field" style="margin-bottom:var(--space-3)">
      <label class="field__label" for="editCategory">Category</label>
      <select class="field__control" id="editCategory">${categoryOptions}</select>
    </div>
    <div class="field" style="margin-bottom:var(--space-3)">
      <label class="field__label" for="editDate">Date</label>
      <input class="field__control" id="editDate" type="date" value="${item.date}" max="${todayStr()}" />
    </div>
    <div class="field" style="margin-bottom:var(--space-4)">
      <label class="field__label" for="editNote">Note</label>
      <input class="field__control" id="editNote" type="text" value="${escapeHtml(item.note || "")}" maxlength="120" />
    </div>
    <div class="dialog__actions">
      <button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
      <button type="button" class="btn btn--primary" data-save>Save Changes</button>
    </div>
  `;

  const result = await customDialog(html, (sheet, close) => {
    initDatePicker(sheet.querySelector("#editDate"));
    sheet.querySelector("[data-cancel]").addEventListener("click", () => close(null));
    sheet.querySelector("[data-save]").addEventListener("click", () => {
      const amount = parseFloat(sheet.querySelector("#editAmount").value);
      const category = sheet.querySelector("#editCategory").value;
      const date = sheet.querySelector("#editDate").value;
      const note = sheet.querySelector("#editNote").value.trim();
      if (!amount || amount <= 0 || !category || !date) {
        showToast("Fill in amount, category and date", "error");
        return;
      }
      close({ amount, category, date, note });
    });
  });

  if (!result) return;
  try {
    await updateExpense(item.id, result);
    logActivity(ACTIVITY_TYPES.EXPENSE_EDITED, `${result.category} · ${formatRupee(result.amount)}`, currentUid);
    showToast("Expense Updated", "success");
    refreshSummary();
  } catch {
    showToast("Update failed, try again", "error");
  }
}

// ---- Expense Summary: date-filterable, searchable, editable ----
async function refreshSummary() {
  if (IS_CONFIG_PLACEHOLDER) {
    els.summaryList.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption)">Firebase not configured.</p>`;
    return;
  }
  const from = els.summaryFrom.value;
  const to = els.summaryTo.value;
  if (!from || !to || from > to) return;

  els.summaryRangeLabel.textContent = from === to
    ? formatDateLabel(from)
    : `${formatDateLabel(from)} – ${formatDateLabel(to)}`;

  try {
    summaryRows = filterByOwner(await getExpensesInRange(from, to));
  } catch (err) {
    console.error(err);
    summaryRows = [];
  }
  renderSummaryList();
  renderTopCategories();
}

function renderSummaryList() {
  const term = els.summarySearch.value.trim().toLowerCase();
  const filtered = term
    ? summaryRows.filter(r =>
        r.category.toLowerCase().includes(term) || (r.note || "").toLowerCase().includes(term))
    : summaryRows;

  const total = filtered.reduce((s, r) => s + r.amount, 0);
  els.summaryTotal.textContent = formatRupee(total);

  if (filtered.length === 0) {
    els.summaryList.innerHTML = `
      <div class="summary-empty">
        <span class="material-symbols-rounded summary-empty__icon">search_off</span>
        <p class="summary-empty__text">No expenses match this filter.</p>
      </div>`;
    return;
  }

  // Group rows by calendar date, preserving the newest-first order already
  // returned by the query, so each date renders as its own separated block.
  const groups = [];
  const groupByDate = new Map();
  for (const item of filtered) {
    let group = groupByDate.get(item.date);
    if (!group) {
      group = { date: item.date, rows: [], total: 0 };
      groupByDate.set(item.date, group);
      groups.push(group);
    }
    group.rows.push(item);
    group.total += item.amount;
  }

  els.summaryList.innerHTML = "";
  groups.forEach(group => {
    const groupEl = document.createElement("div");
    groupEl.className = "summary-date-group";
    groupEl.innerHTML = `
      <div class="summary-date-header">
        <span class="summary-date-header__label">${formatDateLabel(group.date)}</span>
        <span class="summary-date-header__rule"></span>
        <span class="summary-date-header__total numeric">${formatRupee(group.total)}</span>
      </div>
      <div class="summary-day-rows"></div>
    `;
    const rowsContainer = groupEl.querySelector(".summary-day-rows");
    group.rows.forEach(item => {
      const row = document.createElement("div");
      row.className = "summary-row-item";
      const gradClass = gradClassForCategory(item.category);
      row.innerHTML = `
        <span class="summary-row-item__icon summary-row-item__icon--${gradClass}">
          <span class="material-symbols-rounded">${iconForCategory(item.category)}</span>
        </span>
        <div class="summary-row-item__body">
          <div class="summary-row-item__cat">${escapeHtml(item.category)}</div>
          <div class="summary-row-item__meta">${item.time || ""}${item.note ? " · " + escapeHtml(item.note) : ""}</div>
        </div>
        <div class="summary-row-item__amount numeric">${formatRupee(item.amount)}</div>
        ${!isWifeMode ? `
          <div class="summary-row-item__actions">
            <button class="row-icon-btn" data-edit aria-label="Edit"><span class="material-symbols-rounded" style="font-size:1rem">edit</span></button>
            <button class="row-icon-btn" data-delete aria-label="Delete"><span class="material-symbols-rounded" style="font-size:1rem">close</span></button>
          </div>` : ""}
      `;
      if (!isWifeMode) {
        row.querySelector("[data-delete]").addEventListener("click", () => handleDelete(item));
        row.querySelector("[data-edit]").addEventListener("click", () => handleEdit(item));
      }
      rowsContainer.appendChild(row);
    });
    els.summaryList.appendChild(groupEl);
  });
}

// ---- Most Used Categories (sidebar widget, derived from the same rows Expense Summary already fetched) ----
function renderTopCategories() {
  if (!els.topCategoriesList) return;
  if (summaryRows.length === 0) {
    els.topCategoriesList.innerHTML = `
      <div class="top-cat-empty">
        <span class="material-symbols-rounded top-cat-empty__icon">donut_large</span>
        <p class="top-cat-empty__text">No expense data available for the selected period.</p>
      </div>`;
    return;
  }
  const totals = new Map();
  const counts = new Map();
  for (const r of summaryRows) {
    totals.set(r.category, (totals.get(r.category) || 0) + r.amount);
    counts.set(r.category, (counts.get(r.category) || 0) + 1);
  }
  const grandTotal = summaryRows.reduce((s, r) => s + r.amount, 0);
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  els.topCategoriesList.innerHTML = `<div class="top-cat-list">` + top.map(([cat, amt], i) => {
    const pct = grandTotal > 0 ? Math.round((amt / grandTotal) * 100) : 0;
    const count = counts.get(cat) || 0;
    const icon = iconForCategory(cat);
    const gradClass = `g${(i % 5) + 1}`;
    const isTop = i === 0;
    return `
      <div class="top-cat-row${isTop ? " top-cat-row--top" : ""}">
        <span class="top-cat-rank">#${i + 1}</span>
        <span class="top-cat-icon top-cat-icon--${gradClass}"><span class="material-symbols-rounded">${icon}</span></span>
        <div class="top-cat-body">
          <div class="top-cat-body__top">
            <span class="top-cat-name">${escapeHtml(cat)}</span>
            <span class="top-cat-pct">${pct}%</span>
          </div>
          <div class="top-cat-meta">${formatRupee(amt)} • ${count} ${count === 1 ? "entry" : "entries"}</div>
          <div class="top-cat-track"><span class="top-cat-fill top-cat-fill--${gradClass}" style="width:${pct}%"></span></div>
        </div>
      </div>`;
  }).join("") + `</div>`;
}

els.summaryFrom.addEventListener("change", refreshSummary);
els.summaryTo.addEventListener("change", refreshSummary);
els.summarySearch.addEventListener("input", () => {
  clearTimeout(summarySearchDebounce);
  summarySearchDebounce = setTimeout(renderSummaryList, 150);
});

// ---- Helpers ----
function todayStr() {
  return new Date().toISOString().slice(0, 10);
}
function formatRupee(n) {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}
function formatDateLabel(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const today = todayStr();
  if (dateStr === today) return "Today";
  const yesterday = new Date(today + "T00:00:00");
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateStr === yesterday.toISOString().slice(0, 10)) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
/** Small deterministic hash so a category always maps to the same gradient class. */
function gradClassForCategory(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return `g${(h % 8) + 1}`;
}
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}