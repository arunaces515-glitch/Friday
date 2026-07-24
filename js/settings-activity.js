/* ==========================================================================
   SETTINGS → ACTIVITY HISTORY
   ==========================================================================
   Owns the "Activity History" card on the Settings page: the compact
   Type/Date/Search toolbar, the row list, and lazy (paginated) loading.

   Reuses the existing activity/{eventId} schema and query helpers in
   firebase/firestore-activity.js — this file adds no new Firestore
   collections, fields, or indexes. It only reads pages via
   getActivityPage() and (attempts to) delete via deleteActivityDocs().

   Activity History is scoped to exactly 10 meaningful, data-changing event
   types (Login, Logout, Expense Entry Created, Expense Edited, Ledger
   Created, Ledger Updated, Planning Created, Planning Updated, Import,
   Export) — see ALLOWED_ACTIVITY_TYPES in firestore-activity.js, which is
   the actual enforcement point (logActivity() silently drops anything
   else, so no other module has to change what it logs). filteredRecords()
   below applies the same whitelist again on the read side — belt-and-
   suspenders, and it also hides any already-written docs of a
   since-removed type (e.g. old theme-change entries) without needing a
   data migration.

   Login, Logout, Import, and Export are logged from their real call sites
   (js/login.js, js/components/nav.js and js/settings.js's own logout
   button, and js/settings.js's exportWorkbook()/runImport()). Expense
   Entry Created/Edited are logged from expense-entry.js. Ledger Created/
   Updated and Planning Created/Updated still need call sites added in
   their owning modules (ledger.js, planning.js) — out of scope for the
   Settings-only phase this file belongs to. The Type filter below still
   lists all 7 categories so the UI is ready the moment those remaining
   call sites exist.
   ========================================================================== */

import { getActivityPage, deleteActivityDocs, activityMeta, ALLOWED_ACTIVITY_TYPES } from "./firebase/firestore-activity.js";
import { db } from "./firebase/config.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { showToast } from "./components/toast.js";
import { confirmDialog, alertDialog } from "./components/dialog.js";

const PAGE_SIZE = 40;

const TYPE_TO_CATEGORY = {
  login: "Login",
  logout: "Logout",
  expense_added: "Expense",
  expense_edited: "Expense",
  ledger_created: "Ledger",
  ledger_updated: "Ledger",
  planning_created: "Planning",
  planning_updated: "Planning",
  import_completed: "Import",
  export_completed: "Export"
};

let els = {};
let state = null;
let getUid = () => "unknown";
let initialized = false;
let userNames = {}; // uid -> display name, loaded once from the users collection

export function initActivitySection({ isAdmin, getCurrentUid } = {}) {
  const section = document.getElementById("activitySection");
  if (!section) return;

  if (!isAdmin) {
    section.style.display = "none";
    return;
  }
  section.style.display = "";

  if (getCurrentUid) getUid = getCurrentUid;
  loadUserNames();

  if (initialized) { reloadAll(state.filters.sort); return; }
  initialized = true;

  els = {
    section,
    collapseToggle: document.getElementById("activityCollapseToggle"),
    body: document.getElementById("activityBody"),
    filterToggle: document.getElementById("activityFilterToggle"),
    toolbar: document.getElementById("activityToolbar"),
    searchInput: document.getElementById("activitySearchInput"),
    typeFilter: document.getElementById("activityTypeFilter"),
    dateFilter: document.getElementById("activityDateFilter"),
    selectAll: document.getElementById("activitySelectAll"),
    selectedCount: document.getElementById("activitySelectedCount"),
    deleteSelectedBtn: document.getElementById("activityDeleteSelectedBtn"),
    deleteAllBtn: document.getElementById("activityDeleteAllBtn"),
    list: document.getElementById("activityList"),
    empty: document.getElementById("activityEmpty"),
    loadMoreBtn: document.getElementById("activityLoadMoreBtn"),
    loadingText: document.getElementById("activityLoadingText")
  };

  resetState();
  wireToolbar();
  wireCollapse();
  loadNextPage();
}

