import { onAuthChange } from "./auth/auth.js";
import "./components/select-enhance.js";
import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { confirmDialog, promptDialog } from "./components/dialog.js";
import { initNav } from "./components/nav.js";
import { listenToMonthExpenses } from "./firebase/firestore.js";
import { createPlan, updatePlan, deletePlan, togglePlanDone, listenToMonthPlans, listenToAllPlans } from "./firebase/firestore-plans.js";
import { initDatePicker } from "./components/datepicker.js";
import { getAppConfig, saveAppConfig } from "./firebase/firestore-settings.js";
import { DEFAULT_CATEGORIES } from "./categories.js";

initNav("planning");

// Wife has the same Planning features Admin does — Calendar, Bills, Goals,
// Future Expenses, Budget, Reminders, Notes, and the Expense Overlay/plan
// filter controls. The one restriction that remains is data ownership, not
// features: her Firestore queries are hard-scoped server-side to plans she
// created herself (see `ownerUid` in firebase/firestore-plans.js and the
// /plans rule in firestore.rules), so she can never load or see a plan
// Admin created, regardless of which control she uses here.

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TYPE_LABELS = { mandatory: "Mandatory", optional: "Optional", savings: "Savings Goal", reminder: "Reminder" };

const els = {
  addPlanBtn: document.getElementById("addPlanBtn"),
  planningTabs: document.getElementById("planningTabs"),
  planFilter: document.getElementById("planFilter"),

  // Calendar
  monthLabel: document.getElementById("monthLabel"),
  prevMonthBtn: document.getElementById("prevMonthBtn"),
  nextMonthBtn: document.getElementById("nextMonthBtn"),
  modeOverlay: document.getElementById("modeOverlay"),
  modePlanning: document.getElementById("modePlanning"),
  weekdayRow: document.getElementById("weekdayRow"),
  calendarViewport: document.getElementById("calendarViewport"),
  calendarGrid: document.getElementById("calendarGrid"),
  selectedDateLabel: document.getElementById("selectedDateLabel"),
  dayDetailList: document.getElementById("dayDetailList"),

  // Bills
  billsSummary: document.getElementById("billsSummary"),
  billList: document.getElementById("billList"),
  billsEmptyHint: document.getElementById("billsEmptyHint"),
  emptyStateAddBillBtn: document.getElementById("emptyStateAddBillBtn"),
  quickBillTemplates: document.getElementById("quickBillTemplates"),

  // Goals
  goalGrid: document.getElementById("goalGrid"),
  goalsEmptyHint: document.getElementById("goalsEmptyHint"),

  // Future
  futureProjectionCard: document.getElementById("futureProjectionCard"),
  futureTimelineList: document.getElementById("futureTimelineList"),
  futureEmptyHint: document.getElementById("futureEmptyHint"),

  // Budget
  budgetPrevMonthBtn: document.getElementById("budgetPrevMonthBtn"),
  budgetNextMonthBtn: document.getElementById("budgetNextMonthBtn"),
  budgetMonthLabel: document.getElementById("budgetMonthLabel"),
  budgetBarWrap: document.getElementById("budgetBarWrap"),
  categoryBudgetList: document.getElementById("categoryBudgetList"),

  // Reminders
  reminderOverdueList: document.getElementById("reminderOverdueList"),
  reminderOverdueEmpty: document.getElementById("reminderOverdueEmpty"),
  reminderUpcomingList: document.getElementById("reminderUpcomingList"),
  reminderUpcomingEmpty: document.getElementById("reminderUpcomingEmpty"),
  reminderDoneList: document.getElementById("reminderDoneList"),
  reminderDoneCollapsible: document.getElementById("reminderDoneCollapsible"),

  // Notes
  noteSearchInput: document.getElementById("noteSearchInput"),
  noteGrid: document.getElementById("noteGrid"),
  notesEmptyHint: document.getElementById("notesEmptyHint"),

  // Plan popup
  planOverlay: document.getElementById("planOverlay"),
  planPopupTitle: document.getElementById("planPopupTitle"),
  typeSelectRow: document.getElementById("typeSelectRow"),
  planTitle: document.getElementById("planTitle"),
  planDate: document.getElementById("planDate"),
  planAmount: document.getElementById("planAmount"),
  planNote: document.getElementById("planNote"),
  cancelPlanBtn: document.getElementById("cancelPlanBtn"),
  savePlanBtn: document.getElementById("savePlanBtn"),

  // Bill popup
  billOverlay: document.getElementById("billOverlay"),
  billPopupTitle: document.getElementById("billPopupTitle"),
  billTitle: document.getElementById("billTitle"),
  billAmount: document.getElementById("billAmount"),
  billDueDay: document.getElementById("billDueDay"),
  billNote: document.getElementById("billNote"),
  cancelBillBtn: document.getElementById("cancelBillBtn"),
  saveBillBtn: document.getElementById("saveBillBtn"),

  // Goal popup
  goalOverlay: document.getElementById("goalOverlay"),
  goalPopupTitle: document.getElementById("goalPopupTitle"),
  goalTitle: document.getElementById("goalTitle"),
  goalTarget: document.getElementById("goalTarget"),
  goalCurrent: document.getElementById("goalCurrent"),
  goalDeadline: document.getElementById("goalDeadline"),
  goalNote: document.getElementById("goalNote"),
  cancelGoalBtn: document.getElementById("cancelGoalBtn"),
  saveGoalBtn: document.getElementById("saveGoalBtn"),

  // Note popup
  noteOverlay: document.getElementById("noteOverlay"),
  notePopupTitle: document.getElementById("notePopupTitle"),
  noteTitle: document.getElementById("noteTitle"),
  noteContent: document.getElementById("noteContent"),
  cancelNoteBtn: document.getElementById("cancelNoteBtn"),
  saveNoteBtn: document.getElementById("saveNoteBtn")
};

let activeTab = "calendar";

let selectedMonth = todayYyyyMm();
let selectedDate = todayStr();
let mode = "overlay"; // "overlay" | "planning"
let monthExpenses = [];
let monthPlans = [];
let allPlans = [];
let selectedType = "mandatory";
let editingPlanId = null;

let budgets = {}; // { "YYYY-MM": number }
let categoryBudgets = {}; // { "YYYY-MM": { category: number } }
let budgetMonth = todayYyyyMm();
let budgetMonthExpenses = [];

let editingBillId = null;
let editingGoalId = null;
let editingNoteId = null;
let noteQuery = "";

// ---- Per-user separation (both roles route here — Wife's queries are
// hard-scoped server-side to her own plans; see wirePlanFilter() below and
// the /plans rule in firestore.rules) ----
let currentUid = null;
let planFilter = "mine"; // "mine" | "wife" | "all" — Admin-only dropdown, default My Plans
let rawAllPlans = [];
let rawMonthPlans = [];

/**
 * Plans created before per-user ownership existed have no `createdBy` field
 * at all. Since only Admin has ever had a route to this page, those legacy
 * plans are treated as Admin's own — they keep showing up under "My Plans"
 * (and "All Plans") exactly as before, so old data stays visible unchanged.
 */
function filterPlansByOwner(rows) {
  if (planFilter === "wife") return rows.filter(p => p.createdBy && p.createdBy !== currentUid);
  if (planFilter === "all") return rows;
  return rows.filter(p => !p.createdBy || p.createdBy === currentUid); // "mine" (default)
}

function applyPlanFilter() {
  allPlans = filterPlansByOwner(rawAllPlans);
  monthPlans = filterPlansByOwner(rawMonthPlans);
  markDirty(["calendar", "bills", "goals", "future", "reminders", "notes"]);
}

// ---------------------------------------------------------------------------
// Performance — only render the panel the person is actually looking at.
// Every data source (plan filter, month expenses, budgets) used to trigger
// a full re-render of all seven panels even though six were `hidden`. Now a
// data change just marks the affected tabs dirty; a tab only re-renders when
// it becomes the active one (or immediately, if it already is).
// ---------------------------------------------------------------------------
const TAB_RENDERERS = {
  calendar: () => { renderCalendar(); renderDayDetail(); },
  bills: renderBills,
  goals: renderGoals,
  future: renderFuture,
  budget: () => { renderBudgetBar(); renderCategoryBudgets(); },
  reminders: renderReminders,
  notes: renderNotes
};
let dirtyTabs = new Set(Object.keys(TAB_RENDERERS));

function renderTab(tab) {
  const fn = TAB_RENDERERS[tab];
  if (!fn) return;
  fn();
  dirtyTabs.delete(tab);
}

/** Mark tabs as needing a re-render; renders now only if that tab is active. */
function markDirty(tabs) {
  for (const t of tabs) dirtyTabs.add(t);
  if (dirtyTabs.has(activeTab)) renderTab(activeTab);
}

init();

function init() {
  initDatePicker(els.planDate);
  initDatePicker(els.goalDeadline);
  renderWeekdayRow();
  updateMonthLabel();
  updateBudgetMonthLabel();

  wireTabs();
  wireNav();
  wireModeToggle();
  wireAddButton();
  wirePlanPopup();
  wireBudgetMonthNav();
  wireBillPopup();
  wireGoalPopup();
  wireNotePopup();
  wireNoteSearch();
  wireReminderCollapsible();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast("Firebase not configured — Planning is a static demo", "warning", 4000);
    renderTab(activeTab); // Calendar is the default active tab; rest render lazily on switch
    return;
  }

  onAuthChange((user) => {
    if (!user) { window.location.href = "../index.html"; return; }
    currentUid = user.uid;
    wirePlanFilter();
    loadMonth();
    loadBudgetMonthExpenses();
    loadBudgets();
    listenToAllPlans((rows) => {
      rawAllPlans = rows;
      applyPlanFilter();
    }, currentUid);
  });
}

/**
 * "My Plans / Wife Plans / All Plans" filter. Available to both roles —
 * Wife's own queries are hard-scoped server-side to plans she created (see
 * `ownerUid` in firestore-plans.js / the /plans rule in firestore.rules),
 * so `rawAllPlans` never contains Admin's plans for her session regardless
 * of which option she picks here; there's nothing for this control to leak.
 */
function wirePlanFilter() {
  if (!els.planFilter) return;
  els.planFilter.addEventListener("change", () => {
    planFilter = els.planFilter.value;
    applyPlanFilter();
  });
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function wireTabs() {
  els.planningTabs.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });
}

function setTab(tab) {
  activeTab = tab;
  els.planningTabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  document.querySelectorAll(".planning-panel").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  updateAddButton();
  if (dirtyTabs.has(tab)) renderTab(tab); // only render the panel that's now visible
}

function updateAddButton() {
  const labels = {
    calendar: "+ Add Plan",
    bills: "+ Add Bill",
    goals: "+ Add Goal",
    future: "+ Add Plan",
    reminders: "+ Add Reminder",
    notes: "+ Add Note"
  };
  if (activeTab === "budget") {
    els.addPlanBtn.style.display = "none";
  } else {
    els.addPlanBtn.style.display = "";
    els.addPlanBtn.textContent = labels[activeTab] || "+ Add";
  }
}

function wireAddButton() {
  els.addPlanBtn.addEventListener("click", () => {
    if (activeTab === "bills") openBillPopup();
    else if (activeTab === "goals") openGoalPopup();
    else if (activeTab === "notes") openNotePopup();
    else if (activeTab === "reminders") openPlanPopup({ forceType: "reminder" });
    else if (activeTab === "future") openPlanPopup({ forceType: "optional", futureDefault: true });
    else openPlanPopup();
  });
}

function wireNav() {
  els.prevMonthBtn.addEventListener("click", () => shiftMonth(-1));
  els.nextMonthBtn.addEventListener("click", () => shiftMonth(1));
}

// Direction of the in-flight month change, consumed by the next
// renderCalendar() call (data loads asynchronously via Firestore listeners,
// so the "slide in" can't just happen synchronously right after this call).
let pendingSlideDir = 0;

function shiftMonth(delta) {
  pendingSlideDir = delta;
  els.calendarGrid.classList.remove("calendar-grid--prev-in", "calendar-grid--next-in", "calendar-grid--prev-out", "calendar-grid--next-out");
  // Force a reflow so re-adding the same class right after a rapid repeat
  // click still restarts the animation instead of being a no-op.
  void els.calendarGrid.offsetWidth;
  els.calendarGrid.classList.add(delta < 0 ? "calendar-grid--prev-out" : "calendar-grid--next-out");

  const [y, m] = selectedMonth.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  selectedMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  updateMonthLabel();
  if (!IS_CONFIG_PLACEHOLDER) loadMonth(); else markDirty(["calendar"]);
}