function resetState() {
  state = {
    raw: [],
    seenIds: new Set(),
    cursor: null,
    hasMore: true,
    loading: false,
    selected: new Set(),
    deleteDisabled: false,
    filters: { type: "all", date: "all", search: "", sort: "desc" }
  };
}

// ---------------------------------------------------------------------------
// Collapse / expand
// ---------------------------------------------------------------------------

function wireCollapse() {
  // Get elements directly to avoid any potential issues with els
  const section = document.getElementById("activitySection");
  const collapseToggle = document.getElementById("activityCollapseToggle");

  // Bail if elements aren't found
  if (!section || !collapseToggle) {
    return;
  }

  // Set initial ARIA attribute to match actual state
  const isInitiallyCollapsed = section.classList.contains("is-collapsed");
  collapseToggle.setAttribute("aria-expanded", String(!isInitiallyCollapsed));

  collapseToggle.addEventListener("click", () => {
    // Toggle the collapsed class
    const isNowCollapsed = section.classList.toggle("is-collapsed");

    // Update ARIA attribute
    collapseToggle.setAttribute("aria-expanded", String(!isNowCollapsed));
  });
}

// ---------------------------------------------------------------------------
// Toolbar wiring
// ---------------------------------------------------------------------------

function wireToolbar() {
  // The toolbar itself is always visible now (Search, Date, Activity Type
  // sit in one box together, matching the Ledger History toolbar's look).
  // The button that used to show/hide it now lives inside that same box,
  // next to Activity Type, and instead clears all three filters in one tap.
  if (els.filterToggle) {
    els.filterToggle.addEventListener("click", () => {
      if (els.searchInput) els.searchInput.value = "";
      els.typeFilter.value = "all";
      els.dateFilter.value = "all";
      state.filters.search = "";
      state.filters.type = "all";
      state.filters.date = "all";
      render();
    });
  }

  // Search, Date, and Activity Type all apply live — filtering happens
  // client-side over whatever pages are already loaded, so there's no need
  // to wait for an explicit Search action.
  if (els.searchInput) {
    let debounce = null;
    els.searchInput.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        state.filters.search = els.searchInput.value.trim().toLowerCase();
        render();
      }, 150);
    });
  }

  els.typeFilter.addEventListener("change", () => {
    state.filters.type = els.typeFilter.value;
    render();
  });

  els.dateFilter.addEventListener("change", () => {
    state.filters.date = els.dateFilter.value;
    render();
  });

  els.selectAll.addEventListener("change", () => {
    const visibleIds = currentCardIds();
    if (els.selectAll.checked) visibleIds.forEach(id => state.selected.add(id));
    else visibleIds.forEach(id => state.selected.delete(id));
    render();
  });

  els.deleteSelectedBtn.addEventListener("click", async () => {
    const ids = [...state.selected];
    if (!ids.length) return;
    const ok = await confirmDialog(
      `Delete ${ids.length} selected activity record${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
      { title: "Delete Selected", tone: "danger", confirmLabel: "Delete" }
    );
    if (!ok) return;
    await runDelete(ids);
  });

  els.deleteAllBtn.addEventListener("click", async () => {
    const ids = filteredRecords().map(r => r.id);
    if (!ids.length) { showToast("No activity to delete", "info"); return; }
    const ok = await confirmDialog(
      `Delete ALL ${ids.length} activity record(s) matching the current filters? This cannot be undone.`,
      { title: "Delete All Activity", tone: "danger", confirmLabel: "Delete All" }
    );
    if (!ok) return;
    await runDelete(ids);
  });

  els.loadMoreBtn.addEventListener("click", () => loadNextPage());

  // Delegated listeners: one pair of listeners on the list container covers
  // every row, present or future, so render() never has to re-attach N
  // listeners after rebuilding els.list.innerHTML on every filter/search
  // change or page load (previously wireCardCheckboxes() did exactly that).
  els.list.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-select-id]");
    if (!cb) return;
    const id = cb.dataset.selectId;
    if (cb.checked) state.selected.add(id); else state.selected.delete(id);
    cb.closest(".activity-row")?.classList.toggle("is-selected", cb.checked);
    updateBulkbar();
  });

  els.list.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-delete-id]");
    if (!delBtn) return;
    if (state.deleteDisabled) {
      await alertDialog("Activity deletion is disabled by current security rules.", { title: "Deletion Disabled", tone: "warning" });
      return;
    }
    const id = delBtn.dataset.deleteId;
    const ok = await confirmDialog(
      "Delete this activity record? This cannot be undone.",
      { title: "Delete Activity", tone: "danger", confirmLabel: "Delete" }
    );
    if (!ok) return;
    await runDelete([id]);
  });
}

// ---------------------------------------------------------------------------
// Data loading (paginated — reuses getActivityPage from firestore-activity.js)
// ---------------------------------------------------------------------------

async function reloadAll(direction) {
  state.raw = [];
  state.seenIds = new Set();
  state.cursor = null;
  state.hasMore = true;
  state.selected.clear();
  state.filters.sort = direction;
  await loadNextPage();
}

async function loadNextPage() {
  if (state.loading || !state.hasMore) return;
  state.loading = true;
  toggleLoading(true);
  try {
    const { docs, nextCursor, hasMore } = await getActivityPage({
      pageSize: PAGE_SIZE,
      cursor: state.cursor,
      direction: state.filters.sort
    });
    docs.forEach(d => {
      if (!state.seenIds.has(d.id)) {
        state.seenIds.add(d.id);
        state.raw.push(d);
      }
    });
    state.cursor = nextCursor;
    state.hasMore = hasMore;
  } catch (err) {
    console.error("Failed to load activity:", err);
    showToast("Couldn't load activity", "error");
    state.hasMore = false;
  }
  state.loading = false;
  toggleLoading(false);
  render();
}

function toggleLoading(isLoading) {
  els.loadingText.hidden = !isLoading;
  els.loadMoreBtn.disabled = isLoading;
}

// ---------------------------------------------------------------------------
// Filtering (client-side, over whatever pages have been loaded so far)
// ---------------------------------------------------------------------------

function matchesDateRange(atDate) {
  const f = state.filters.date;
  if (f === "all") return true;
  const now = new Date();
  const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today0 = startOfDay(now);

  if (f === "today") return atDate >= today0;
  if (f === "yesterday") {
    const y0 = new Date(today0); y0.setDate(y0.getDate() - 1);
    return atDate >= y0 && atDate < today0;
  }
  if (f === "last7") {
    const d7 = new Date(today0); d7.setDate(d7.getDate() - 6);
    return atDate >= d7;
  }
  if (f === "last30") {
    const d30 = new Date(today0); d30.setDate(d30.getDate() - 29);
    return atDate >= d30;
  }
  if (f === "thisMonth") {
    return atDate >= new Date(now.getFullYear(), now.getMonth(), 1);
  }
  if (f === "prevMonth") {
    const pmStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const pmEnd = new Date(now.getFullYear(), now.getMonth(), 1);
    return atDate >= pmStart && atDate < pmEnd;
  }
  return true;
}

function toDate(at) {
  return at?.toDate ? at.toDate() : new Date(at);
}

/** Loads {uid: name} for every account once, so the activity list can show
 *  "Priya signed in" instead of "User a1b2c3". Requires the users/{uid}
 *  Firestore rule to allow Admin to read all profiles, not just their own
 *  (see firestore.rules) — Activity History is Admin-only anyway. Silently
 *  keeps the short-uid fallback if this fails for any reason. */
async function loadUserNames() {
  try {
    const snap = await getDocs(collection(db, "users"));
    const map = {};
    snap.forEach(d => { map[d.id] = d.data().name || ""; });
    userNames = map;
    render();
  } catch (err) {
    console.error("Failed to load user names for Activity History:", err);
  }
}

function displayUser(actor) {
  if (actor === getUid()) return "You";
  const name = userNames[actor];
  return name || `User ${String(actor || "unknown").slice(0, 6)}`;
}

function filteredRecords() {
  return state.raw.filter(r => {
    // Hard whitelist floor — belt-and-suspenders with logActivity()'s own
    // guard in firestore-activity.js. This also hides any doc written
    // before this change (old theme/export/etc. entries) without a data
    // migration, since those types were never re-queried out server-side.
    if (!ALLOWED_ACTIVITY_TYPES.has(r.type)) return false;
    const category = TYPE_TO_CATEGORY[r.type] || "";
    if (state.filters.type !== "all" && category !== state.filters.type) return false;
    if (!matchesDateRange(toDate(r.at))) return false;
    if (state.filters.search) {
      const meta = activityMeta(r.type);
      const haystack = `${meta.label} ${r.summary || ""} ${displayUser(r.actor)}`.toLowerCase();
      if (!haystack.includes(state.filters.search)) return false;
    }
    return true;
  });
}

function currentCardIds() {
  return [...els.list.querySelectorAll("[data-select-id]")].map(cb => cb.dataset.selectId);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

/** A single compact row — exactly the six things Phase 4 asks for (icon,
 *  name, date, time, user, action) and nothing else. The full summary
 *  (previously its own line) still lives in a title tooltip on the name
 *  cell so it's one hover away without cluttering the row. */
function cardHtml(r) {
  const meta = activityMeta(r.type);
  const atDate = toDate(r.at);
  const dateStr = atDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const timeStr = atDate.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  const selected = state.selected.has(r.id);
  const user = displayUser(r.actor);
  const tooltip = r.summary ? `${meta.label} — ${r.summary}` : meta.label;

  return `
    <div class="activity-row${selected ? " is-selected" : ""}" role="listitem" data-id="${r.id}">
      <label class="activity-row__check">
        <input type="checkbox" data-select-id="${r.id}" ${selected ? "checked" : ""} aria-label="Select activity" />
      </label>
      <div class="activity-row__icon"><span class="material-symbols-rounded">${escapeHtml(meta.icon)}</span></div>
      <div class="activity-row__name" title="${escapeHtml(tooltip)}">${escapeHtml(meta.label)}</div>
      <div class="activity-row__date"><span class="material-symbols-rounded">calendar_today</span>${escapeHtml(dateStr)}</div>
      <div class="activity-row__time"><span class="material-symbols-rounded">schedule</span>${escapeHtml(timeStr)}</div>
      <div class="activity-row__user"><span class="material-symbols-rounded">person</span>${escapeHtml(user)}</div>
      <div class="activity-row__action">
        <button class="activity-row__delete-btn" data-delete-id="${r.id}" aria-label="Delete this activity record" title="Delete">
          <span class="material-symbols-rounded">delete</span>
        </button>
      </div>
    </div>
  `;
}

function render() {
  const records = filteredRecords();
  els.empty.hidden = records.length > 0;
  els.list.innerHTML = records.map(cardHtml).join("");
  els.loadMoreBtn.hidden = !state.hasMore;
  updateBulkbar();
}

function updateBulkbar() {
  const count = state.selected.size;
  els.selectedCount.textContent = `${count} selected`;
  els.deleteSelectedBtn.disabled = state.deleteDisabled || count === 0;
  const visibleIds = currentCardIds();
  els.selectAll.checked = visibleIds.length > 0 && visibleIds.every(id => state.selected.has(id));
}

// ---------------------------------------------------------------------------
// Delete (append-only rules today — see firestore-activity.js's
// deleteActivityDocs doc comment. Handled gracefully, no console errors.)
// ---------------------------------------------------------------------------

async function runDelete(ids) {
  const { ok, permissionDenied } = await deleteActivityDocs(ids);

  if (ok) {
    ids.forEach(id => {
      state.selected.delete(id);
      state.seenIds.delete(id);
    });
    state.raw = state.raw.filter(r => !ids.includes(r.id));
    render();
    showToast("Activity deleted", "success");
    return;
  }

  if (permissionDenied) {
    disableDeleteActions();
    await alertDialog("Activity deletion is disabled by current security rules.", {
      title: "Deletion Disabled",
      tone: "warning"
    });
    return;
  }

  showToast("Delete failed", "error");
}

function disableDeleteActions() {
  state.deleteDisabled = true;
  els.deleteSelectedBtn.disabled = true;
  els.deleteAllBtn.disabled = true;
  els.deleteSelectedBtn.title = "Deletion is disabled by current security rules";
  els.deleteAllBtn.title = "Deletion is disabled by current security rules";
}