function updateMonthLabel() {
  const [y, m] = selectedMonth.split("-").map(Number);
  els.monthLabel.textContent = new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function wireModeToggle() {
  els.modeOverlay.addEventListener("click", () => setMode("overlay"));
  els.modePlanning.addEventListener("click", () => setMode("planning"));
}
function setMode(m) {
  mode = m;
  els.modeOverlay.setAttribute("aria-selected", String(mode === "overlay"));
  els.modePlanning.setAttribute("aria-selected", String(mode === "planning"));
  markDirty(["calendar"]);
}

function loadMonth() {
  listenToMonthExpenses(selectedMonth, (rows) => {
    monthExpenses = rows;
    markDirty(["calendar"]);
  });
  listenToMonthPlans(selectedMonth, (rows) => {
    rawMonthPlans = rows;
    monthPlans = filterPlansByOwner(rawMonthPlans);
    markDirty(["calendar"]);
  }, currentUid);
}

// ---------------------------------------------------------------------------
// Budget tab — monthly spend vs a target, plus per-category budgets
// ---------------------------------------------------------------------------

async function loadBudgets() {
  try {
    const cfg = await getAppConfig();
    budgets = cfg.budgets || {};
    categoryBudgets = cfg.categoryBudgets || {};
  } catch (err) {
    console.error("loadBudgets failed:", err);
  }
  markDirty(["budget"]);
}

function loadBudgetMonthExpenses() {
  listenToMonthExpenses(budgetMonth, (rows) => {
    budgetMonthExpenses = rows;
    markDirty(["budget"]);
  });
}

function wireBudgetMonthNav() {
  els.budgetPrevMonthBtn.addEventListener("click", () => shiftBudgetMonth(-1));
  els.budgetNextMonthBtn.addEventListener("click", () => shiftBudgetMonth(1));
  els.budgetBarWrap.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-set-budget]")) return;
    const current = budgets[budgetMonth];
    const value = await promptDialog(
      `Set a spending target for ${monthLabelFor(budgetMonth)}.`,
      { title: "Monthly Budget", placeholder: "e.g. 50000", confirmLabel: "Save Budget" }
    );
    if (value === null) return;
    const amount = Number(value);
    if (!value.trim() || isNaN(amount) || amount < 0) { showToast("Enter a valid amount", "error"); return; }

    const nextBudgets = { ...budgets, [budgetMonth]: amount };
    budgets = nextBudgets; // optimistic
    renderBudgetBar();
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
    try {
      await saveAppConfig({ budgets: nextBudgets });
      showToast("Budget saved", "success");
    } catch (err) {
      console.error(err);
      showToast("Save failed", "error");
    }
  });

  els.categoryBudgetList.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-edit-category-budget]");
    if (!btn) return;
    const category = btn.dataset.editCategoryBudget;
    const monthBudgets = categoryBudgets[budgetMonth] || {};
    const value = await promptDialog(
      `Set a monthly budget for ${category}.`,
      { title: "Category Budget", placeholder: "e.g. 5000", confirmLabel: "Save" }
    );
    if (value === null) return;
    const amount = Number(value);
    if (!value.trim() || isNaN(amount) || amount < 0) { showToast("Enter a valid amount", "error"); return; }

    const nextMonthBudgets = { ...monthBudgets, [category]: amount };
    const nextCategoryBudgets = { ...categoryBudgets, [budgetMonth]: nextMonthBudgets };
    categoryBudgets = nextCategoryBudgets; // optimistic
    renderCategoryBudgets();
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
    try {
      await saveAppConfig({ categoryBudgets: nextCategoryBudgets });
      showToast("Category budget saved", "success");
    } catch (err) {
      console.error(err);
      showToast("Save failed", "error");
    }
  });
}

function shiftBudgetMonth(delta) {
  const [y, m] = budgetMonth.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  budgetMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  updateBudgetMonthLabel();
  if (!IS_CONFIG_PLACEHOLDER) loadBudgetMonthExpenses(); else markDirty(["budget"]);
}

function updateBudgetMonthLabel() {
  els.budgetMonthLabel.textContent = monthLabelFor(budgetMonth);
}

function monthLabelFor(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function renderBudgetBar() {
  const target = budgets[budgetMonth];
  const spent = budgetMonthExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);

  if (!target) {
    els.budgetBarWrap.innerHTML = `
      <div class="budget-bar-empty">
        No budget set for this month. <button type="button" data-set-budget>Set a monthly budget</button>
      </div>
    `;
    return;
  }

  const pct = Math.min(100, Math.round((spent / target) * 100));
  const fillClass = spent > target ? "budget-fill--over" : pct >= 80 ? "budget-fill--warning" : "";
  const remaining = target - spent;

  els.budgetBarWrap.innerHTML = `
    <div class="budget-bar-header">
      <span class="budget-bar-header__label">Monthly Budget</span>
      <span class="budget-bar-header__value">₹${Math.round(spent).toLocaleString("en-IN")} of ₹${Math.round(target).toLocaleString("en-IN")}</span>
    </div>
    <div class="budget-track"><div class="budget-fill ${fillClass}" style="width:${pct}%"></div></div>
    <div class="budget-bar-footer">
      <span style="color:${remaining < 0 ? "var(--accent-danger)" : "var(--text-muted)"}">
        ${remaining < 0 ? `₹${Math.abs(Math.round(remaining)).toLocaleString("en-IN")} over budget` : `₹${Math.round(remaining).toLocaleString("en-IN")} remaining`}
      </span>
      <button type="button" class="btn--icon" data-set-budget style="width:auto;height:auto;padding:var(--space-1) var(--space-2);font-size:var(--fs-micro);font-weight:700;color:var(--accent-primary)">Edit</button>
    </div>
  `;
}

function renderCategoryBudgets() {
  const spentByCategory = new Map();
  for (const e of budgetMonthExpenses) {
    spentByCategory.set(e.category, (spentByCategory.get(e.category) || 0) + (e.amount || 0));
  }
  const monthBudgets = categoryBudgets[budgetMonth] || {};

  const knownKeys = DEFAULT_CATEGORIES.map((c) => c.key);
  const customKeys = [...spentByCategory.keys()].filter((k) => !knownKeys.includes(k));
  const allCategories = [...knownKeys, ...customKeys];

  // Categories with a budget or spend first, then the rest — keeps the
  // list useful without hiding categories that haven't been budgeted yet.
  const rows = allCategories
    .map((category) => ({
      category,
      spent: spentByCategory.get(category) || 0,
      target: monthBudgets[category] || 0
    }))
    .sort((a, b) => (b.target + b.spent) - (a.target + a.spent));

  els.categoryBudgetList.innerHTML = rows.map((row) => {
    if (!row.target) {
      return `
        <div class="category-budget-row">
          <div class="category-budget-row__label">${escapeHtml(row.category)}</div>
          <div class="category-budget-row__empty">
            ${row.spent ? `₹${Math.round(row.spent).toLocaleString("en-IN")} spent · ` : ""}No budget set
          </div>
          <button type="button" class="btn--icon" data-edit-category-budget="${escapeHtml(row.category)}" style="width:auto;height:auto;padding:var(--space-1) var(--space-2);font-size:var(--fs-micro);font-weight:700;color:var(--accent-primary)">Set</button>
        </div>
      `;
    }
    const pct = Math.min(100, Math.round((row.spent / row.target) * 100));
    const fillClass = row.spent > row.target ? "budget-fill--over" : pct >= 80 ? "budget-fill--warning" : "";
    return `
      <div class="category-budget-row">
        <div class="category-budget-row__label">${escapeHtml(row.category)}</div>
        <div class="category-budget-row__track"><div class="budget-fill ${fillClass}" style="width:${pct}%"></div></div>
        <div class="category-budget-row__value numeric">₹${Math.round(row.spent).toLocaleString("en-IN")} / ₹${Math.round(row.target).toLocaleString("en-IN")}</div>
        <button type="button" class="btn--icon" data-edit-category-budget="${escapeHtml(row.category)}" style="width:auto;height:auto;padding:var(--space-1) var(--space-2);font-size:var(--fs-micro);font-weight:700;color:var(--accent-primary)">Edit</button>
      </div>
    `;
  }).join("");
}

// ---------------------------------------------------------------------------
// Calendar rendering (unchanged behavior — Bills/Goals/Notes are excluded
// from calendar dots/day-detail so the existing view keeps working exactly
// as before for mandatory/optional/savings/reminder plans + expenses)
// ---------------------------------------------------------------------------

const CALENDAR_TYPES = new Set(["mandatory", "optional", "savings", "reminder"]);

/** 🟢 low / 🟡 medium / 🔴 high, relative to the month's own busiest spend day. */
function spendLevelFor(amount, maxAmount) {
  if (!maxAmount) return "low";
  const ratio = amount / maxAmount;
  if (ratio > 0.66) return "high";
  if (ratio > 0.33) return "medium";
  return "low";
}

function renderWeekdayRow() {
  els.weekdayRow.innerHTML = WEEKDAYS.map(w => `<div class="calendar-weekday">${w}</div>`).join("");
}

function renderCalendar() {
  const [y, m] = selectedMonth.split("-").map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const startOffset = firstDay.getDay();
  const today = todayStr();

  const expenseByDate = new Map();
  for (const e of monthExpenses) {
    expenseByDate.set(e.date, (expenseByDate.get(e.date) || 0) + e.amount);
  }
  const plansByDate = new Map();
  for (const p of monthPlans) {
    if (!CALENDAR_TYPES.has(p.type)) continue;
    if (!plansByDate.has(p.date)) plansByDate.set(p.date, []);
    plansByDate.get(p.date).push(p);
  }

  // Spend level is relative to this month's own highest single-day spend,
  // so the 🟢/🟡/🔴 tiers stay meaningful whether the household spends
  // hundreds or lakhs a day — a fixed rupee threshold wouldn't.
  const showExpenses = mode === "overlay";
  const maxDailySpend = showExpenses ? Math.max(0, ...expenseByDate.values()) : 0;

  let html = "";
  for (let i = 0; i < startOffset; i++) html += `<div class="calendar-day calendar-day--empty"></div>`;

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const isToday = dateStr === today;
    const isSelected = dateStr === selectedDate;
    const isHoliday = new Date(dateStr + "T00:00:00").getDay() === 0;
    const plans = plansByDate.get(dateStr) || [];
    const expenseTotal = expenseByDate.get(dateStr);

    const classes = ["calendar-day"];
    if (isToday) classes.push("calendar-day--today");
    if (isSelected) classes.push("calendar-day--selected");
    if (isHoliday) classes.push("calendar-day--holiday");

    const dots = plans.slice(0, 4).map(p => `<span class="calendar-day__dot plan-type-dot--${p.type}"></span>`).join("");

    const spendLevel = showExpenses && expenseTotal ? spendLevelFor(expenseTotal, maxDailySpend) : null;
    if (spendLevel) classes.push(`calendar-day--spend-${spendLevel}`);
    const expenseDot = spendLevel ? `<span class="calendar-day__dot spend-dot--${spendLevel}" title="${spendLevel[0].toUpperCase()}${spendLevel.slice(1)} spend"></span>` : "";
    const amountLabel = spendLevel ? `<span class="calendar-day__amount calendar-day__amount--${spendLevel}">₹${Math.round(expenseTotal)}</span>` : "";

    html += `
      <div class="${classes.join(" ")}" data-date="${dateStr}">
        <span class="calendar-day__num">${day}</span>
        ${amountLabel}
        <div class="calendar-day__dots">${dots}${expenseDot}</div>
      </div>
    `;
  }

  els.calendarGrid.innerHTML = html;
  els.calendarGrid.querySelectorAll("[data-date]").forEach(el => {
    el.addEventListener("click", () => {
      selectedDate = el.dataset.date;
      renderCalendar();
      renderDayDetail();
    });
  });

  if (pendingSlideDir !== 0) {
    const dir = pendingSlideDir;
    pendingSlideDir = 0;
    els.calendarGrid.classList.remove("calendar-grid--prev-out", "calendar-grid--next-out");
    els.calendarGrid.classList.add(dir < 0 ? "calendar-grid--prev-in" : "calendar-grid--next-in");
    els.calendarGrid.addEventListener("animationend", () => {
      els.calendarGrid.classList.remove("calendar-grid--prev-in", "calendar-grid--next-in");
    }, { once: true });
  }
}

// ---------------------------------------------------------------------------
// Day detail panel
// ---------------------------------------------------------------------------

function renderDayDetail() {
  els.selectedDateLabel.textContent = new Date(selectedDate + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const dayExpenses = monthExpenses.filter(e => e.date === selectedDate);
  const dayPlans = monthPlans.filter(p => p.date === selectedDate && CALENDAR_TYPES.has(p.type));

  if (dayExpenses.length === 0 && dayPlans.length === 0) {
    els.dayDetailList.innerHTML = `
      <div class="day-detail-empty">
        <div class="day-detail-empty__icon"><span class="material-symbols-rounded">event_available</span></div>
        <p class="day-detail-empty__text">Nothing on this date yet. Tap “+ Add” to plan a bill, goal, or reminder.</p>
      </div>
    `;
    return;
  }

  let html = "";
  dayPlans.forEach(p => {
    html += `
      <div class="plan-row ${p.done ? "is-done" : ""}" data-plan-id="${p.id}">
        <span class="plan-row__badge plan-row__badge--${p.type}">${TYPE_LABELS[p.type]}</span>
        <span class="plan-row__title">${escapeHtml(p.title)}</span>
        ${p.amount ? `<span class="plan-row__amount numeric">₹${Math.round(p.amount).toLocaleString("en-IN")}</span>` : ""}
        <button class="btn--icon" data-toggle-done style="width:32px;height:32px;font-size:0.85rem">${p.done ? "↺" : "✓"}</button>
        <button class="btn--icon" data-edit-plan style="width:32px;height:32px;font-size:0.85rem">✎</button>
        <button class="btn--icon" data-delete-plan style="width:32px;height:32px;font-size:0.85rem">✕</button>
      </div>
    `;
  });
  dayExpenses.forEach(e => {
    html += `
      <div class="plan-row">
        <span class="plan-row__badge plan-row__badge--optional" style="background:rgba(108,92,231,0.12);color:var(--accent-primary)">Expense</span>
        <span class="plan-row__title">${escapeHtml(e.category)}${e.note ? " · " + escapeHtml(e.note) : ""}</span>
        <span class="plan-row__amount numeric">₹${Math.round(e.amount).toLocaleString("en-IN")}</span>
      </div>
    `;
  });

  els.dayDetailList.innerHTML = html;
  wirePlanRowActions(els.dayDetailList, dayPlans);
}

/** Shared wiring for toggle-done / edit / delete buttons on a list of plan-rows. */
function wirePlanRowActions(container, plansForLookup) {
  container.querySelectorAll("[data-toggle-done]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const row = e.target.closest("[data-plan-id]");
      const plan = plansForLookup.find(p => p.id === row.dataset.planId);
      if (!plan) return;
      await togglePlanDone(plan.id, !plan.done);
    });
  });
  container.querySelectorAll("[data-edit-plan]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const row = e.target.closest("[data-plan-id]");
      const plan = plansForLookup.find(p => p.id === row.dataset.planId);
      if (plan) openPlanPopup(plan);
    });
  });
  container.querySelectorAll("[data-delete-plan]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const row = e.target.closest("[data-plan-id]");
      const ok = await confirmDialog("This plan will be permanently removed.", {
        title: "Delete this plan?",
        tone: "danger",
        confirmLabel: "Delete"
      });
      if (!ok) return;
      await deletePlan(row.dataset.planId);
      showToast("Plan deleted", "info");
    });
  });
}

// ---------------------------------------------------------------------------
// Add / edit plan popup (Calendar + Future + Reminders tabs)
// ---------------------------------------------------------------------------

function wirePlanPopup() {
  els.cancelPlanBtn.addEventListener("click", closePlanPopup);

  els.typeSelectRow.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      selectedType = btn.dataset.type;
      els.typeSelectRow.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
    });
  });

  els.savePlanBtn.addEventListener("click", async () => {
    const title = els.planTitle.value.trim();
    const date = els.planDate.value;
    if (!title) { showToast("Enter a title", "error"); return; }
    if (!date) { showToast("Choose Date", "error"); return; }

    els.savePlanBtn.disabled = true;
    try {
      if (IS_CONFIG_PLACEHOLDER) throw new Error("placeholder");
      const payload = { date, type: selectedType, title, amount: els.planAmount.value, note: els.planNote.value.trim(), createdBy: currentUid };
      if (editingPlanId) {
        await updatePlan(editingPlanId, payload);
        showToast("Plan Updated", "success");
      } else {
        await createPlan(payload);
        showToast("Plan Added", "success");
      }
      closePlanPopup();
    } catch (err) {
      console.error(err);
      showToast(IS_CONFIG_PLACEHOLDER ? "Can't save — Firebase not configured" : "Save failed", "error");
    } finally {
      els.savePlanBtn.disabled = false;
    }
  });
}

/**
 * Opens the plan popup either to edit an existing plan (pass the plan
 * object, which has an `id`) or to add a new one (pass options like
 * { forceType, futureDefault }, or nothing for the Calendar tab default).
 */
function openPlanPopup(arg = {}) {
  if (arg.id) {
    editingPlanId = arg.id;
    els.planPopupTitle.textContent = "Edit Plan";
    els.planTitle.value = arg.title || "";
    els.planDate.value = arg.date;
    els.planDate.dispatchEvent(new Event("change", { bubbles: true }));
    els.planAmount.value = arg.amount ?? "";
    els.planNote.value = arg.note || "";
    selectedType = arg.type;
  } else {
    editingPlanId = null;
    els.planPopupTitle.textContent = "Add Plan";
    els.planTitle.value = "";
    els.planDate.value = arg.futureDefault ? addDaysStr(7) : selectedDate;
    els.planDate.dispatchEvent(new Event("change", { bubbles: true }));
    els.planAmount.value = "";
    els.planNote.value = "";
    selectedType = arg.forceType || "mandatory";
  }
  els.typeSelectRow.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.type === selectedType ? "true" : "false"));
  els.planOverlay.classList.add("popupOpen");
}

function closePlanPopup() {
  els.planOverlay.classList.remove("popupOpen");
}

// ---------------------------------------------------------------------------
// Bills Manager
// ---------------------------------------------------------------------------

function billStatus(bill) {
  const thisMonth = todayYyyyMm();
  const paid = (bill.paidMonths || []).includes(thisMonth);
  if (paid) return "paid";
  const todayDay = new Date().getDate();
  if (Number(bill.dueDay) < todayDay) return "overdue";
  return "unpaid";
}

function renderBills() {
  const bills = allPlans.filter(p => p.type === "bill").sort((a, b) => (a.dueDay || 0) - (b.dueDay || 0));

  const total = bills.reduce((s, b) => s + (b.amount || 0), 0);
  const paidTotal = bills.filter(b => billStatus(b) === "paid").reduce((s, b) => s + (b.amount || 0), 0);
  const overdueCount = bills.filter(b => billStatus(b) === "overdue").length;

  els.billsSummary.innerHTML = `
    <div class="stat-card stat-card--accent-primary">
      <div class="stat-card__icon"><span class="material-symbols-rounded">receipt_long</span></div>
      <div class="stat-card__label">Total Monthly Bills</div>
      <div class="stat-card__value numeric">₹${Math.round(total).toLocaleString("en-IN")}</div>
    </div>
    <div class="stat-card stat-card--accent-success">
      <div class="stat-card__icon"><span class="material-symbols-rounded">check_circle</span></div>
      <div class="stat-card__label">Paid</div>
      <div class="stat-card__value numeric" style="color:var(--accent-success)">₹${Math.round(paidTotal).toLocaleString("en-IN")}</div>
    </div>
    <div class="stat-card stat-card--accent-warning">
      <div class="stat-card__icon"><span class="material-symbols-rounded">hourglass_top</span></div>
      <div class="stat-card__label">Unpaid</div>
      <div class="stat-card__value numeric" style="color:var(--accent-warning)">₹${Math.round(total - paidTotal).toLocaleString("en-IN")}</div>
    </div>
    <div class="stat-card stat-card--accent-danger">
      <div class="stat-card__icon"><span class="material-symbols-rounded">error</span></div>
      <div class="stat-card__label">Overdue</div>
      <div class="stat-card__value" style="color:var(--accent-danger)">${overdueCount}</div>
    </div>
  `;

  els.billsEmptyHint.hidden = bills.length > 0;

  els.billList.innerHTML = bills.map(b => {
    const status = billStatus(b);
    const statusLabel = status === "paid" ? "Paid" : status === "overdue" ? "Overdue" : "Unpaid";
    return `
      <div class="bill-row bill-row--${status}" data-bill-id="${b.id}">
        <div class="bill-row__due" title="Due day of month">${b.dueDay}</div>
        <div class="bill-row__body">
          <div class="bill-row__title">${escapeHtml(b.title)}</div>
          ${b.note ? `<div class="bill-row__note">${escapeHtml(b.note)}</div>` : ""}
        </div>
        <div class="bill-row__amount numeric">₹${Math.round(b.amount || 0).toLocaleString("en-IN")}</div>
        <span class="bill-status-badge bill-status-badge--${status}">${statusLabel}</span>
        <button class="btn--icon" data-toggle-paid style="width:32px;height:32px;font-size:0.85rem" title="Toggle paid">${status === "paid" ? "↺" : "✓"}</button>
        <button class="btn--icon" data-edit-bill style="width:32px;height:32px;font-size:0.85rem">✎</button>
        <button class="btn--icon" data-delete-bill style="width:32px;height:32px;font-size:0.85rem">✕</button>
      </div>
    `;
  }).join("");

  els.billList.querySelectorAll("[data-toggle-paid]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const row = e.target.closest("[data-bill-id]");
      const bill = bills.find(b => b.id === row.dataset.billId);
      if (!bill) return;
      const thisMonth = todayYyyyMm();
      const paidMonths = bill.paidMonths || [];
      const isPaid = paidMonths.includes(thisMonth);
      const next = isPaid ? paidMonths.filter(mo => mo !== thisMonth) : [...paidMonths, thisMonth];
      try {
        await updatePlan(bill.id, { paidMonths: next });
        showToast(isPaid ? "Marked unpaid" : "Marked paid", "success");
      } catch (err) {
        console.error(err);
        showToast("Update failed", "error");
      }
    });
  });
  els.billList.querySelectorAll("[data-edit-bill]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const row = e.target.closest("[data-bill-id]");
      const bill = bills.find(b => b.id === row.dataset.billId);
      if (bill) openBillPopup(bill);
    });
  });
  els.billList.querySelectorAll("[data-delete-bill]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const row = e.target.closest("[data-bill-id]");
      const ok = await confirmDialog("This recurring bill will be permanently removed.", { title: "Delete this bill?", tone: "danger", confirmLabel: "Delete" });
      if (!ok) return;
      await deletePlan(row.dataset.billId);
      showToast("Bill deleted", "info");
    });
  });
}

function wireBillPopup() {
  els.emptyStateAddBillBtn.addEventListener("click", () => openBillPopup());
  els.quickBillTemplates.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-bill]");
    if (!btn) return;
    openBillPopup();
    els.billTitle.value = btn.dataset.quickBill;
  });
  els.cancelBillBtn.addEventListener("click", () => els.billOverlay.classList.remove("popupOpen"));
  els.saveBillBtn.addEventListener("click", async () => {
    const title = els.billTitle.value.trim();
    const amount = Number(els.billAmount.value);
    const dueDay = Number(els.billDueDay.value);
    const note = els.billNote.value.trim();

    if (!title) { showToast("Enter a bill name", "error"); return; }
    if (!amount || amount <= 0) { showToast("Enter a valid amount", "error"); return; }
    if (!dueDay || dueDay < 1 || dueDay > 31) { showToast("Due day must be 1–31", "error"); return; }

    els.saveBillBtn.disabled = true;
    try {
      if (IS_CONFIG_PLACEHOLDER) throw new Error("placeholder");
      if (editingBillId) {
        await updatePlan(editingBillId, { title, amount, dueDay, note });
        showToast("Bill Updated", "success");
      } else {
        await createPlan({ date: todayStr(), type: "bill", title, amount, note, dueDay, paidMonths: [], createdBy: currentUid });
        showToast("Bill Added", "success");
      }
      els.billOverlay.classList.remove("popupOpen");
    } catch (err) {
      console.error(err);
      showToast(IS_CONFIG_PLACEHOLDER ? "Can't save — Firebase not configured" : "Save failed", "error");
    } finally {
      els.saveBillBtn.disabled = false;
    }
  });
}

function openBillPopup(bill = null) {
  editingBillId = bill ? bill.id : null;
  els.billPopupTitle.textContent = bill ? "Edit Bill" : "Add Bill";
  els.billTitle.value = bill ? bill.title : "";
  els.billAmount.value = bill ? bill.amount : "";
  els.billDueDay.value = bill ? bill.dueDay : "";
  els.billNote.value = bill ? (bill.note || "") : "";
  els.billOverlay.classList.add("popupOpen");
}

// ---------------------------------------------------------------------------
// Financial Goals
// ---------------------------------------------------------------------------

function renderGoals() {
  const goals = allPlans.filter(p => p.type === "goal");
  els.goalsEmptyHint.hidden = goals.length > 0;

  els.goalGrid.innerHTML = goals.map(g => {
    const target = Number(g.target) || 0;
    const current = Number(g.current) || 0;
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;
    const complete = pct >= 100;
    const remaining = Math.max(0, target - current);
    const daysLeft = g.date ? daysUntil(g.date) : null;
    return `
      <div class="goal-card ${complete ? "goal-card--complete" : ""}" data-goal-id="${g.id}">
        <div class="goal-card__top">
          <div class="goal-ring" style="--pct:${pct}">
            <span class="goal-ring__pct">${pct}%</span>
          </div>
          <div class="goal-card__info">
            <div class="goal-card__header">
              <span class="goal-card__title">${escapeHtml(g.title)}</span>
              <div class="goal-card__actions">
                <button class="btn--icon" data-edit-goal style="width:32px;height:32px;font-size:0.85rem">✎</button>
                <button class="btn--icon" data-delete-goal style="width:32px;height:32px;font-size:0.85rem">✕</button>
              </div>
            </div>
            <div class="goal-card__amounts">
              <span class="goal-card__current numeric">₹${Math.round(current).toLocaleString("en-IN")}</span>
              <span class="goal-card__target numeric"> of ₹${Math.round(target).toLocaleString("en-IN")}</span>
            </div>
          </div>
        </div>
        <div class="goal-progress-track"><div class="goal-progress-fill" style="width:${pct}%"></div></div>
        <div class="goal-card__footer">
          <span class="goal-card__remaining">${complete ? "Goal reached 🎉" : `₹${Math.round(remaining).toLocaleString("en-IN")} to go`}</span>
          ${daysLeft !== null ? `<span class="goal-card__days">${daysLeft >= 0 ? `${daysLeft} days left` : "Past target"}</span>` : ""}
        </div>
        ${g.date ? `<div class="goal-card__deadline">Target date: ${new Date(g.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</div>` : ""}
        ${g.note ? `<div class="goal-card__note">${escapeHtml(g.note)}</div>` : ""}
      </div>
    `;
  }).join("");

  els.goalGrid.querySelectorAll("[data-edit-goal]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const card = e.target.closest("[data-goal-id]");
      const goal = goals.find(g => g.id === card.dataset.goalId);
      if (goal) openGoalPopup(goal);
    });
  });
  els.goalGrid.querySelectorAll("[data-delete-goal]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const card = e.target.closest("[data-goal-id]");
      const ok = await confirmDialog("This savings goal will be permanently removed.", { title: "Delete this goal?", tone: "danger", confirmLabel: "Delete" });
      if (!ok) return;
      await deletePlan(card.dataset.goalId);
      showToast("Goal deleted", "info");
    });
  });
}

function wireGoalPopup() {
  els.cancelGoalBtn.addEventListener("click", () => els.goalOverlay.classList.remove("popupOpen"));
  els.saveGoalBtn.addEventListener("click", async () => {
    const title = els.goalTitle.value.trim();
    const target = Number(els.goalTarget.value);
    const current = els.goalCurrent.value === "" ? 0 : Number(els.goalCurrent.value);
    const deadline = els.goalDeadline.value || "";
    const note = els.goalNote.value.trim();

    if (!title) { showToast("Enter a goal name", "error"); return; }
    if (!target || target <= 0) { showToast("Enter a valid target amount", "error"); return; }
    if (current < 0) { showToast("Current amount can't be negative", "error"); return; }

    els.saveGoalBtn.disabled = true;
    try {
      if (IS_CONFIG_PLACEHOLDER) throw new Error("placeholder");
      if (editingGoalId) {
        await updatePlan(editingGoalId, { title, target, current, date: deadline, note });
        showToast("Goal Updated", "success");
      } else {
        await createPlan({ date: deadline || todayStr(), type: "goal", title, note, target, current, createdBy: currentUid });
        showToast("Goal Added", "success");
      }
      els.goalOverlay.classList.remove("popupOpen");
    } catch (err) {
      console.error(err);
      showToast(IS_CONFIG_PLACEHOLDER ? "Can't save — Firebase not configured" : "Save failed", "error");
    } finally {
      els.saveGoalBtn.disabled = false;
    }
  });
}

function openGoalPopup(goal = null) {
  editingGoalId = goal ? goal.id : null;
  els.goalPopupTitle.textContent = goal ? "Edit Goal" : "Add Goal";
  els.goalTitle.value = goal ? goal.title : "";
  els.goalTarget.value = goal ? goal.target : "";
  els.goalCurrent.value = goal ? goal.current : "";
  els.goalDeadline.value = goal && goal.date ? goal.date : "";
  els.goalDeadline.dispatchEvent(new Event("change", { bubbles: true }));
  els.goalNote.value = goal ? (goal.note || "") : "";
  els.goalOverlay.classList.add("popupOpen");
}

// ---------------------------------------------------------------------------
// Future Expenses — a derived view over mandatory/optional plans dated
// today or later. Adding here creates the same kind of record the
// Calendar tab uses, so it shows up in both places automatically.
// ---------------------------------------------------------------------------

function renderFuture() {
  const today = todayStr();
  const upcoming = allPlans
    .filter(p => (p.type === "mandatory" || p.type === "optional") && p.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  els.futureEmptyHint.hidden = upcoming.length > 0;

  const byMonth = new Map();
  for (const p of upcoming) {
    const key = p.date.slice(0, 7);
    byMonth.set(key, (byMonth.get(key) || 0) + (p.amount || 0));
  }
  const monthKeys = [...byMonth.keys()].sort();

  if (monthKeys.length === 0) {
    els.futureProjectionCard.innerHTML = `<h3 style="margin-bottom:var(--space-2)">Monthly Projection</h3><p style="color:var(--text-muted);font-size:var(--fs-caption)">No future expenses planned yet.</p>`;
  } else {
    const totalAmount = [...byMonth.values()].reduce((a, b) => a + b, 0);
    const maxAmount = Math.max(...byMonth.values());
    const currentMonthKey = today.slice(0, 7);
    els.futureProjectionCard.innerHTML = `
      <h3 style="margin-bottom:var(--space-3)">Monthly Projection</h3>
      <div class="projection-summary">
        <div class="projection-summary__stat">
          <span class="projection-summary__stat-value numeric">₹${Math.round(totalAmount).toLocaleString("en-IN")}</span>
          <span class="projection-summary__stat-label">Total upcoming</span>
        </div>
        <div class="projection-summary__stat">
          <span class="projection-summary__stat-value numeric">${upcoming.length}</span>
          <span class="projection-summary__stat-label">Planned items</span>
        </div>
        <div class="projection-summary__stat">
          <span class="projection-summary__stat-value numeric">${monthKeys.length}</span>
          <span class="projection-summary__stat-label">Months ahead</span>
        </div>
      </div>
      <div class="projection-row-list">
        ${monthKeys.map(k => {
          const amt = byMonth.get(k);
          const pct = maxAmount > 0 ? Math.round((amt / maxAmount) * 100) : 0;
          const isCurrent = k === currentMonthKey;
          return `
          <div class="projection-row${isCurrent ? " projection-row--current" : ""}">
            <div class="projection-row__top">
              <span>${monthLabelFor(k)}${isCurrent ? `<span class="projection-row__badge">This month</span>` : ""}</span>
              <span class="numeric">₹${Math.round(amt).toLocaleString("en-IN")}</span>
            </div>
            <div class="projection-row__bar-track"><div class="projection-row__bar-fill" style="width:${pct}%"></div></div>
          </div>
        `;
        }).join("")}
      </div>
    `;
  }

  els.futureTimelineList.innerHTML = upcoming.map(p => {
    const d = new Date(p.date + "T00:00:00");
    const dLeft = daysUntil(p.date);
    const status = dLeft <= 0 ? "Today" : dLeft === 1 ? "Tomorrow" : `In ${dLeft} days`;
    const icon = p.type === "mandatory" ? "payments" : "shopping_bag";
    return `
    <div class="tl-item plan-row" data-plan-id="${p.id}">
      <div class="tl-item__date">
        <span class="tl-item__date-day">${d.getDate()}</span>
        <span class="tl-item__date-mon">${d.toLocaleDateString("en-IN", { month: "short" })}</span>
      </div>
      <div class="tl-item__icon tl-item__icon--${p.type}"><span class="material-symbols-rounded">${icon}</span></div>
      <div class="tl-item__body">
        <div class="tl-item__title">${escapeHtml(p.title)}</div>
        <div class="tl-item__status">${TYPE_LABELS[p.type]} · ${status}</div>
      </div>
      ${p.amount ? `<span class="tl-item__amount numeric">₹${Math.round(p.amount).toLocaleString("en-IN")}</span>` : ""}
      <div class="tl-item__actions">
        <button class="btn--icon" data-edit-plan style="width:32px;height:32px;font-size:0.85rem">✎</button>
        <button class="btn--icon" data-delete-plan style="width:32px;height:32px;font-size:0.85rem">✕</button>
      </div>
    </div>
  `;
  }).join("");

  els.futureTimelineList.querySelectorAll("[data-edit-plan]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const row = e.target.closest("[data-plan-id]");
      const plan = upcoming.find(p => p.id === row.dataset.planId);
      if (plan) openPlanPopup(plan);
    });
  });
  els.futureTimelineList.querySelectorAll("[data-delete-plan]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const row = e.target.closest("[data-plan-id]");
      const ok = await confirmDialog("This planned expense will be permanently removed.", { title: "Delete this plan?", tone: "danger", confirmLabel: "Delete" });
      if (!ok) return;
      await deletePlan(row.dataset.planId);
      showToast("Plan deleted", "info");
    });
  });
}

// ---------------------------------------------------------------------------
// Reminders — overdue / upcoming / completed, across all months
// ---------------------------------------------------------------------------

function wireReminderCollapsible() {
  const trigger = els.reminderDoneCollapsible.querySelector(".collapsible__header");
  trigger.addEventListener("click", () => els.reminderDoneCollapsible.classList.toggle("is-open"));
}

function renderReminders() {
  const today = todayStr();
  const reminders = allPlans.filter(p => p.type === "reminder");

  const overdue = reminders.filter(p => !p.done && p.date < today).sort((a, b) => a.date.localeCompare(b.date));
  const upcoming = reminders.filter(p => !p.done && p.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const done = reminders.filter(p => p.done).sort((a, b) => b.date.localeCompare(a.date));

  els.reminderOverdueEmpty.hidden = overdue.length > 0;
  els.reminderUpcomingEmpty.hidden = upcoming.length > 0;

  els.reminderOverdueList.innerHTML = renderReminderRows(overdue);
  els.reminderUpcomingList.innerHTML = renderReminderRows(upcoming);
  els.reminderDoneList.innerHTML = renderReminderRows(done);

  wirePlanRowActions(els.reminderOverdueList, overdue);
  wirePlanRowActions(els.reminderUpcomingList, upcoming);
  wirePlanRowActions(els.reminderDoneList, done);
}

function renderReminderRows(rows) {
  return rows.map(p => `
    <div class="plan-row ${p.done ? "is-done" : ""}" data-plan-id="${p.id}">
      <span class="plan-row__badge plan-row__badge--reminder">${new Date(p.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
      <span class="plan-row__title">${escapeHtml(p.title)}</span>
      <button class="btn--icon" data-toggle-done style="width:32px;height:32px;font-size:0.85rem">${p.done ? "↺" : "✓"}</button>
      <button class="btn--icon" data-edit-plan style="width:32px;height:32px;font-size:0.85rem">✎</button>
      <button class="btn--icon" data-delete-plan style="width:32px;height:32px;font-size:0.85rem">✕</button>
    </div>
  `).join("");
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

function wireNoteSearch() {
  els.noteSearchInput.addEventListener("input", () => {
    noteQuery = els.noteSearchInput.value.trim().toLowerCase();
    renderNotes();
  });
}

function renderNotes() {
  let notes = allPlans.filter(p => p.type === "note");
  if (noteQuery) {
    notes = notes.filter(n =>
      (n.title || "").toLowerCase().includes(noteQuery) ||
      (n.content || "").toLowerCase().includes(noteQuery)
    );
  }

  els.notesEmptyHint.hidden = notes.length > 0 || noteQuery !== "";
  if (notes.length === 0 && noteQuery) {
    els.noteGrid.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No notes match “${escapeHtml(noteQuery)}”.</p>`;
    return;
  }

  els.noteGrid.innerHTML = notes.map(n => {
    const content = n.content || "";
    const preview = content.length > 160 ? content.slice(0, 160) + "…" : content;
    return `
      <div class="note-card" data-note-id="${n.id}">
        <div class="note-card__header">
          <span class="note-card__title">${escapeHtml(n.title)}</span>
          <div class="note-card__actions">
            <button class="btn--icon" data-edit-note style="width:32px;height:32px;font-size:0.85rem">✎</button>
            <button class="btn--icon" data-delete-note style="width:32px;height:32px;font-size:0.85rem">✕</button>
          </div>
        </div>
        <p class="note-card__body">${escapeHtml(preview)}</p>
      </div>
    `;
  }).join("");

  els.noteGrid.querySelectorAll("[data-edit-note]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const card = e.target.closest("[data-note-id]");
      const note = notes.find(n => n.id === card.dataset.noteId);
      if (note) openNotePopup(note);
    });
  });
  els.noteGrid.querySelectorAll("[data-delete-note]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      const card = e.target.closest("[data-note-id]");
      const ok = await confirmDialog("This note will be permanently removed.", { title: "Delete this note?", tone: "danger", confirmLabel: "Delete" });
      if (!ok) return;
      await deletePlan(card.dataset.noteId);
      showToast("Note deleted", "info");
    });
  });
}

function wireNotePopup() {
  els.cancelNoteBtn.addEventListener("click", () => els.noteOverlay.classList.remove("popupOpen"));
  els.saveNoteBtn.addEventListener("click", async () => {
    const title = els.noteTitle.value.trim();
    const content = els.noteContent.value.trim();
    if (!title) { showToast("Enter a title", "error"); return; }

    els.saveNoteBtn.disabled = true;
    try {
      if (IS_CONFIG_PLACEHOLDER) throw new Error("placeholder");
      if (editingNoteId) {
        await updatePlan(editingNoteId, { title, content });
        showToast("Note Updated", "success");
      } else {
        await createPlan({ date: todayStr(), type: "note", title, note: "", content, createdBy: currentUid });
        showToast("Note Added", "success");
      }
      els.noteOverlay.classList.remove("popupOpen");
    } catch (err) {
      console.error(err);
      showToast(IS_CONFIG_PLACEHOLDER ? "Can't save — Firebase not configured" : "Save failed", "error");
    } finally {
      els.saveNoteBtn.disabled = false;
    }
  });
}

function openNotePopup(note = null) {
  editingNoteId = note ? note.id : null;
  els.notePopupTitle.textContent = note ? "Edit Note" : "Add Note";
  els.noteTitle.value = note ? note.title : "";
  els.noteContent.value = note ? (note.content || "") : "";
  els.noteOverlay.classList.add("popupOpen");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function daysUntil(dateStr) {
  const target = new Date(dateStr + "T00:00:00");
  const today = new Date(todayStr() + "T00:00:00");
  return Math.round((target - today) / 86400000);
}
function todayStr() { return new Date().toISOString().slice(0, 10); }
function todayYyyyMm() { return new Date().toISOString().slice(0, 7); }
function addDaysStr(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}