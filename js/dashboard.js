import { onAuthChange } from "./auth/auth.js";
import "./components/select-enhance.js";
import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { initNav } from "./components/nav.js";
import { initDatePicker } from "./components/datepicker.js";
import { listenToMonthExpenses, getExpensesForMonthOnce, updateExpense, getMonthsWithExpenseData } from "./firebase/firestore.js";
import { computeDashboardMetrics, getMonthsWithLedgerData } from "./firebase/firestore-dashboard.js";
import { listenToAllPlans } from "./firebase/firestore-plans.js";
import { buildInsightCards, highLow, groupByDate, groupByCategory } from "./insights.js";
import { DEFAULT_CATEGORIES } from "./categories.js";

const els = {
  monthLabel: document.getElementById("monthLabel"),
  prevMonthBtn: document.getElementById("prevMonthBtn"),
  nextMonthBtn: document.getElementById("nextMonthBtn"),
  clearMonthBtn: document.getElementById("clearMonthBtn"),
  statGrid: document.getElementById("statGrid"),
  topCategoriesList: document.getElementById("topCategoriesList"),
  searchInput: document.getElementById("searchInput"),
  searchSuggestions: document.getElementById("searchSuggestions"),
  toggleDateWise: document.getElementById("toggleDateWise"),
  toggleCategoryWise: document.getElementById("toggleCategoryWise"),
  summaryToggleRow: document.getElementById("summaryToggleRow"),
  segmentIndicator: document.getElementById("segmentIndicator"),
  dateRangeSelect: document.getElementById("dateRangeSelect"),
  dateRangeCustom: document.getElementById("dateRangeCustom"),
  dateRangeStart: document.getElementById("dateRangeStart"),
  dateRangeEnd: document.getElementById("dateRangeEnd"),
  filterToggleBtn: document.getElementById("filterToggleBtn"),
  filterResetBtn: document.getElementById("filterResetBtn"),
  filterToggleLabel: document.getElementById("filterToggleLabel"),
  filterToggleDot: document.getElementById("filterToggleDot"),
  filterPanel: document.getElementById("filterPanel"),
  dateRangeChips: document.getElementById("dateRangeChips"),
  searchAnalyticsPanel: document.getElementById("searchAnalyticsPanel"),
  timelineView: document.getElementById("timelineView"),
  categoryView: document.getElementById("categoryView"),
  summaryHeroCard: document.getElementById("summaryHeroCard"),
  summaryListContainer: document.getElementById("summaryListContainer"),
  summaryInsightsPanel: document.getElementById("summaryInsightsPanel"),
  categoryChipsRow: document.getElementById("categoryChipsRow"),
  categoryHeroCard: document.getElementById("categoryHeroCard"),
  categoryTrendCard: document.getElementById("categoryTrendCard"),
  categoryRecentTitle: document.getElementById("categoryRecentTitle"),
  categoryRecentList: document.getElementById("categoryRecentList"),
  categoryInsightsPanel: document.getElementById("categoryInsightsPanel"),
  insightGrid: document.getElementById("insightGrid"),
  todaysSnapshotGrid: document.getElementById("todaysSnapshotGrid"),
  cashHealthBody: document.getElementById("cashHealthBody"),
  dashPlanningRow: document.getElementById("dashPlanningRow"),
  goalProgressCard: document.getElementById("goalProgressCard"),
  goalProgressList: document.getElementById("goalProgressList"),
  upcomingBillsCard: document.getElementById("upcomingBillsCard"),
  upcomingBillsList: document.getElementById("upcomingBillsList"),
  statGridWrap: document.getElementById("statGrid"),
  chartGrid: document.querySelector(".chart-grid"),

  ownerFilter: document.getElementById("ownerFilter"),
  ignoreFixedToggle: document.getElementById("ignoreFixedToggle"),

  editOverlay: document.getElementById("editExpenseOverlay"),
  editAmount: document.getElementById("editExpAmount"),
  editCategory: document.getElementById("editExpCategory"),
  editNote: document.getElementById("editExpNote"),
  cancelEditBtn: document.getElementById("cancelEditExpBtn"),
  saveEditBtn: document.getElementById("saveEditExpBtn"),

  categoryDetailOverlay: document.getElementById("categoryDetailOverlay"),
  categoryDetailContent: document.getElementById("categoryDetailContent"),
  closeCategoryDetailBtn: document.getElementById("closeCategoryDetailBtn")
};

const currentRealMonth = todayYyyyMm(); // never navigable past this — future months live only in Future Planning
let selectedMonth = currentRealMonth;
let currentExpenses = [];
let previousExpenses = [];
// Raw (owner-filtered, but not yet category-filtered) rows — kept separately
// so toggling "Ignore Rent/Wifi" can re-derive currentExpenses/previousExpenses
// instantly without a new Firestore read.
let rawCurrentRows = [];
let rawPreviousRows = [];
let ignoreFixedExpenses = localStorage.getItem("financeos_ignoreFixed") === "1";
let charts = {};

/** Destroys and forgets any cached Chart.js instance for this canvas id.
 * Required before rebuilding any container via innerHTML that recreates a
 * <canvas> element (Category Detail popup, Search dashboard) — otherwise
 * `charts[id]` keeps pointing at the OLD, now-detached canvas, and
 * drawChart()/drawDoughnut()'s "update existing chart in place" fast path
 * silently redraws onto that detached canvas instead of the new one,
 * which is exactly why "Monthly Trend opens only once" / a second click
 * did nothing. Canvases that are NOT recreated (the persistent Timeline /
 * Category Analytics workspace) don't need this — their charts really can
 * be updated in place. */
function destroyChart(id) {
  charts[id]?.destroy();
  delete charts[id];
}
let summaryMode = "date"; // "date" | "category"
// Wallet Allocation (Funds card) Eye toggle — persisted in localStorage so
// the hidden/shown state survives a full page reload, not just in-session
// navigation. Caches the last allocation object too, so the toggle can
// instantly re-render the legend/chart without waiting on a new fetch.
let walletValuesHidden = localStorage.getItem("financeos_walletHidden") === "1";
let lastWalletAllocation = null;
let dateRangeMode = "month"; // "month" | "today" | "yesterday" | "7d" | "30d" | "thisMonth" | "lastMonth" | "custom"
let customRangeStart = "";
let customRangeEnd = "";
let editingExpenseId = null;
let unsubscribeMonth = null;
let loadSeq = 0; // guards against a stale/late snapshot callback overwriting a newer month's view
let availableMonths = [currentRealMonth]; // sorted "YYYY-MM" list; populated from real data on load
let lastMonthNetProfit = null;
let lastMonthLabel = '';
// ---- Expense Summary (Timeline / Category Analytics) state ----
let expandedDate = null; // which single Daily Timeline day-card is expanded — opening another closes the previous one
let selectedAnalyticsCategory = null; // active chip in Category Analytics
let latestLedgerRange = []; // m.ledgerRange, cached so the Daily Timeline can show each expanded day's Opening/Closing Balance without a second fetch
let latestOpeningBalance = 0; // m.openingBalance, the balance immediately before latestLedgerRange[0]
let allPlans = []; // every plan doc (bills/goals/reminders/etc.) — Section 8's Goal Progress + Upcoming Bills read from this
const originalChartGridHtml = els.chartGrid ? els.chartGrid.innerHTML : "";

// ---- Per-user separation ----
// Dashboard is Admin-only (Wife's login never routes here). Defaults to
// "My Expenses"; only two accounts exist, so "Wife Expenses" is simply
// "everything not created by me". Ledger-based balances stay shared
// household figures — only expense-derived totals/charts/summary respect
// this filter, per spec.
let currentUid = null;
let dashboardLoadedForUid = null; // last uid the initial load already ran for — blocks duplicate onAuthStateChanged fires
let ownerFilter = "mine"; // "mine" | "wife" | "all"

// Must be declared before init() runs — init() is invoked eagerly at module
// load (see the bottom of this block) and calls wireDateRange() ->
// syncFilterToolbarUI() synchronously during that same call, which reads
// this constant immediately. Declaring it later in the file (as a `const`,
// after init()'s own call site) put it in the temporal dead zone at the
// moment init() actually ran, throwing "Cannot access 'DATE_RANGE_LABELS'
// before initialization" on every single page load — before onAuthChange()
// ever got registered, so no data ever loaded and the skeleton never
// cleared. That's the root cause fixed here; see REGRESSION_REPORT.md.
const DATE_RANGE_LABELS = {
  month: "Selected Month", today: "Today", yesterday: "Yesterday",
  "7d": "Last 7 Days", "30d": "Last 30 Days", thisMonth: "This Month",
  lastMonth: "Last Month", custom: "Custom Range"
};
function filterByOwner(rows) {
  // Excel-imported rows are tagged createdBy:"import" (Admin-only feature,
  // see excel.js) rather than a uid — treat those as Admin's own so they
  // never leak into the "Wife Expenses" view.
  if (ownerFilter === "wife") return rows.filter(r => r.createdBy !== currentUid && r.createdBy !== "import");
  if (ownerFilter === "all") return rows;
  return rows.filter(r => r.createdBy === currentUid || r.createdBy === "import"); // "mine" (default)
}

// "Ignore Rent/Wifi" toggle — purely a client-side display filter over rows
// already fetched; excluded categories never leave the browser and nothing
// is written back, so this never touches Firestore data or other pages.
function isFixedCategory(category) {
  const c = (category || "").toLowerCase();
  return c.includes("rent") || c.includes("internet") || c.includes("wifi") || c.includes("wi-fi");
}
function applyFixedFilter(rows) {
  return ignoreFixedExpenses ? rows.filter(r => !isFixedCategory(r.category)) : rows;
}

// Ledger figures (Opening/Closing Balance, Flow, Profit, Ledger Growth,
// Current Allocation) are shared household numbers, not owner-specific —
// they only make sense when viewing "My Expenses". For "Wife Expenses" and
// "All Expenses" the Dashboard becomes expense-only, per spec.
function showLedgerWidgets() {
  return ownerFilter === "mine";
}

init();

function init() {
  initNav("dashboard");

  fillGreeting();
  updateMonthLabel();

  wireMonthNav();
  wireSummaryCollapsible();
  wireSummaryToggle();
  wireSearch();
  wireEditPopup();
  wireIgnoreFixedToggle();
  wireDateRange();
  wireCategoryDetailOverlay();
  wireWalletVisibilityToggle();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast(
      "Firebase not configured — Dashboard has no data to show",
      "warning",
      4000
    );
    renderEmptyState();
    return;
  }

  onAuthChange(async (user) => {
    if (!user) {
      window.location.href = "../index.html";
      return;
    }
    currentUid = user.uid;

    // onAuthStateChanged can legitimately fire more than once for the same
    // signed-in user (token refresh, tab refocus, etc.). Without a guard
    // here, each re-fire kicked off a fresh loadMonth()/refreshAvailableMonths()
    // pair that raced whatever the user had already done — e.g. a redundant
    // refreshAvailableMonths() landing *after* the user had already switched
    // a month or two could call updateMonthLabel() with a stale
    // availableMonths snapshot and leave prev/next disabled, appearing
    // "stuck" until a full page reload. Only the first fire for a given uid
    // should trigger the initial load.
    if (dashboardLoadedForUid === currentUid) return;
    dashboardLoadedForUid = currentUid;

    // Kick off the actual dashboard content immediately — don't gate it behind
    // the month-nav range fetch below, which only affects prev/next button
    // enablement and isn't needed for the first render.
    loadMonth(selectedMonth);

    refreshAvailableMonths().then(updateMonthLabel);

    // Real bill/goal data for Section 8's Goal Progress + Upcoming Bills —
    // same collection Planning's Bills Manager / Financial Goals read from,
    // just a lighter read here (no month scoping, this is a summary card
    // not a manager).
    listenToAllPlans((rows) => {
      allPlans = rows;
      renderPlanningWidgets();
    }, currentUid);
  });

  if (els.ownerFilter) {
    els.ownerFilter.addEventListener("change", () => {
      ownerFilter = els.ownerFilter.value;
      loadMonth(selectedMonth);
    });
  }
}

/** Time-of-day greeting + logged-in name, mirroring the greeting already
 * shown on the Expense Entry page (same sessionStorage key, no new data). */
function fillGreeting() {
  const greetingEl = document.getElementById("greetingText");
  if (!greetingEl) return;
  const name = sessionStorage.getItem("financeos_name");
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
  greetingEl.textContent = name ? `${timeGreeting}, ${name}` : timeGreeting;
}

let monthsRefreshSeq = 0; // guards against a slow/duplicate refreshAvailableMonths() call resolving after a newer one and clobbering it
/** Pulls the real set of months that contain expense or ledger data. */
async function refreshAvailableMonths() {
  const mySeq = ++monthsRefreshSeq;
  try {
    const [expenseMonths, ledgerMonths] = await Promise.all([
      getMonthsWithExpenseData(),
      getMonthsWithLedgerData()
    ]);
    if (mySeq !== monthsRefreshSeq) return; // a newer refresh already landed — don't overwrite it with stale results
    const combined = new Set([...expenseMonths, ...ledgerMonths, currentRealMonth]);
    // Never offer a future month — Future Planning is the only place those live.
    availableMonths = [...combined].filter(m => m <= currentRealMonth).sort();
  } catch (err) {
    console.error("refreshAvailableMonths failed:", err);
    if (mySeq !== monthsRefreshSeq) return;
    availableMonths = [currentRealMonth];
  }
}

function wireMonthNav() {
  els.prevMonthBtn.addEventListener("click", () => shiftMonth(-1));
  els.nextMonthBtn.addEventListener("click", () => shiftMonth(1));
  els.clearMonthBtn.addEventListener("click", () => {
    selectedMonth = currentRealMonth;
    updateMonthLabel();
    loadMonth(selectedMonth);
  });
}
function wireSummaryCollapsible() {

    const toggle =
        document.getElementById("summaryToggle");

    const section =
        document.getElementById("expenseSummarySection");

    if (!toggle || !section) return;

    toggle.addEventListener("click", () => {
        section.classList.toggle("is-open");
    });

}
function shiftMonth(delta) {
  const idx = availableMonths.indexOf(selectedMonth);
  // If the current month somehow isn't in the list (e.g. still loading), fall
  // back to walking calendar months but still clamp at "today".
  let nextMonth;
  if (idx === -1) {
    const [y, m] = selectedMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    nextMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  } else {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= availableMonths.length) return; // nothing there — no-op
    nextMonth = availableMonths[nextIdx];
  }
  if (nextMonth > currentRealMonth) return; // hard guard: never a future month
  selectedMonth = nextMonth;
  updateMonthLabel();
  loadMonth(selectedMonth);
}

function updateMonthLabel() {
  const [y, m] = selectedMonth.split("-").map(Number);

  const label = isNaN(y) || isNaN(m)
    ? "—"
    : new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric"
      });

  // Main month label
  els.monthLabel.textContent = label;

  // Subtitle
  const subtitleEl = document.getElementById("dashSubtitle");
  if (subtitleEl) {
    subtitleEl.textContent =
      label === "—"
        ? ""
        : `Here's your financial overview for ${label}`;
  }

  // Chart badge
  const badge = document.getElementById("chartMonthBadge");
  if (badge) {
    badge.textContent = label;
  }

  // Navigation buttons
  const idx = availableMonths.indexOf(selectedMonth);
  els.prevMonthBtn.disabled = idx <= 0;
  els.nextMonthBtn.disabled =
    idx === -1 ||
    idx >= availableMonths.length - 1 ||
    selectedMonth >= currentRealMonth;
}

/**
 * Loads and renders everything for exactly `month` ("YYYY-MM").
 * `month` is captured as a plain parameter — never re-read from the mutable
 * `selectedMonth` variable inside async work — so a change to selectedMonth
 * after this call started can never bleed into this call's render.
 * `mySeq` additionally guards against a delayed/duplicate snapshot callback
 * (e.g. from a not-yet-fully-torn-down previous listener) overwriting a
 * newer month's view — only the most recent loadMonth() call is allowed to
 * render.
 */
async function loadMonth(month) {
  if (unsubscribeMonth) { unsubscribeMonth(); unsubscribeMonth = null; }

  const mySeq = ++loadSeq;

  // Fire the previous-month fetch (needed only for insight comparisons) in
  // parallel with the current month's listener instead of before it — the
  // two have no dependency on each other, so serializing them was doubling
  // the initial network wait.
  const prevMonthKey = shiftedMonthKey(month, -1);
  const prevRowsPromise = getExpensesForMonthOnce(prevMonthKey)
    .then(rows => {
      if (mySeq !== loadSeq) return;
      rawPreviousRows = filterByOwner(rows);
      previousExpenses = applyFixedFilter(rawPreviousRows);
    })
    .catch(err => console.error("previous month fetch failed:", err));

  unsubscribeMonth = listenToMonthExpenses(month, async (rows) => {
    if (mySeq !== loadSeq) return; // stale listener callback — a newer month is active now
    try {
      rawCurrentRows = filterByOwner(rows);
      currentExpenses = applyFixedFilter(rawCurrentRows);
      await prevRowsPromise; // ensure previousExpenses is ready before insights need it
      if (mySeq !== loadSeq) return;
      const metrics = await computeDashboardMetrics(month, currentExpenses);
      if (mySeq !== loadSeq) return; // month changed again while metrics were computing

      const hasData = currentExpenses.length > 0 || metrics.ledgerRange.length > 0;
      if (!hasData) {
        renderNoDataState();
        return;
      }

      if (els.chartGrid && els.chartGrid.querySelector(".no-data-state")) {
        els.chartGrid.innerHTML = originalChartGridHtml;
      }

      // Cards, lists and insights first — this is the content people actually
      // scan on load, and none of it depends on Chart.js.
      renderStats(metrics);
      renderTopCategories();
      renderRecentTransactions();
      renderSummary();
      renderInsights(metrics, month);

      // Charts load after everything else, and only once the browser has had
      // a chance to paint the above — this is what makes "cards appear
      // immediately, charts follow" actually true rather than just a fast
      // sequential function call.
      requestAnimationFrame(() => {
        if (mySeq !== loadSeq) return; // a newer month started while we waited a frame
        renderCharts(metrics);
      });
    } catch (err) {
      // A failure anywhere above used to leave the skeleton placeholders
      // (statGrid/topCategoriesList/etc.) spinning forever with nothing
      // but a console error to explain why. Surface it instead — same
      // treatment as "no data," plus a toast with the actual error.
      console.error("Dashboard render failed:", err);
      if (mySeq === loadSeq) {
        renderNoDataState();
        showToast("Couldn't load the Dashboard — check the console for details", "error", 5000);
      }
    }
  });
}

function renderNoDataState() {
  const noData = `
    <div class="no-data-state">
      <span class="no-data-state__icon">📭</span>
      <span>No Data Available for this month.</span>
    </div>`;
  els.statGridWrap.innerHTML = noData;
  if (els.chartGrid) els.chartGrid.innerHTML = noData;
  els.topCategoriesList.innerHTML = "";
  const recentEl = document.getElementById("recentTransactionsList");
  if (recentEl) recentEl.innerHTML = noData;
  const aiEl = document.getElementById("aiInsightsList");
  if (aiEl) aiEl.innerHTML = noData;
  const allocEl = document.getElementById("allocationLegend");
  if (allocEl) allocEl.innerHTML = "";
  if (els.todaysSnapshotGrid) els.todaysSnapshotGrid.innerHTML = `<p class="dash-snapshot-empty">No data available for this month.</p>`;
  if (els.cashHealthBody) els.cashHealthBody.innerHTML = `<p class="dash-snapshot-empty">No data available for this month.</p>`;
  if (els.dashPlanningRow) els.dashPlanningRow.hidden = true;
  if (els.summaryHeroCard) els.summaryHeroCard.innerHTML = "";
  els.summaryListContainer.innerHTML = noData;
  if (els.summaryInsightsPanel) els.summaryInsightsPanel.innerHTML = "";
  if (els.categoryChipsRow) els.categoryChipsRow.innerHTML = "";
  if (els.categoryHeroCard) els.categoryHeroCard.innerHTML = "";
  if (els.categoryRecentList) els.categoryRecentList.innerHTML = "";
  if (els.categoryInsightsPanel) els.categoryInsightsPanel.innerHTML = "";
  if (els.searchAnalyticsPanel) { els.searchAnalyticsPanel.hidden = true; els.searchAnalyticsPanel.innerHTML = ""; }
  els.insightGrid.innerHTML = noData;
  Object.values(charts).forEach(c => c?.destroy());
  charts = {};
}

// ---------------------------------------------------------------------------
// Stat cards
// ---------------------------------------------------------------------------

function renderStats(m) {
  const ledgerVisible = showLedgerWidgets();
  latestLedgerRange = m.ledgerRange || [];
  latestOpeningBalance = m.openingBalance || 0;

  // Reuse the exact same daily series the charts below already compute from
  // currentExpenses / m.ledgerRange — no new calculations, just the same
  // numbers feeding a sparkline instead of (or alongside) a full chart.
  const dailyExpenseMap = new Map();
  for (const e of currentExpenses) {
    dailyExpenseMap.set(e.date, (dailyExpenseMap.get(e.date) || 0) + e.amount);
  }
  const expenseSeries = [...dailyExpenseMap.keys()].sort().map(d => dailyExpenseMap.get(d));
  const balanceSeries = (m.ledgerRange || []).map(h => h.total || 0);
  const flowObjs = dailyFlowSeries(m.ledgerRange || []);
  const flowSeries = flowObjs.map(f => f.flow);
  const profitSeries = flowObjs.map(f => f.flow - (dailyExpenseMap.get(f.date) || 0));

  // Today's Profit for the hero card's foot line — same underlying figure
  // as profitSeries (today's ledger flow minus today's actual expenses),
  // just picked out for today's date instead of charted across the month.
  // null when there's no ledger flow to derive it from yet (ledger hidden
  // for this owner filter, viewing a past month, or no ledger entry
  // posted for today).
  const todayStr = todayYyyyMmDd();
  const todayFlowIdx = flowObjs.findIndex(f => f.date === todayStr);
  const todaysProfit = (ledgerVisible && selectedMonth === currentRealMonth && todayFlowIdx !== -1)
    ? profitSeries[todayFlowIdx]
    : null;

  // Trend vs previous month — only computed where the underlying data is
  // already loaded (previousExpenses, or this month's own opening balance,
  // which equals last month's closing balance in a continuous ledger).
  // Net Flow / Avg Daily Profit / Cash Available have no previous-month
  // ledger figure loaded client-side, so those cards render without a trend
  // badge rather than faking one.
  const prevMonthKey = shiftedMonthKey(selectedMonth, -1);
  const prevLabel = monthShortLabel(prevMonthKey);
  const prevTotal = previousExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const currTotal = currentExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const expenseTrend = prevTotal > 0 ? ((currTotal - prevTotal) / prevTotal) * 100 : null;

  const prevDaysInMonth = daysInMonth(prevMonthKey);
  const prevAvgDaily = prevDaysInMonth ? prevTotal / prevDaysInMonth : 0;
  const avgExpenseTrend = prevAvgDaily > 0 ? ((m.avgDailyExpense - prevAvgDaily) / prevAvgDaily) * 100 : null;

  // Same balance-delta formula as before — now used as the trend badge for
  // the Avg Daily Flow hero card (both reflect the same underlying
  // opening→closing balance movement direction).
  const closingTrend = (ledgerVisible && m.openingBalance)
    ? ((m.closingBalance - m.openingBalance) / Math.abs(m.openingBalance)) * 100
    : null;

  // Net Profit calculation
  const npResult = calculateNetProfit({ledgerRange: m.ledgerRange, expenses: currentExpenses});
  const netProfit = npResult.netProfit;
  const sparklineData = npResult.sparklineData;
  let netProfitTrend = null;
  if (lastMonthNetProfit !== null) {
    netProfitTrend = ((netProfit - lastMonthNetProfit) / Math.abs(lastMonthNetProfit)) * 100;
  }
  // store for next render
  lastMonthNetProfit = netProfit;
  lastMonthLabel = prevLabel;

  els.statGrid.innerHTML = `
    <div class="kpi-row-primary">
      ${kpiHeroCard(m, expenseSeries, expenseTrend, prevLabel, todaysProfit)}
      ${ledgerVisible ? kpiMediumCard(m, flowSeries, closingTrend, prevLabel) : ""}
    </div>
    <div class="kpi-row-compact">
      ${ledgerVisible ? kpiCompactCard({
        label: "Net Profit",
        value: netProfit,
        icon: "trending_up",
        colorVar: "var(--accent-success)",
        series: sparklineData,
        trend: netProfitTrend,
        trendGood: "up",
        prevLabel,
        hideTop: false
      }) : ""}
      ${kpiCompactCard({
        label: "Avg Daily Expense",
        value: m.avgDailyExpense,
        icon: "bar_chart_4_bars",
        colorVar: "var(--accent-warning)",
        series: expenseSeries,
        trend: avgExpenseTrend,
        trendGood: "down",
        prevLabel,
        hideTop: true
      })}
      ${ledgerVisible ? kpiCompactCard({
        label: "Avg Daily Profit",
        value: m.avgDailyProfit,
        icon: "trending_up",
        colorVar: "var(--accent-success)",
        series: profitSeries,
        hideTop: true
      }) : ""}
      ${ledgerVisible ? kpiCompactCard({
        label: "Net Flow",
        value: m.monthlyFlow,
        icon: "swap_horiz",
        colorVar: "var(--accent-info)",
        series: flowSeries,
        hideTop: true
      }) : ""}
    </div>
  `;

  renderTodaysSnapshot({
    ledgerVisible,
    isCurrentMonth: selectedMonth === currentRealMonth,
    todayExpense: dailyExpenseMap.get(todayStr) || 0,
    todayFlow: todayFlowIdx !== -1 ? flowObjs[todayFlowIdx].flow : null,
    todaysProfit,
    todayTxCount: currentExpenses.filter(e => e.date === todayStr).length
  });
  renderCashHealth(m, ledgerVisible);
  renderPlanningWidgets();
}

function kpiHeroCard(m, series, trendPct, prevLabel, todaysProfit) {
  const hasTodaysProfit = typeof todaysProfit === "number" && isFinite(todaysProfit);
  const profitColor = hasTodaysProfit && todaysProfit < 0 ? "var(--accent-danger)" : "var(--text-primary)";
  return `
    <div class="kpi-card kpi-card--hero">
      <div class="kpi-card__top">
        ${kpiIconBadge("receipt_long", "var(--accent-primary)")}
        ${kpiCornerBadge(trendPct, "down")}
      </div>
      <span class="kpi-card__label">Current Month Expense</span>
      <span class="kpi-card__value numeric">${formatRupee(m.monthlyExpense)}</span>
      ${kpiCompareLine(trendPct, "down", prevLabel)}
      <div class="kpi-card__foot">
        <span class="kpi-card__foot-label">Today's Profit</span>
        <span class="kpi-card__foot-value numeric" style="color:${cssVar(profitColor)}">${hasTodaysProfit ? formatRupee(todaysProfit) : "—"}</span>
      </div>
      ${buildSparkline(series, cssVar("var(--accent-primary)"))}
    </div>`;
}

function kpiMediumCard(m, series, trendPct, prevLabel) {
  return `
    <div class="kpi-card kpi-card--medium">
      <div class="kpi-card__top">
        ${kpiIconBadge("swap_horiz", "var(--accent-info)")}
        ${kpiCornerBadge(trendPct, "up")}
      </div>
      <span class="kpi-card__label">Avg Daily Flow</span>
      <span class="kpi-card__value numeric">${formatRupee(m.avgDailyFlow)} <small style="font-size:var(--fs-caption);font-weight:600">/ day</small></span>
      ${kpiCompareLine(trendPct, "up", prevLabel)}
      <div class="kpi-card__foot">
        <span class="kpi-card__foot-label">Monthly Flow</span>
        <span class="kpi-card__foot-value numeric">${formatRupee(m.monthlyFlow)}</span>
      </div>
      ${buildSparkline(series, cssVar("var(--accent-info)"))}
    </div>`;
}

function kpiCompactCard({ label, value, icon, colorVar, series, trend, trendGood, prevLabel, hideTop = false }) {
  const hasTrend = typeof trend === "number" && isFinite(trend);
  return `
    <div class="kpi-card kpi-card--compact">
      <div class="kpi-card__top">
        ${kpiIconBadge(icon, colorVar)}
        ${!hideTop && hasTrend ? kpiCornerBadge(trend, trendGood) : ""}
      </div>
      <span class="kpi-card__label">${label}</span>
      <span class="kpi-card__value kpi-card__value--sm numeric">${formatRupee(value)}</span>
      <div class="kpi-card__compare kpi-card__compare--sm">
        ${hasTrend ? kpiCompareLine(trend, trendGood, prevLabel, true) : '&nbsp;'}
      </div>
      ${series && series.length > 1 ? buildSparkline(series, cssVar(colorVar)) : ""}
    </div>`;
}

/** Small colored icon badge shown top-left of every KPI card — reuses the
 * `icon`/`colorVar` fields the compact-card callers already pass (data
 * that previously had no matching markup) plus a matching icon for the
 * hero/medium cards, so all cards in the row now share one visual system. */
function kpiIconBadge(icon, colorVar) {
  if (!icon) return "";
  return `<span class="kpi-card__icon-badge material-symbols-rounded" style="--kpi-icon-color:${cssVar(colorVar || "var(--accent-primary)")}">${icon}</span>`;
}

/** Small colored pill + "higher/lower than <month>" caption. goodDirection
 * "up" = higher is favorable (green on up); "down" = higher is unfavorable
 * (red on up), matching how the reference treats expense vs balance cards. */
function kpiCompareLine(pct, goodDirection, prevLabel, small) {
  if (pct === null || !isFinite(pct)) return "";
  const up = pct >= 0;
  const favorable = goodDirection === "up" ? up : !up;
  return `
    <div class="kpi-card__compare${small ? " kpi-card__compare--sm" : ""}">
      <span class="kpi-pill ${favorable ? "kpi-pill--good" : "kpi-pill--bad"}">${up ? "↑" : "↓"} ${Math.abs(pct).toFixed(0)}%</span>
      <span>${up ? "higher" : "lower"} than ${prevLabel}</span>
    </div>`;
}

function kpiCornerBadge(pct, goodDirection) {
  if (pct === null || !isFinite(pct)) {
    return `<span class="kpi-corner-badge kpi-corner-badge--neutral material-symbols-rounded">trending_flat</span>`;
  }
  const up = pct >= 0;
  const favorable = goodDirection === "up" ? up : !up;
  return `<span class="kpi-corner-badge ${favorable ? "kpi-corner-badge--good" : "kpi-corner-badge--bad"} material-symbols-rounded">${up ? "trending_up" : "trending_down"}</span>`;
}

// ---------------------------------------------------------------------------
// Dashboard Summary — Today's Snapshot / Cash Health / Goal Progress /
// Upcoming Bills (Section 8)
// ---------------------------------------------------------------------------

/** Today's Snapshot: Income, Expense, Profit, Transactions for today only.
 * Expense/Transactions come straight from currentExpenses. Income and
 * Profit are both derived from today's ledger flow (closing − opening
 * balance) the same way the rest of the dashboard already does — there is
 * no separate "income" field recorded anywhere in this app's data model,
 * so Income here is back-derived as (flow + expense), i.e. the gross
 * inflow implied by today's tracked outflow and the resulting balance
 * change. Flagging this because, like the dashboard's other derived
 * formulas, it's a reasonable reading of the data rather than a figure
 * the app stores directly — worth double-checking against a day you know
 * the real numbers for. */
function renderTodaysSnapshot({ ledgerVisible, isCurrentMonth, todayExpense, todayFlow, todaysProfit, todayTxCount }) {
  if (!els.todaysSnapshotGrid) return;
  if (!isCurrentMonth) {
    els.todaysSnapshotGrid.innerHTML = `<p class="dash-snapshot-empty">Only available while viewing the current month.</p>`;
    return;
  }
  const hasFlow = ledgerVisible && typeof todayFlow === "number" && isFinite(todayFlow);
  const todayIncome = hasFlow ? todayFlow + todayExpense : null;
  const items = [
    { label: "Income", value: todayIncome, kind: "rupee" },
    { label: "Expense", value: todayExpense, kind: "rupee" },
    { label: "Profit", value: hasFlow ? todaysProfit : null, kind: "rupee" },
    { label: "Transactions", value: todayTxCount, kind: "raw" }
  ];
  els.todaysSnapshotGrid.innerHTML = items.map(it => `
    <div class="dash-snapshot-item">
      <span class="dash-snapshot-item__label">${it.label}</span>
      <span class="dash-snapshot-item__value numeric">${it.value === null ? "—" : (it.kind === "rupee" ? formatRupee(it.value) : it.value)}</span>
    </div>`).join("");
}

/** Cash Health: a simple Good / Warning / Critical read on the current
 * balance vs. spending pace — days of runway = closing balance ÷ average
 * daily expense. The 14/5-day thresholds below are a starting point I
 * picked, not a number this app has defined anywhere before — worth
 * tuning to whatever actually feels like "getting low" for this
 * household rather than trusting it as-is. Hidden entirely when the
 * ledger isn't visible for the current owner filter (Wife/All Expenses),
 * since it isn't a real balance in that view. */
function renderCashHealth(m, ledgerVisible) {
  if (!els.cashHealthBody) return;
  if (!ledgerVisible || !m.ledgerRange || !m.ledgerRange.length) {
    els.cashHealthBody.innerHTML = `<p class="dash-snapshot-empty">Not available for this view.</p>`;
    return;
  }
  const runwayDays = m.avgDailyExpense > 0 ? m.closingBalance / m.avgDailyExpense : Infinity;
  let status, label, icon;
  if (runwayDays >= 14) { status = "good"; label = "Good"; icon = "check_circle"; }
  else if (runwayDays >= 5) { status = "warning"; label = "Warning"; icon = "warning"; }
  else { status = "critical"; label = "Critical"; icon = "error"; }
  const runwayText = isFinite(runwayDays) ? `~${Math.floor(runwayDays)} days of spending covered at the current pace` : "No recent spending to compare against";
  els.cashHealthBody.innerHTML = `
    <div class="dash-cashhealth-status dash-cashhealth-status--${status}">
      <span class="material-symbols-rounded" aria-hidden="true">${icon}</span>
      <span>${label}</span>
    </div>
    <p class="dash-cashhealth-note">${runwayText}</p>`;
}

/** Goal Progress + Upcoming Bills — real Financial Goals / Bills Manager
 * documents from Planning (see listenToAllPlans), not a duplicate feature.
 * Kept intentionally small (top 3 of each) since this is a glanceable
 * summary card, not a manager — full detail still lives on the Planning
 * page. Each card (and the row itself) hides when there's nothing to
 * show, rather than an empty shell. */
function renderPlanningWidgets() {
  if (!els.dashPlanningRow) return;

  const goals = allPlans.filter(p => p.type === "goal" && (p.target || 0) > 0).slice(0, 3);
  const hasGoals = goals.length > 0;
  if (els.goalProgressCard) els.goalProgressCard.hidden = !hasGoals;
  if (hasGoals && els.goalProgressList) {
    els.goalProgressList.innerHTML = goals.map(g => {
      const pct = Math.min(100, Math.round(((g.current || 0) / g.target) * 100));
      return `
        <div class="dash-goal-item">
          <div class="dash-goal-item__top">
            <span class="dash-goal-item__title">${escapeHtml(g.title || "Goal")}</span>
            <span class="dash-goal-item__pct">${pct}%</span>
          </div>
          <div class="dash-goal-item__bar"><div class="dash-goal-item__bar-fill" style="width:${pct}%"></div></div>
          <span class="dash-goal-item__sub numeric">${formatRupee(g.current || 0)} of ${formatRupee(g.target)}</span>
        </div>`;
    }).join("");
  }

  const currentMonthKey = selectedMonth;
  const bills = allPlans
    .filter(p => p.type === "bill" && !(p.paidMonths || []).includes(currentMonthKey))
    .sort((a, b) => (a.dueDay || 31) - (b.dueDay || 31))
    .slice(0, 3);
  const hasBills = bills.length > 0;
  if (els.upcomingBillsCard) els.upcomingBillsCard.hidden = !hasBills;
  if (hasBills && els.upcomingBillsList) {
    els.upcomingBillsList.innerHTML = bills.map(b => `
      <div class="dash-bill-item">
        <span class="dash-bill-item__day">${b.dueDay ? String(b.dueDay).padStart(2, "0") : "—"}</span>
        <span class="dash-bill-item__title">${escapeHtml(b.title || "Bill")}</span>
        <span class="dash-bill-item__amount numeric">${formatRupee(b.amount || 0)}</span>
      </div>`).join("");
  }

  els.dashPlanningRow.hidden = !hasGoals && !hasBills;
}

/** Renders a subtle filled-area sparkline as an inline SVG string. */
function buildSparkline(values, color) {
  if (!values || values.length < 2) return "";
  const w = 100, h = 32;
  const padX = 3; // keep the line off the left/right edges of its own box
  const max = Math.max(...values), min = Math.min(...values);
  let range = max - min;
  if (range === 0) range = (Math.abs(max) || 1) * 0.15;
  // Headroom above/below the real min/max so a single higher/lower day
  // doesn't stretch to fill the whole box — keeps day-to-day moves visually
  // proportional instead of exaggerated.
  const pad = range * 0.18;
  const paddedMin = min - pad;
  const paddedRange = range + pad * 2;
  const innerW = w - padX * 2;
  const stepX = innerW / (values.length - 1);
  const pts = values.map((v, i) => [padX + i * stepX, h - ((v - paddedMin) / paddedRange) * h]);
  const linePath = smoothPath(pts);
  const areaPath = `${linePath} L ${pts[pts.length - 1][0].toFixed(2)},${h} L ${pts[0][0].toFixed(2)},${h} Z`;
  const gid = "kpiSpark" + Math.random().toString(36).slice(2, 9);
  return `
    <svg class="kpi-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="${areaPath}" fill="url(#${gid})" stroke="none"/>
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="0.12" stroke-opacity="0.9" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
}


/** Smooth, non-overshooting curve through real data points: each segment is
 * a quadratic Bezier from midpoint to midpoint with the control point at the
 * actual value, so the curve never swings past the true local min/max the
 * way Catmull-Rom splines can — no fake peaks, no manufactured waves. Few
 * points (<=3) render as a plain straight-line path instead of being forced
 * into a curve. */
function smoothPath(pts) {
  if (pts.length <= 3) {
    return pts.map((p, i) => (i === 0 ? "M" : "L") + p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ");
  }
  let d = `M ${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i], next = pts[i + 1];
    const midX = (curr[0] + next[0]) / 2, midY = (curr[1] + next[1]) / 2;
    if (i === 0) {
      d += ` L ${midX.toFixed(2)},${midY.toFixed(2)}`;
    } else {
      d += ` Q ${curr[0].toFixed(2)},${curr[1].toFixed(2)} ${midX.toFixed(2)},${midY.toFixed(2)}`;
    }
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0].toFixed(2)},${last[1].toFixed(2)}`;
  return d;
}

function monthShortLabel(yyyyMm) {
  const [y, mo] = yyyyMm.split("-").map(Number);
  if (!y || !mo) return "";
  return new Date(y, mo - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function daysInMonth(yyyyMm) {
  const [y, mo] = yyyyMm.split("-").map(Number);
  if (!y || !mo) return 30;
  return new Date(y, mo, 0).getDate();
}

function calculateNetProfit({ledgerRange, expenses}) {
  if (!ledgerRange || ledgerRange.length === 0) {
    return { netProfit: 0, sparklineData: [] };
  }
  const L1 = ledgerRange[0].total ?? 0;
  const Ln = ledgerRange[ledgerRange.length - 1].total ?? 0;
  const ledgerGrowth = Ln - L1;
  const expensesSum = expenses.reduce((sum, e) => sum + (e.amount ?? 0), 0);
  const netProfit = ledgerGrowth + expensesSum;
  const sparklineData = ledgerRange.map(entry => entry.total ?? 0);
  return { netProfit, sparklineData };
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

/** Lazily fetches Chart.js from the CDN the first time a chart actually
 * needs to be drawn, instead of loading it eagerly in <head> (which used to
 * block HTML parsing on every Dashboard visit even before any card could
 * paint). Memoized so repeated calls (month switching, owner filter, etc.)
 * reuse the same in-flight/resolved promise instead of injecting the script
 * more than once. */
let chartJsPromise = null;
function ensureChartJs() {
  if (typeof Chart !== "undefined") return Promise.resolve();
  if (chartJsPromise) return chartJsPromise;
  chartJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/chart.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { chartJsPromise = null; reject(new Error("Failed to load chart.js")); };
    document.head.appendChild(script);
  });
  return chartJsPromise;
}

async function renderCharts(m) {
  try {
    await ensureChartJs();
  } catch (err) {
    console.error(err);
    return; // Cards/lists already rendered independently — a chart-library
             // load failure shouldn't break the rest of the Dashboard.
  }

  const ledgerVisible = showLedgerWidgets();
  toggleLedgerChartCards(ledgerVisible);

  const dailyExpenseMap = new Map();
  for (const e of currentExpenses) {
    dailyExpenseMap.set(e.date, (dailyExpenseMap.get(e.date) || 0) + e.amount);
  }

  if (!ledgerVisible) return; // skip rendering Ledger-only charts for Wife/All Expenses views

  const flowSeries = dailyFlowSeries(m.ledgerRange);
  drawChart("chartDailyFlow", "line", flowSeries.map(f => shortDate(f.date)), flowSeries.map(f => f.flow), "var(--accent-info)", {
    dates: flowSeries.map(f => f.date),
    onPointClick: openDayFromGraph
  });

  const profitSeries = flowSeries.map(f => ({ date: f.date, profit: f.flow - (dailyExpenseMap.get(f.date) || 0) }));
  drawChart("chartDailyProfit", "line", profitSeries.map(f => shortDate(f.date)), profitSeries.map(f => f.profit), "var(--accent-success)", {
    dates: profitSeries.map(f => f.date),
    onPointClick: openDayFromGraph
  });

const monthHistory = m.ledgerRange;

drawChart(
    "chartLedgerGrowth",
    "line",
    monthHistory.map(h => shortDate(h.id)),
    monthHistory.map(h => h.total || 0),
    "var(--accent-primary)",
    { dates: monthHistory.map(h => h.id), onPointClick: openDayFromGraph }
);

  drawDoughnut("chartAllocation", m.latestAllocation);
  renderAllocationLegend(m.latestAllocation);
}

/** Total + per-account breakdown under the Wallet Allocation doughnut —
 * derived from the exact same allocation object already charted above, no
 * new fetch or calculation. Values are masked when the Eye toggle
 * (#walletVisibilityToggle) has hidden them. */
function renderAllocationLegend(allocation) {
  const el = document.getElementById("allocationLegend");
  if (!el) return;
  if (allocation) lastWalletAllocation = allocation; // cache for the toggle handler
  const a = allocation || lastWalletAllocation || { cash: 0, hdfc: 0, ind: 0, wallet: 0 };
  const total = (a.cash || 0) + (a.hdfc || 0) + (a.ind || 0) + (a.wallet || 0);
  const rows = [
    ["Cash", a.cash || 0, "var(--accent-success)"],
    ["HDFC", a.hdfc || 0, "var(--accent-primary)"],
    ["IND", a.ind || 0, "var(--accent-info)"],
    ["Wallet", a.wallet || 0, "var(--accent-warning)"]
  ];
  const mask = "••••••";
  el.innerHTML = `
    <div class="allocation-legend__total">
      <span class="allocation-legend__total-value numeric">${walletValuesHidden ? mask : formatRupee(total)}</span>
      <span class="allocation-legend__total-label">Total</span>
    </div>
    ${rows.map(([label, val, color]) => `
      <div class="allocation-legend__row">
        <span class="allocation-legend__dot" style="background:${cssVar(color)}"></span>
        <span class="allocation-legend__label">${label}</span>
        <span class="allocation-legend__value numeric">${walletValuesHidden ? mask : formatRupee(val)}</span>
        <span class="allocation-legend__pct">${(total ? Math.round((val / total) * 100) : 0)}%</span>
      </div>`).join("")}
  `;
}

/** Funds card's Eye button — toggles Total / per-wallet amounts and the
 * doughnut tooltip's amount on and off. Percentages and labels (Cash/HDFC/
 * IND/Wallet) are never hidden — only the rupee amounts are masked. State
 * is persisted in localStorage, so it survives a full page reload. */
function wireWalletVisibilityToggle() {
  const btn = document.getElementById("walletVisibilityToggle");
  if (!btn) return;
  updateWalletVisibilityBtn(btn);
  btn.addEventListener("click", () => {
    walletValuesHidden = !walletValuesHidden;
    localStorage.setItem("financeos_walletHidden", walletValuesHidden ? "1" : "0");
    updateWalletVisibilityBtn(btn);
    renderAllocationLegend(lastWalletAllocation);
    // The doughnut's cached-instance "update in place" fast path in
    // drawDoughnut() only touches .data, not tooltip options — force a
    // full recreate here so the tooltip mask actually takes effect.
    destroyChart("chartAllocation");
    if (typeof Chart !== "undefined") drawDoughnut("chartAllocation", lastWalletAllocation);
  });
}

function updateWalletVisibilityBtn(btn) {
  btn.setAttribute("aria-pressed", String(walletValuesHidden));
  btn.setAttribute("aria-label", walletValuesHidden ? "Show wallet amounts" : "Hide wallet amounts");
  btn.innerHTML = `<span class="material-symbols-rounded" aria-hidden="true">${walletValuesHidden ? "visibility_off" : "visibility"}</span>`;
}

/** Shows/hides the Ledger-only chart cards (Daily Flow, Daily Profit, Ledger
 * Growth, Current Allocation) without removing them from the DOM. */
/** Section 3: clicking a point on the Daily Flow / Daily Profit / Ledger
 * Growth graphs opens that exact day in the Expense Summary's Daily
 * Timeline — expands the collapsible section if needed, switches to
 * Timeline mode, resets the date-range filter to the selected month (the
 * clicked date is always within it) so the day is guaranteed visible, and
 * scrolls it into view. If nothing was actually logged that day, says so
 * rather than silently expanding an empty card. */
function openDayFromGraph(date) {
  const section = document.getElementById("expenseSummarySection");
  section?.classList.add("is-open");
  if (els.searchInput) els.searchInput.value = "";
  if (dateRangeMode !== "month") {
    dateRangeMode = "month";
    if (els.dateRangeSelect) els.dateRangeSelect.value = "month";
    syncFilterToolbarUI();
  }
  const hasEntryThatDay = currentExpenses.some(e => e.date === date);
  expandedDate = hasEntryThatDay ? date : null;
  if (summaryMode !== "date") setSummaryMode("date"); else renderSummary();
  if (!hasEntryThatDay) showToast(`No transactions logged for ${longDate(date)}`, "info", 3000);
  section?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function toggleLedgerChartCards(visible) {
  const headerRow = document.getElementById("chartMonthBadge")?.closest(".chart-card__head");
  if (headerRow) headerRow.style.display = visible ? "" : "none";
  ["chartDailyFlow", "chartDailyProfit", "chartLedgerGrowth", "chartAllocation"].forEach(id => {
    const canvas = document.getElementById(id);
    const card = canvas ? canvas.closest(".chart-card") : null;
    if (card) card.style.display = visible ? "" : "none";
    if (!visible) { charts[id]?.destroy(); delete charts[id]; }
  });
}

function dailyFlowSeries(ledgerRange) {
  const out = [];
  for (let i = 1; i < ledgerRange.length; i++) {
    out.push({ date: ledgerRange[i].id, flow: (ledgerRange[i].total || 0) - (ledgerRange[i - 1].total || 0) });
  }
  return out;
}

/** Opening/Closing Balance for one calendar day, from the cached
 * latestLedgerRange (+ latestOpeningBalance for the range's first day).
 * Returns null when the ledger isn't visible for the current owner filter,
 * or no ledger entry was posted for that date — the Daily Timeline then
 * falls back to showing only the day's expense total, rather than a
 * fabricated balance. */
function getDayBalances(date) {
  if (!showLedgerWidgets()) return null;
  const idx = latestLedgerRange.findIndex(r => r.id === date);
  if (idx === -1) return null;
  const closing = latestLedgerRange[idx].total || 0;
  const opening = idx > 0 ? (latestLedgerRange[idx - 1].total || 0) : latestOpeningBalance;
  return { opening, closing };
}

function drawChart(canvasId, type, labels, data, color, opts = {}) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === "undefined") return;
  const gridColor = cssVar("var(--color-divider)");
  const tickColor = cssVar("var(--text-muted)");
  const lineColor = cssVar(color);
  const surfaceColor = cssVar("var(--color-surface)");
  const textColor = cssVar("var(--text-primary)");
  const dates = opts.dates || null; // full "YYYY-MM-DD" per point, for an exact tooltip title + click-through, when labels are shortened for the axis
  const onPointClick = opts.onPointClick || null;

  // Soft top-to-bottom gradient fill under the line — subtle, never
  // competes with the KPI mini-chart sparklines above it.
  const gradientFill = (context) => {
    const { ctx: c, chartArea } = context.chart;
    if (!chartArea) return "transparent";
    const gradient = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, lineColor + "30");
    gradient.addColorStop(1, lineColor + "00");
    return gradient;
  };
  const backgroundColor = type === "bar" ? lineColor + "55" : gradientFill;

  // Same canvas + same chart type already drawn (e.g. switching back to a
  // month whose charts exist, or a same-type re-render) — update the
  // existing instance's data in place instead of destroying and recreating
  // it. This avoids Chart.js re-running its full entrance animation and
  // re-allocating a canvas context on every render, so charts "animate
  // once" on first appearance and simply refresh smoothly after that.
  const existing = charts[canvasId];
  if (existing && existing.config.type === type) {
    existing.data.labels = labels;
    existing.data.datasets[0].data = data;
    existing.data.datasets[0].borderColor = lineColor;
    existing.data.datasets[0].backgroundColor = backgroundColor;
    existing.data.datasets[0].pointHoverBackgroundColor = surfaceColor;
    existing.data.datasets[0].pointHoverBorderColor = lineColor;
    // dates/onPointClick can legitimately change between calls (e.g. a
    // month switch reuses the same canvas/chart type) — refresh the
    // tooltip title source and the click handler's closures, not just the
    // plotted data, or a click after switching months would still open
    // the previous month's date.
    existing.options.plugins.tooltip.callbacks.title = (items) => dates ? longDate(dates[items[0].dataIndex]) : items[0].label;
    existing.options.onClick = onPointClick ? (evt, elements) => {
      if (!elements.length) return;
      const idx = elements[0].index;
      onPointClick(dates ? dates[idx] : labels[idx], idx);
    } : null;
    existing.options.onHover = (evt, elements) => {
      if (evt.native?.target) evt.native.target.style.cursor = (onPointClick && elements.length) ? "pointer" : "default";
    };
    existing.update("none"); // no animation on a data-only refresh
    return;
  }

  existing?.destroy();
  charts[canvasId] = new Chart(ctx, {
    type,
    data: {
      labels,
      datasets: [{
        data,
        borderColor: lineColor,
        backgroundColor,
        borderWidth: 2,
        tension: 0.4,
        fill: type === "line",
        pointRadius: 0,
        pointHoverRadius: 5,
        pointHoverBackgroundColor: surfaceColor,
        pointHoverBorderColor: lineColor,
        pointHoverBorderWidth: 2,
        borderCapStyle: "round",
        borderJoinStyle: "round"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      resizeDelay: 100, // debounce Chart.js's own resize handling
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 8 } },
      animation: { duration: 500 }, // plays once, on this first creation only
      onClick: onPointClick ? (evt, elements) => {
        if (!elements.length) return;
        const idx = elements[0].index;
        onPointClick(dates ? dates[idx] : labels[idx], idx);
      } : null,
      onHover: (evt, elements) => {
        if (evt.native?.target) evt.native.target.style.cursor = (onPointClick && elements.length) ? "pointer" : "default";
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: true,
          backgroundColor: surfaceColor,
          titleColor: textColor,
          bodyColor: textColor,
          borderColor: gridColor,
          borderWidth: 1,
          cornerRadius: 12,
          padding: 10,
          displayColors: false,
          titleFont: { size: 11, weight: "600" },
          bodyFont: { size: 12, weight: "700" },
          caretSize: 5,
          callbacks: {
            title: (items) => dates ? longDate(dates[items[0].dataIndex]) : items[0].label,
            label: (item) => formatRupee(item.parsed.y)
          }
        }
      },
      scales: {
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: { color: tickColor, font: { size: 11 }, maxRotation: 0, autoSkipPadding: 16 }
        },
        y: {
          border: { display: false },
          grid: { color: gridColor, drawTicks: false },
          ticks: { color: tickColor, font: { size: 11 }, padding: 8, maxTicksLimit: 5 }
        }
      }
    }
  });
}

function drawDoughnut(canvasId, allocation) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === "undefined") return;
  const a = allocation || { cash: 0, hdfc: 0, ind: 0, wallet: 0 };
  const data = [a.cash || 0, a.hdfc || 0, a.ind || 0, a.wallet || 0];
  // Only the main Wallet Allocation card has an Eye toggle.
  const hideValues = canvasId === "chartAllocation" && walletValuesHidden;

  const existing = charts[canvasId];
  if (existing && existing.config.type === "doughnut") {
    existing.data.datasets[0].data = data;
    existing.update("none");
    return;
  }

  existing?.destroy();
  charts[canvasId] = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["Cash", "HDFC", "IND", "Wallet"],
      datasets: [{
        data,
        backgroundColor: [cssVar("var(--accent-success)"), cssVar("var(--accent-primary)"), cssVar("var(--accent-info)"), cssVar("var(--accent-warning)")]
      }]
    },
    options: {
      responsive: true,
      resizeDelay: 100,
      animation: { duration: 500 },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 11 }, color: cssVar("var(--text-muted)") } },
        tooltip: {
          callbacks: {
            label: (context) => {
              if (!hideValues) return `${context.label}: ${formatRupee(context.parsed)}`;
              const sum = context.dataset.data.reduce((s, v) => s + (v || 0), 0);
              const pct = sum ? Math.round((context.parsed / sum) * 100) : 0;
              return `${context.label}: ${pct}%`;
            }
          }
        }
      }
    }
  });
}

function cssVar(v) {
  if (!v.startsWith("var(")) return v;
  const name = v.slice(4, -1);
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#6C5CE7";
}

// ---------------------------------------------------------------------------
// Top categories
// ---------------------------------------------------------------------------

function renderTopCategories() {
  const grouped = groupByCategory(currentExpenses).slice(0, 6);
  const max = grouped[0]?.total || 1;
  const grandTotal = currentExpenses.reduce((s, e) => s + (e.amount || 0), 0) || 1;
  els.topCategoriesList.innerHTML = grouped.map(({ category, total }) => {
    const pct = Math.round((total / grandTotal) * 100);
    return `
    <div class="top-cat-row" data-open-category="${escapeHtml(category)}">
      <span class="top-cat-row__icon" aria-hidden="true">${categoryEmoji(category)}</span>
      <div class="top-cat-row__body">
        <div class="top-cat-row__head">
          <span class="top-cat-row__name">${escapeHtml(category)}</span>
          <span class="numeric top-cat-row__amount">${formatRupee(total)}</span>
        </div>
        <div class="top-cat-row__bar-track"><div class="top-cat-row__bar-fill" style="width:${(total / max) * 100}%"></div></div>
      </div>
      <span class="top-cat-row__pct">${pct}%</span>
    </div>`;
  }).join("") || `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses this month.</p>`;

  els.topCategoriesList.querySelectorAll("[data-open-category]").forEach(row => {
    row.addEventListener("click", () => openCategoryDetail(row.dataset.openCategory));
  });
}

// ---------------------------------------------------------------------------
// Recent transactions (reuses currentExpenses — same data as Expense Summary)
// ---------------------------------------------------------------------------

function renderRecentTransactions() {
  const el = document.getElementById("recentTransactionsList");
  if (!el) return;
  const recent = [...currentExpenses]
    .sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")))
    .slice(0, 5);

  // View-only widget: the Dashboard's Recent Transactions card is a glance
  // summary, not an editing surface. Editing still exists where it belongs
  // — Expense Summary's Daily Timeline rows and the Ledger — so no data is
  // hidden, this card just no longer opens the edit popup on click.
  el.innerHTML = recent.map(item => `
    <div class="timeline-item">
      <div class="timeline-item__icon">${categoryIcon(item.category)}</div>
      <div class="timeline-item__body">
        <div class="timeline-item__cat">${escapeHtml(item.category)} <span class="occurrence-badge">(${categoryOccurrenceCount(currentExpenses, item.category)})</span></div>
        <div class="timeline-item__note">${escapeHtml(item.note || "")}</div>
      </div>
      <div class="timeline-item__meta">
        <div class="timeline-item__amount numeric">${formatRupee(item.amount)}</div>
        <div class="timeline-item__time">${item.time || ""}</div>
      </div>
    </div>
  `).join("") || emptyMsg();
}

/** Simple category → emoji mapping for the Recent Transactions list icons —
 * display-only, doesn't affect stored category values or any calculation. */
function categoryIcon(category) {
  const key = (category || "").toLowerCase();
  if (key.includes("food") || key.includes("dining")) return "🍔";
  if (key.includes("grocery")) return "🛒";
  if (key.includes("fuel") || key.includes("transport")) return "⛽";
  if (key.includes("rent") || key.includes("home")) return "🏠";
  if (key.includes("bill") || key.includes("utilit")) return "🧾";
  if (key.includes("shop")) return "🛍️";
  if (key.includes("health")) return "💊";
  return "💳";
}

// ---------------------------------------------------------------------------
// Shared analytics building blocks (Search Analytics + Category Detail both
// reuse these) — Total / Count / Average / Highest / Lowest, a trend series,
// a compact transaction table, and gentle count-up + fade-in animation.
// ---------------------------------------------------------------------------

function computeRowStats(rows) {
  if (!rows.length) return { total: 0, count: 0, average: 0, highest: null, lowest: null, series: [] };
  const total = rows.reduce((s, r) => s + (r.amount || 0), 0);
  const sorted = [...rows].sort((a, b) => b.amount - a.amount);
  const byDate = groupByDate(rows).map(g => g.total).reverse();
  return {
    total,
    count: rows.length,
    average: total / rows.length,
    highest: sorted[0],
    lowest: sorted[sorted.length - 1],
    series: byDate
  };
}

/** Renders just the five stat-card elements (Total / Transactions / Average /
 * Highest / Lowest), each with a faded background line graph — same visual
 * language as the KPI hero cards above. Returns a bare fragment, NOT wrapped
 * in its own `.stat-card-row`. Only remaining caller is the category-detail
 * popup (openCategoryDetail via statCardRowHtml) — the Expense Summary
 * section itself now uses the single `.es-hero2` card instead. */
function statCardsFragment(stats) {
  const spark = (color) => stats.series.length > 1
    ? `<div class="stat-card-mini__bg">${buildSparkline(stats.series, cssVar(color))}</div>`
    : "";
  const cards = [
    { label: "Total Amount", value: stats.total, icon: "payments", color: "var(--accent-primary)" },
    { label: "Transactions", value: stats.count, icon: "receipt_long", color: "var(--accent-info)", raw: true },
    { label: "Average", value: stats.average, icon: "equalizer", color: "var(--accent-warning)" },
    { label: "Highest", value: stats.highest ? stats.highest.amount : 0, icon: "arrow_upward", color: "var(--accent-danger)" },
    { label: "Lowest", value: stats.lowest ? stats.lowest.amount : 0, icon: "arrow_downward", color: "var(--accent-success)" }
  ];
  return cards.map((c, i) => `
    <div class="stat-card-mini" style="animation-delay:${i * 40}ms">
      ${spark(c.color)}
      <span class="stat-card-mini__icon material-symbols-rounded" style="color:${cssVar(c.color)}">${c.icon}</span>
      <span class="stat-card-mini__label">${c.label}</span>
      <span class="stat-card-mini__value numeric" data-countup="${c.raw ? c.value : Math.round(c.value)}" data-countup-prefix="${c.raw ? "" : "₹"}">${c.raw ? c.value : formatRupee(c.value)}</span>
    </div>
  `).join("");
}

/** Same cards, wrapped in their own `.stat-card-row` grid — for callers
 * building a panel from scratch inline (Search Analytics, Category Detail),
 * where no `.stat-card-row` container already exists in the HTML. */
function statCardRowHtml(stats, idPrefix) {
  return `<div class="stat-card-row" id="${idPrefix}StatRow">${statCardsFragment(stats)}</div>`;
}

/** Groups rows by day and returns an ascending series suitable for a trend
 * chart — used as the "Monthly Trend" graph for both search results and a
 * single category (the two months of data already loaded client-side is
 * the same window the rest of the Expense Summary section works within). */
function monthlyTrendSeries(rows) {
  return groupByDate(rows).map(g => ({ label: shortDate(g.date), total: g.total })).reverse();
}

/** Compact Date / Category / Notes / Amount table used by both the search
 * analytics panel and the category detail view (spec also asked for a
 * "Wallet" column, but wallets are a ledger-level concept in this app's data
 * model — expenses carry no per-row wallet field — so it's omitted rather
 * than fabricated). */
function renderTxTable(el, rows) {
  if (!el) return;
  const sorted = [...rows].sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
  el.innerHTML = sorted.map(item => `
    <div class="analytics-tx-row" data-edit-id="${item.id}">
      <span class="analytics-tx-row__date">${shortDate(item.date)}</span>
      <span class="analytics-tx-row__cat">${categoryEmoji(item.category)} ${escapeHtml(item.category)}</span>
      <span class="analytics-tx-row__note">${escapeHtml(item.note || "")}</span>
      <span class="analytics-tx-row__amount numeric">${formatRupee(item.amount)}</span>
    </div>
  `).join("") || emptyMsg();
  el.querySelectorAll("[data-edit-id]").forEach(row => {
    row.addEventListener("click", () => openEditPopup(row.dataset.editId));
  });
}

/** Lightweight count-up for stat values — respects prefers-reduced-motion
 * and just snaps to the final value there. No animation library. */
function animateCountUps(container) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  container.querySelectorAll("[data-countup]").forEach(el => {
    const target = Number(el.dataset.countup) || 0;
    const prefix = el.dataset.countupPrefix || "";
    if (reduce) return;
    const duration = 500;
    const start = performance.now();
    function tick(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.round(target * eased);
      el.textContent = prefix ? prefix + val.toLocaleString("en-IN") : val.toLocaleString("en-IN");
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

/** Auto-generated insight sentences for a search/category result set —
 * derived entirely from the rows passed in, mirroring the style of
 * buildInsightCards() but scoped to this smaller slice of data. */
function buildRowInsights(rows, allRowsForComparison) {
  if (!rows.length) return [];
  const insights = [];
  const stats = computeRowStats(rows);

  // Trend vs the same slice last month (best-effort: matches by category
  // within the previous month's already-fetched rows).
  const categories = new Set(rows.map(r => r.category));
  if (categories.size === 1 && previousExpenses.length) {
    const cat = [...categories][0];
    const prevTotal = previousExpenses.filter(e => e.category === cat).reduce((s, e) => s + e.amount, 0);
    if (prevTotal > 0) {
      const pct = Math.round(((stats.total - prevTotal) / prevTotal) * 100);
      if (pct !== 0) insights.push(`${pct > 0 ? "↑" : "↓"} Spending ${pct > 0 ? "increased" : "reduced"} ${Math.abs(pct)}% vs last month`);
    }
  }

  insights.push(`Purchased ${stats.count} time${stats.count === 1 ? "" : "s"}`);

  const dates = [...new Set(rows.map(r => r.date))].sort();
  if (dates.length > 1) {
    const first = new Date(dates[0] + "T00:00:00");
    const last = new Date(dates[dates.length - 1] + "T00:00:00");
    const spanDays = Math.max(1, Math.round((last - first) / 86400000));
    insights.push(`Average every ${(spanDays / (dates.length - 1)).toFixed(1)} days`);
  }

  const weekdayTotals = new Map();
  for (const r of rows) {
    const wd = new Date(r.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long" });
    weekdayTotals.set(wd, (weekdayTotals.get(wd) || 0) + r.amount);
  }
  const topWeekday = [...weekdayTotals.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topWeekday) insights.push(`Highest spending day: ${topWeekday[0]}`);

  if (stats.highest) insights.push(`Largest purchase ${formatRupee(stats.highest.amount)}`);

  return insights;
}

// ---------------------------------------------------------------------------
// Expense summary (Date Wise / Category Wise, search, highest/lowest, edit)
// ---------------------------------------------------------------------------

function wireSummaryToggle() {
  els.toggleDateWise.addEventListener("click", () => setSummaryMode("date"));
  els.toggleCategoryWise.addEventListener("click", () => setSummaryMode("category"));
  // Keep the sliding indicator aligned on resize (button widths can reflow).
  // rAF-throttled so a burst of resize events (dragging a window edge,
  // rotating a device) collapses to one read/write per frame instead of
  // one per event — avoids layout thrashing.
  window.addEventListener("resize", rafThrottle(positionSegmentIndicator));
  requestAnimationFrame(() => positionSegmentIndicator());
}
function setSummaryMode(mode) {
  summaryMode = mode;
  els.toggleDateWise.setAttribute("aria-selected", String(mode === "date"));
  els.toggleCategoryWise.setAttribute("aria-selected", String(mode === "category"));
  positionSegmentIndicator();
  renderSummary();
}
/** Premium segmented control: slides a pill behind the active button instead
 * of just recoloring it — measured off the real button so it works at any
 * width (desktop and mobile) without hardcoded percentages. */
function positionSegmentIndicator() {
  if (!els.segmentIndicator) return;
  const activeBtn = summaryMode === "date" ? els.toggleDateWise : els.toggleCategoryWise;
  if (!activeBtn) return;
  els.segmentIndicator.style.width = activeBtn.offsetWidth + "px";
  els.segmentIndicator.style.transform = `translateX(${activeBtn.offsetLeft - 4}px)`;
}

// ---------------------------------------------------------------------------
// Date range filter (Today / Yesterday / 7D / 30D / This Month / Last Month /
// Custom) — layered purely on top of the already-fetched rawCurrentRows +
// rawPreviousRows (current + previous month), so it needs no extra network
// call. Ranges are clamped to whatever those two months actually cover.
// ---------------------------------------------------------------------------

function wireDateRange() {
  if (!els.dateRangeSelect) return;
  // Reuse the exact same popover calendar used everywhere else in the app
  // (expense entry, planning) instead of the native browser date picker —
  // the underlying <input type="date"> stays the source of truth and keeps
  // firing the "change" events wired below, initDatePicker only adds a
  // visible trigger + popover on top of it.
  initDatePicker(els.dateRangeStart);
  initDatePicker(els.dateRangeEnd);
  els.dateRangeSelect.addEventListener("change", () => {
    dateRangeMode = els.dateRangeSelect.value;
    els.dateRangeCustom.hidden = dateRangeMode !== "custom";
    if (dateRangeMode === "custom") {
      if (!customRangeStart) customRangeStart = selectedMonth + "-01";
      if (!customRangeEnd) customRangeEnd = todayYyyyMmDd();
      els.dateRangeStart.value = customRangeStart;
      els.dateRangeEnd.value = customRangeEnd;
    }
    syncFilterToolbarUI();
    renderSummary();
  });
  els.dateRangeStart.addEventListener("change", () => {
    customRangeStart = els.dateRangeStart.value;
    if (dateRangeMode === "custom") renderSummary();
  });
  els.dateRangeEnd.addEventListener("change", () => {
    customRangeEnd = els.dateRangeEnd.value;
    if (dateRangeMode === "custom") renderSummary();
  });

  wireFilterToolbar();
  syncFilterToolbarUI();
}

/** Unified filter toolbar wiring — the visible chips and the "Filters"
 * toggle are purely presentational: every chip just sets the hidden native
 * `#dateRangeSelect`'s value and dispatches its existing "change" event, so
 * `dateRangeMode`/`getDateRangeRows()` (the actual filtering logic above)
 * are never touched or duplicated. */
function wireFilterToolbar() {
  els.filterToggleBtn?.addEventListener("click", () => {
    const willOpen = els.filterPanel.hidden;
    els.filterPanel.hidden = !willOpen;
    els.filterToggleBtn.setAttribute("aria-expanded", String(willOpen));
    els.filterToggleBtn.classList.toggle("is-open", willOpen);
  });
  els.dateRangeChips?.querySelectorAll("[data-range]").forEach(chip => {
    chip.addEventListener("click", () => {
      els.dateRangeSelect.value = chip.dataset.range;
      els.dateRangeSelect.dispatchEvent(new Event("change"));
      // Every preset except Custom reads its result immediately, so collapse
      // the panel back down for a snappier feel; Custom needs the date
      // inputs to stay visible while the user fills them in.
      if (chip.dataset.range !== "custom") {
        els.filterPanel.hidden = true;
        els.filterToggleBtn.setAttribute("aria-expanded", "false");
        els.filterToggleBtn.classList.remove("is-open");
      }
    });
  });

  els.filterResetBtn?.addEventListener("click", async () => {
    customRangeStart = "";
    customRangeEnd = "";
    if (els.dateRangeStart) els.dateRangeStart.value = "";
    if (els.dateRangeEnd) els.dateRangeEnd.value = "";
    els.dateRangeSelect.value = "month";
    els.dateRangeSelect.dispatchEvent(new Event("change"));

    els.searchInput.value = "";
    if (els.searchSuggestions) els.searchSuggestions.hidden = true;

    if (ignoreFixedExpenses) {
      ignoreFixedExpenses = false;
      localStorage.setItem("financeos_ignoreFixed", "0");
      if (els.ignoreFixedToggle) els.ignoreFixedToggle.checked = false;
      currentExpenses = applyFixedFilter(rawCurrentRows);
      previousExpenses = applyFixedFilter(rawPreviousRows);
      await refreshAfterFilterChange();
    } else {
      renderSummary();
    }

    els.filterPanel.hidden = true;
    els.filterToggleBtn.setAttribute("aria-expanded", "false");
    els.filterToggleBtn.classList.remove("is-open");
  });
}

/** Reflects `dateRangeMode` onto the chip row + the toggle button's label
 * and "active filter" dot — called once on init and after every mode
 * change, so the visible toolbar always matches the underlying state. */
function syncFilterToolbarUI() {
  els.dateRangeChips?.querySelectorAll("[data-range]").forEach(chip => {
    chip.classList.toggle("is-active", chip.dataset.range === dateRangeMode);
  });
  if (els.filterToggleLabel) els.filterToggleLabel.textContent = DATE_RANGE_LABELS[dateRangeMode] || "Selected Month";
  if (els.filterToggleDot) els.filterToggleDot.hidden = dateRangeMode === "month";
}

/** Base row-set for the Expense Summary section, honoring the date-range
 * control. "month" (default) keeps the existing month-scoped behavior
 * unchanged; every other preset re-derives from the raw fetched rows so
 * toggling it never needs a new Firestore read. */
function getDateRangeRows() {
  if (dateRangeMode === "month") return currentExpenses;

  const combined = applyFixedFilter([...rawPreviousRows, ...rawCurrentRows]);
  const todayStr = todayYyyyMmDd();

  const inRange = (dateStr, start, end) => dateStr >= start && dateStr <= end;

  switch (dateRangeMode) {
    case "today":
      return combined.filter(e => e.date === todayStr);
    case "yesterday": {
      const y = addDaysToYyyyMmDd(todayStr, -1);
      return combined.filter(e => e.date === y);
    }
    case "7d": {
      const start = addDaysToYyyyMmDd(todayStr, -6);
      return combined.filter(e => inRange(e.date, start, todayStr));
    }
    case "30d": {
      const start = addDaysToYyyyMmDd(todayStr, -29);
      return combined.filter(e => inRange(e.date, start, todayStr));
    }
    case "thisMonth":
      return combined.filter(e => e.date.startsWith(currentRealMonth));
    case "lastMonth": {
      const lastMonthKey = shiftedMonthKey(currentRealMonth, -1);
      return combined.filter(e => e.date.startsWith(lastMonthKey));
    }
    case "custom": {
      if (!customRangeStart || !customRangeEnd) return combined;
      const [start, end] = customRangeStart <= customRangeEnd
        ? [customRangeStart, customRangeEnd]
        : [customRangeEnd, customRangeStart];
      return combined.filter(e => inRange(e.date, start, end));
    }
    default:
      return currentExpenses;
  }
}

/** Formats a Date using its LOCAL calendar fields (not toISOString(), which
 * converts to UTC first — for IST users that rolls any time before 5:30am
 * back to the previous day, silently corrupting "today" and date-range
 * math). Use this everywhere a Date needs to become a "YYYY-MM-DD" string. */
function toLocalYyyyMmDd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function todayYyyyMmDd() { return toLocalYyyyMmDd(new Date()); }
function addDaysToYyyyMmDd(yyyyMmDd, delta) {
  const d = new Date(yyyyMmDd + "T00:00:00");
  d.setDate(d.getDate() + delta);
  return toLocalYyyyMmDd(d);
}

// ---------------------------------------------------------------------------
// Category detail overlay
// ---------------------------------------------------------------------------

function wireCategoryDetailOverlay() {
  if (!els.categoryDetailOverlay) return;
  els.closeCategoryDetailBtn.addEventListener("click", closeCategoryDetail);
  els.categoryDetailOverlay.addEventListener("click", (e) => {
    if (e.target === els.categoryDetailOverlay) closeCategoryDetail();
  });
}

function closeCategoryDetail() {
  els.categoryDetailOverlay.classList.remove("popupOpen");
}

/** Opens the detailed analytics view for one category — Total / Count /
 * Average / Highest / Lowest / Trend, plus its monthly trend chart and
 * recent transactions. (Previously also showed a "Wallet Mix" donut, but
 * that was the same household-wide wallet split on every category — not
 * actual per-category data — so it's been dropped.) */
function openCategoryDetail(category) {
  const rows = getDateRangeRows().filter(e => e.category === category);
  const stats = computeRowStats(rows);
  const monthly = monthlyTrendSeries(rows);

  // Thrown away and rebuilt fresh every open (innerHTML) — forget its old
  // Chart.js instance now, or drawChart() will try to "update in place" a
  // chart bound to a canvas that no longer exists in the document (see
  // destroyChart doc).
  destroyChart("categoryDetailTrendChart");

  els.categoryDetailContent.innerHTML = `
    <div class="analytics-header analytics-header--reveal">
      <div class="analytics-header__icon">${categoryEmoji(category)}</div>
      <div>
        <h3 style="margin:0">${escapeHtml(category)}</h3>
        <span style="font-size:var(--fs-caption);color:var(--text-muted)">${rows.length} transaction${rows.length === 1 ? "" : "s"}</span>
      </div>
    </div>
    ${statCardRowHtml(stats, "category-detail")}
    <div class="analytics-trend">
      <h4 class="analytics-section-title">Monthly Trend</h4>
      <canvas id="categoryDetailTrendChart" height="90"></canvas>
    </div>
    <div class="analytics-section">
      <h4 class="analytics-section-title">Recent Transactions</h4>
      <div id="categoryDetailTxList" class="analytics-tx-list"></div>
    </div>
  `;

  renderTxTable(document.getElementById("categoryDetailTxList"), rows);
  animateCountUps(els.categoryDetailContent);

  els.categoryDetailOverlay.classList.add("popupOpen");

  requestAnimationFrame(() => {
    drawChart("categoryDetailTrendChart", "bar", monthly.map(m => m.label), monthly.map(m => m.total), "var(--accent-primary)");
  });
}

/** "Ignore Rent/Wifi" — re-derives the display arrays from the already-
 * fetched raw rows and re-runs the normal render pipeline. No new network
 * call, no change to what's stored in Firestore. */
function wireIgnoreFixedToggle() {
  if (!els.ignoreFixedToggle) return;
  els.ignoreFixedToggle.checked = ignoreFixedExpenses;
  els.ignoreFixedToggle.addEventListener("change", async () => {
    ignoreFixedExpenses = els.ignoreFixedToggle.checked;
    localStorage.setItem("financeos_ignoreFixed", ignoreFixedExpenses ? "1" : "0");
    currentExpenses = applyFixedFilter(rawCurrentRows);
    previousExpenses = applyFixedFilter(rawPreviousRows);
    await refreshAfterFilterChange();
  });
}

async function refreshAfterFilterChange() {
  const mySeq = loadSeq; // no new load started — still guards against a month change racing ahead
  const metrics = await computeDashboardMetrics(selectedMonth, currentExpenses);
  if (mySeq !== loadSeq) return;
  const hasData = currentExpenses.length > 0 || metrics.ledgerRange.length > 0;
  if (!hasData) { renderNoDataState(); return; }
  if (els.chartGrid && els.chartGrid.querySelector(".no-data-state")) {
    els.chartGrid.innerHTML = originalChartGridHtml;
  }
  renderStats(metrics);
  renderCharts(metrics);
  renderTopCategories();
  renderRecentTransactions();
  renderSummary();
  renderInsights(metrics, selectedMonth);
}

function wireSearch() {
  els.searchInput.addEventListener("input", () => {
    renderSearchSuggestions();
    renderSummary();
  });
  els.searchInput.addEventListener("blur", () => {
    // Small delay so a suggestion click registers before the list hides.
    setTimeout(() => { if (els.searchSuggestions) els.searchSuggestions.hidden = true; }, 120);
  });
}

/** Lightweight "search suggestions while typing" — category names from the
 * current range that match what's been typed so far, no extra data source. */
function renderSearchSuggestions() {
  if (!els.searchSuggestions) return;
  const term = els.searchInput.value.trim().toLowerCase();
  if (!term) { els.searchSuggestions.hidden = true; return; }
  const cats = [...new Set(getDateRangeRows().map(e => e.category))]
    .filter(c => c.toLowerCase().includes(term) && c.toLowerCase() !== term)
    .slice(0, 5);
  if (!cats.length) { els.searchSuggestions.hidden = true; return; }
  els.searchSuggestions.hidden = false;
  els.searchSuggestions.innerHTML = cats.map(c => `<button type="button" class="search-suggestions__item">${categoryEmoji(c)} ${escapeHtml(c)}</button>`).join("");
  els.searchSuggestions.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("mousedown", () => {
      els.searchInput.value = btn.textContent.trim().replace(/^\S+\s/, "");
      els.searchSuggestions.hidden = true;
      renderSummary();
    });
  });
}

function renderSummary() {
  const term = els.searchInput.value.trim().toLowerCase();
  const rangeRows = getDateRangeRows();

  // Searching transforms the whole section into a dedicated search
  // dashboard (hero card / trend / purchase history / insights) instead of
  // just filtering the Timeline or Category Analytics view in place.
  if (term) {
    const filtered = rangeRows.filter(e => e.category.toLowerCase().includes(term) || (e.note || "").toLowerCase().includes(term));
    renderSearchAnalytics(filtered, term);
    els.searchAnalyticsPanel.hidden = false;
    els.timelineView.hidden = true;
    els.categoryView.hidden = true;
    return;
  }

  els.searchAnalyticsPanel.hidden = true;
  els.searchAnalyticsPanel.innerHTML = "";

  if (summaryMode === "date") {
    els.timelineView.hidden = false;
    els.categoryView.hidden = true;
    renderTimelineView(rangeRows);
  } else {
    els.timelineView.hidden = true;
    els.categoryView.hidden = false;
    renderCategoryView(rangeRows);
  }
}

/** One premium hero card: a big total with its trend chip, a clearly
 * visible mini trend chart alongside it (not a faint full-bleed background
 * wash), and a row of compact stat chips underneath — shared shape for the
 * Timeline total, a selected Category, and a Search result. */
function heroCardHtml({ label, total, series, metrics, trendPct, trendGoodDirection = "down", prevLabel }) {
  const hasTrend = trendPct !== null && trendPct !== undefined && isFinite(trendPct);
  const hasChart = series && series.length > 1;
  return `
    <div class="es-hero2">
      <div class="es-hero2__top">
        <div class="es-hero2__id">
          <span class="es-hero2__label">${escapeHtml(label)}</span>
          <span class="es-hero2__value numeric" data-countup="${Math.round(total)}" data-countup-prefix="₹">${formatRupee(total)}</span>
          ${hasTrend ? kpiCompareLine(trendPct, trendGoodDirection, prevLabel, true) : ""}
        </div>
        <div class="es-hero2__chart${hasChart ? "" : " is-empty"}" aria-hidden="true">
          ${hasChart ? buildSparkline(series, cssVar("var(--accent-primary)")) : `<span class="material-symbols-rounded">show_chart</span>`}
        </div>
      </div>
      <div class="es-hero2__stats">
        ${metrics.map(m => heroMetricHtml(m)).join("")}
      </div>
    </div>`;
}

function heroMetricHtml(m) {
  let display, countupAttr = "";
  if (m.kind === "percent") {
    display = `${m.value >= 0 ? "+" : ""}${m.value.toFixed(0)}%`;
  } else if (m.kind === "raw") {
    display = String(m.value);
    countupAttr = ` data-countup="${m.value}"`;
  } else {
    display = formatRupee(m.value);
    countupAttr = ` data-countup="${Math.round(m.value)}" data-countup-prefix="₹"`;
  }
  return `
    <div class="es-stat-chip">
      <span class="es-stat-chip__label">${m.label}</span>
      <span class="es-stat-chip__value numeric"${countupAttr}>${display}</span>
    </div>`;
}

// ---------------------------------------------------------------------------
// Timeline view — hero total + expandable Daily Timeline cards
// ---------------------------------------------------------------------------

function renderTimelineView(rows) {
  const stats = computeRowStats(rows);
  const prevLabel = monthShortLabel(shiftedMonthKey(selectedMonth, -1));

  // "Monthly Change" only means something when the range is the selected
  // month itself — every other preset (Today, Last 7 Days, Custom…) has no
  // single well-defined "previous period" to compare against, so the metric
  // is simply omitted rather than compared against the wrong window.
  const prevTotal = previousExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const changePct = (dateRangeMode === "month" && prevTotal > 0) ? ((stats.total - prevTotal) / prevTotal) * 100 : null;

  els.summaryHeroCard.innerHTML = heroCardHtml({
    label: "Total Expense",
    total: stats.total,
    series: stats.series,
    trendPct: changePct,
    trendGoodDirection: "down",
    prevLabel,
    metrics: [
      { label: "Transactions", value: stats.count, kind: "raw" },
      { label: "Average", value: stats.average, kind: "rupee" },
      { label: "Highest", value: stats.highest ? stats.highest.amount : 0, kind: "rupee" },
      { label: "Lowest", value: stats.lowest ? stats.lowest.amount : 0, kind: "rupee" },
      ...(changePct !== null ? [{ label: "Monthly Change", value: Math.round(changePct), kind: "percent" }] : [])
    ]
  });
  animateCountUps(els.summaryHeroCard);

  const groups = groupByDate(rows);
  els.summaryListContainer.innerHTML = groups.map(g => dailyGroupCardHtml(g)).join("") || emptyMsg();
  wireDailyGroupCards();

  renderSmartInsights(els.summaryInsightsPanel, rows);
}

/** One Daily Timeline card, laid out along a vertical rail (a dot per day,
 * connected by a line via CSS) — collapsed shows date/total/count/mini
 * sparkline; expanded reveals a receipt-style Time / Category / Reason /
 * Amount list for that day, with a small icon avatar per row. (No "Wallet"
 * column: expense rows carry no per-row wallet field in this app's data
 * model — see renderTxTable — so it's left out rather than fabricated.) */
function dailyGroupCardHtml(g) {
  const isOpen = expandedDate === g.date;
  const chrono = [...g.items].sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  const series = chrono.map(i => i.amount);
  const balances = isOpen ? getDayBalances(g.date) : null;
  return `
    <div class="es-timeline-row">
      <div class="es-timeline-rail" aria-hidden="true"><span class="es-timeline-rail__dot"></span></div>
      <div class="es-day-card${isOpen ? " is-open" : ""}">
        <button type="button" class="es-day-card__head" data-day-toggle="${g.date}" aria-expanded="${isOpen}">
          <div class="es-day-card__date">
            <span class="es-day-card__date-main">${shortDate(g.date)}</span>
            <span class="es-day-card__date-sub">${new Date(g.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long" })}</span>
          </div>
          <div class="es-day-card__mid">
            <span class="es-day-card__amount numeric">${formatRupee(g.total)}</span>
            <span class="es-day-card__count">${g.items.length} Transaction${g.items.length === 1 ? "" : "s"}</span>
          </div>
          <div class="es-day-card__spark" aria-hidden="true">${series.length > 1 ? buildSparkline(series, cssVar("var(--accent-primary)")) : ""}</div>
          <span class="material-symbols-rounded es-day-card__chevron" aria-hidden="true">expand_more</span>
        </button>
        <div class="es-day-card__body">
          <div class="es-day-card__body-inner">
            ${balances ? `
              <div class="es-day-balance-strip">
                <div class="es-day-balance-strip__item">
                  <span class="es-day-balance-strip__label">Opening Balance</span>
                  <span class="es-day-balance-strip__value numeric">${formatRupee(balances.opening)}</span>
                </div>
                <span class="material-symbols-rounded es-day-balance-strip__arrow" aria-hidden="true">arrow_downward</span>
                <div class="es-day-balance-strip__item">
                  <span class="es-day-balance-strip__label">Expenses</span>
                  <span class="es-day-balance-strip__value numeric es-day-balance-strip__value--expense">−${formatRupee(g.total)}</span>
                </div>
                <span class="material-symbols-rounded es-day-balance-strip__arrow" aria-hidden="true">arrow_downward</span>
                <div class="es-day-balance-strip__item">
                  <span class="es-day-balance-strip__label">Closing Balance</span>
                  <span class="es-day-balance-strip__value numeric">${formatRupee(balances.closing)}</span>
                </div>
              </div>` : ""}
            ${chrono.map(item => `
              <div class="es-day-receipt-row" data-edit-id="${item.id}">
                <span class="es-day-receipt-row__avatar" aria-hidden="true">${categoryEmoji(item.category)}</span>
                <div class="es-day-receipt-row__mid">
                  <span class="es-day-receipt-row__cat">${escapeHtml(item.category)}</span>
                  <span class="es-day-receipt-row__note">${escapeHtml(item.note || "—")}${item.time ? ` · ${item.time}` : ""}</span>
                </div>
                <span class="es-day-receipt-row__amount numeric">${formatRupee(item.amount)}</span>
              </div>`).join("")}
          </div>
        </div>
      </div>
    </div>`;
}

function wireDailyGroupCards() {
  els.summaryListContainer.querySelectorAll("[data-day-toggle]").forEach(btn => {
    btn.addEventListener("click", () => {
      const day = btn.dataset.dayToggle;
      expandedDate = expandedDate === day ? null : day; // opening a day closes whichever one was open
      renderSummary();
    });
  });
  els.summaryListContainer.querySelectorAll("[data-edit-id]").forEach(row => {
    row.addEventListener("click", (e) => { e.stopPropagation(); openEditPopup(row.dataset.editId); });
  });
}

// ---------------------------------------------------------------------------
// Category Analytics view — scrollable chips + per-category hero/trend/list
// ---------------------------------------------------------------------------

function renderCategoryView(rows) {
  const orderedCats = groupByCategory(rows).map(g => g.category); // real usage order, highest total first
  if (!selectedAnalyticsCategory || !orderedCats.includes(selectedAnalyticsCategory)) {
    selectedAnalyticsCategory = orderedCats[0] || null;
  }

  els.categoryChipsRow.innerHTML = orderedCats.map(cat => `
    <button type="button" class="es-chip${cat === selectedAnalyticsCategory ? " is-active" : ""}" data-cat="${escapeHtml(cat)}">
      <span aria-hidden="true">${categoryEmoji(cat)}</span> ${escapeHtml(cat)}
    </button>
  `).join("") || `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses in this range.</p>`;
  els.categoryChipsRow.querySelectorAll("[data-cat]").forEach(chip => {
    chip.addEventListener("click", () => { selectedAnalyticsCategory = chip.dataset.cat; renderSummary(); });
  });

  if (!selectedAnalyticsCategory) {
    els.categoryHeroCard.innerHTML = "";
    els.categoryTrendCard.hidden = true;
    els.categoryRecentList.innerHTML = emptyMsg();
    renderSmartInsights(els.categoryInsightsPanel, []);
    return;
  }

  const catRows = rows.filter(r => r.category === selectedAnalyticsCategory);
  const stats = computeRowStats(catRows);
  const prevCatTotal = previousExpenses.filter(e => e.category === selectedAnalyticsCategory).reduce((s, e) => s + e.amount, 0);
  const growthPct = prevCatTotal > 0 ? ((stats.total - prevCatTotal) / prevCatTotal) * 100 : null;
  const prevLabel = monthShortLabel(shiftedMonthKey(selectedMonth, -1));

  els.categoryHeroCard.innerHTML = heroCardHtml({
    label: selectedAnalyticsCategory,
    total: stats.total,
    series: stats.series,
    trendPct: growthPct,
    trendGoodDirection: "down",
    prevLabel,
    metrics: [
      { label: "Transactions", value: stats.count, kind: "raw" },
      { label: "Average", value: stats.average, kind: "rupee" },
      { label: "Highest", value: stats.highest ? stats.highest.amount : 0, kind: "rupee" },
      { label: "Lowest", value: stats.lowest ? stats.lowest.amount : 0, kind: "rupee" },
      ...(growthPct !== null ? [{ label: "Monthly Growth", value: Math.round(growthPct), kind: "percent" }] : [])
    ]
  });
  animateCountUps(els.categoryHeroCard);

  const monthly = monthlyTrendSeries(catRows);
  els.categoryTrendCard.hidden = monthly.length < 2;
  if (monthly.length >= 2) {
    // These two charts can be the very first chart the user asks for (e.g.
    // switching to Category Analytics before the Dashboard's own charts —
    // Wallet Allocation, Daily Flow, etc. — have finished lazy-loading
    // Chart.js), so they need the same ensureChartJs() guard renderCharts()
    // uses rather than assuming `Chart` is already defined.
    ensureChartJs().then(() => {
      requestAnimationFrame(() => drawChart("categoryTrendChart", "bar", monthly.map(m => m.label), monthly.map(m => m.total), "var(--accent-primary)"));
    }).catch(err => console.error(err));
  }

  els.categoryRecentTitle.textContent = `Recent Purchases (${catRows.length})`;
  renderTxTable(els.categoryRecentList, catRows);

  renderSmartInsights(els.categoryInsightsPanel, catRows);
}

/** Infers a display icon/tone for one insight sentence from buildRowInsights()
 * — purely presentational (which icon a sentence gets), never changes what
 * insights are generated or their values. Falls back to a neutral icon for
 * any sentence shape not recognized here. */
/** Splits one buildRowInsights() sentence into a premium card's parts —
 * icon, tone (color indicator), a short title and the descriptive body —
 * without changing what data is generated, only how it is displayed. Falls
 * back to a generic "Insight" title for any sentence shape not recognized. */
function insightMeta(text) {
  let m;
  if ((m = text.match(/^([↑↓]) Spending (increased|reduced) (\d+)% vs last month$/))) {
    const up = m[1] === "↑";
    return {
      icon: up ? "trending_up" : "trending_down",
      tone: up ? "warn" : "good",
      title: "Spending Trend",
      value: `${up ? "+" : "-"}${m[3]}%`,
      text: "Compared with the same category last month."
    };
  }
  if ((m = text.match(/^Purchased (\d+) times?$/))) {
    return { icon: "shopping_bag", tone: "neutral", title: "Purchase Frequency", value: m[1], text: "Transactions in this range." };
  }
  if ((m = text.match(/^Average every ([\d.]+) days$/))) {
    return { icon: "event_repeat", tone: "neutral", title: "Purchase Rhythm", value: `${m[1]}d`, text: "Average gap between purchases." };
  }
  if ((m = text.match(/^Highest spending day: (.+)$/))) {
    return { icon: "calendar_month", tone: "neutral", title: "Peak Spending Day", value: m[1], text: "Day of the week with the most spend." };
  }
  if ((m = text.match(/^Largest purchase (.+)$/))) {
    return { icon: "payments", tone: "neutral", title: "Largest Purchase", value: m[1], text: "Single highest transaction in range." };
  }
  return { icon: "insights", tone: "neutral", title: "Insight", value: "", text };
}

/** Premium "Smart Insights" side panel — reuses buildRowInsights() so every
 * card is derived from the rows actually on screen, in Timeline, Category
 * Analytics, or a search result alike. Each card: icon, title, short
 * description and a value badge with a color indicator (spec). */
function renderSmartInsights(container, rows) {
  if (!container) return;
  const insights = buildRowInsights(rows);
  container.innerHTML = `
    <h4 class="analytics-section-title es-insights-card__title">
      <span class="material-symbols-rounded" aria-hidden="true">tips_and_updates</span>Smart Insights
    </h4>
    ${insights.length
      ? `<div class="es-insight-list">${insights.map(i => {
          const meta = insightMeta(i);
          return `
            <div class="es-insight-chip es-insight-chip--${meta.tone}">
              <span class="es-insight-chip__icon material-symbols-rounded" aria-hidden="true">${meta.icon}</span>
              <div class="es-insight-chip__body">
                <span class="es-insight-chip__title">${escapeHtml(meta.title)}</span>
                <span class="es-insight-chip__text">${escapeHtml(meta.text)}</span>
              </div>
              ${meta.value ? `<span class="es-insight-chip__value">${escapeHtml(meta.value)}</span>` : ""}
            </div>`;
        }).join("")}</div>`
      : `<p style="color:var(--text-muted);font-size:var(--fs-caption)">Not enough data yet for insights.</p>`}
  `;
}

/** How many rows in `rows` belong to `category` — backs the "(N)" occurrence
 * badge requested next to every category/reason shown in the Summary and
 * Recent Transactions lists. */
function categoryOccurrenceCount(rows, category) {
  return rows.filter(r => r.category === category).length;
}

/** Full search dashboard shown while a search term is active — a hero card
 * (Total / Transactions / Average / Highest / Lowest), a Monthly Trend
 * chart, the matching Purchase History, and a Smart Insights panel. Replaces
 * the Timeline/Category Analytics views entirely rather than just filtering
 * a list in place, per the "search transforms into analytics" behaviour. */
function renderSearchAnalytics(rows, term) {
  const stats = computeRowStats(rows);
  const monthly = monthlyTrendSeries(rows);

  // Same reasoning as openCategoryDetail(): this canvas is recreated fresh
  // on every keystroke/search, so the old Chart.js instance must be
  // forgotten before drawChart() runs again, or the second search onward
  // "updates" a chart bound to a canvas that no longer exists.
  destroyChart("searchTrendChart");

  els.searchAnalyticsPanel.innerHTML = `
    <div class="analytics-header analytics-header--reveal">
      <span class="material-symbols-rounded" aria-hidden="true">manage_search</span>
      <div>
        <h3 style="margin:0">"${escapeHtml(term)}"</h3>
        <span style="font-size:var(--fs-caption);color:var(--text-muted)">${stats.count} matching transaction${stats.count === 1 ? "" : "s"}</span>
      </div>
    </div>
    <div class="es-layout">
      <div class="es-main">
        <div id="searchHeroCard"></div>
        ${monthly.length > 1 ? `
        <div class="es-trend-card">
          <h4 class="analytics-section-title">Trend</h4>
          <canvas id="searchTrendChart" height="90"></canvas>
        </div>` : ""}
        <div class="es-recent-card">
          <h4 class="analytics-section-title">Purchase History</h4>
          <div id="searchTxList" class="analytics-tx-list"></div>
        </div>
      </div>
      <aside class="es-aside">
        <div id="searchInsightsPanel" class="es-insights-card"></div>
      </aside>
    </div>
  `;

  const heroEl = document.getElementById("searchHeroCard");
  heroEl.innerHTML = heroCardHtml({
    label: `"${term}"`,
    total: stats.total,
    series: stats.series,
    metrics: [
      { label: "Transactions", value: stats.count, kind: "raw" },
      { label: "Average", value: stats.average, kind: "rupee" },
      { label: "Highest", value: stats.highest ? stats.highest.amount : 0, kind: "rupee" },
      { label: "Lowest", value: stats.lowest ? stats.lowest.amount : 0, kind: "rupee" }
    ]
  });
  animateCountUps(heroEl);
  renderTxTable(document.getElementById("searchTxList"), rows);
  renderSmartInsights(document.getElementById("searchInsightsPanel"), rows);

  if (monthly.length > 1) {
    requestAnimationFrame(() => {
      drawChart("searchTrendChart", "bar", monthly.map(m => m.label), monthly.map(m => m.total), "var(--accent-info)");
    });
  }
}

/** Looks up the emoji already defined for this category in categories.js —
 * purely decorative (list-row avatar), falls back to a generic tag icon for
 * custom/unknown categories. */
function categoryEmoji(category) {
  const match = DEFAULT_CATEGORIES.find(c => c.key.toLowerCase() === (category || "").toLowerCase());
  return match ? match.emoji : "🏷";
}

function emptyMsg() {
  return `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses match.</p>`;
}

/** Firebase isn't configured at all (IS_CONFIG_PLACEHOLDER) — nothing will
 * ever load, so every skeleton placeholder needs to be cleared right away
 * rather than left spinning forever. Reuses renderNoDataState() (the same
 * "no data for this month" treatment already used elsewhere) so every
 * container — KPI grid, Top Categories, Recent Transactions, AI Insights,
 * Monthly Insights, Expense Summary — gets the same consistent, already
 * finished empty-state design instead of a bespoke one-off message. */
function renderEmptyState() {
  renderNoDataState();
}

// ---------------------------------------------------------------------------
// Edit expense popup
// ---------------------------------------------------------------------------

function wireEditPopup() {
  els.cancelEditBtn.addEventListener("click", closeEditPopup);
  els.saveEditBtn.addEventListener("click", async () => {
    if (!editingExpenseId) return;
    const amount = parseFloat(els.editAmount.value);
    if (!amount || amount <= 0) { showToast("Enter Amount", "error"); return; }
    els.saveEditBtn.disabled = true;
    try {
      await updateExpense(editingExpenseId, {
        amount,
        category: els.editCategory.value.trim(),
        note: els.editNote.value.trim()
      });
      showToast("Expense Updated", "success");
      closeEditPopup();
    } catch (err) {
      console.error(err);
      showToast("Update failed", "error");
    } finally {
      els.saveEditBtn.disabled = false;
    }
  });
}

function openEditPopup(id) {
  const item = currentExpenses.find(e => e.id === id);
  if (!item) return;
  editingExpenseId = id;
  els.editAmount.value = item.amount;
  els.editCategory.value = item.category;
  els.editNote.value = item.note || "";
  els.editOverlay.classList.add("popupOpen");
}

function closeEditPopup() {
  els.editOverlay.classList.remove("popupOpen");
  editingExpenseId = null;
}

// ---------------------------------------------------------------------------
// AI Insights panel (reuses the same insight fields as Monthly Insights below,
// just phrased as short sentences instead of separate stat cards)
// ---------------------------------------------------------------------------

function renderAiInsightsPanel(c, ledgerVisible) {
  const el = document.getElementById("aiInsightsList");
  if (!el) return;
  if (c.empty) { el.innerHTML = emptyMsg(); return; }

  const items = [];
  if (c.highestCategory) {
    items.push({ icon: "🏷️", text: `Your highest spend this month is ${escapeHtml(c.highestCategory.category)} at ${formatRupee(c.highestCategory.total)}.` });
  }
  items.push({ icon: "🔥", text: `You're averaging ${formatRupee(c.cashBurnRate)} per day in expenses.` });
  if (ledgerVisible && c.savingRate !== null) {
    items.push({
      icon: "💰",
      text: c.savingRate >= 0
        ? `You've kept ${c.savingRate}% of your estimated income this month.`
        : `You're spending beyond your estimated income this month.`
    });
  }
  if (ledgerVisible && c.advice) {
    items.push({ icon: "💡", text: escapeHtml(c.advice) });
  }

  el.innerHTML = items.map(i => `
    <div class="insight-item">
      <div class="insight-item__icon">${i.icon}</div>
      <span class="insight-item__text">${i.text}</span>
    </div>
  `).join("") || emptyMsg();
}

// ---------------------------------------------------------------------------
// Monthly insights
// ---------------------------------------------------------------------------

function renderInsights(metrics, month) {
  const isCurrentMonth = month === currentRealMonth;
  const c = buildInsightCards(currentExpenses, previousExpenses, metrics, month, isCurrentMonth);
  const ledgerVisible = showLedgerWidgets();
  renderAiInsightsPanel(c, ledgerVisible);

  if (c.empty) {
    els.insightGrid.innerHTML = `<div class="no-data-state"><span class="no-data-state__icon">📭</span><span>No Data Available</span></div>`;
    return;
  }

  const scoreClass = c.expenseScore >= 70 ? "good" : c.expenseScore >= 40 ? "moderate" : "bad";

  // Highest/Lowest Spending Day — grouped straight off the same currentExpenses
  // array every other Monthly Insights card already uses, no new fetch.
  const dayTotals = groupByDate(currentExpenses);
  const highestDay = dayTotals.length ? [...dayTotals].sort((a, b) => b.total - a.total)[0] : null;
  const lowestDay = dayTotals.length ? [...dayTotals].sort((a, b) => a.total - b.total)[0] : null;

  // Month-over-month total trend — same formula as the Total Expense KPI
  // card above, surfaced here too so Monthly Insights reads as a complete
  // premium summary on its own.
  const prevMonthTotal = previousExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const currMonthTotal = currentExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const trendPct = prevMonthTotal > 0 ? Math.round(((currMonthTotal - prevMonthTotal) / prevMonthTotal) * 100) : null;
  const trendGood = trendPct !== null && trendPct <= 0;

  const cards = [];

  // Expense Score, Saving Rate, Predicted Month End and Spending Advice are
  // all derived from Ledger balances/flow — only meaningful for "My
  // Expenses". Wife/All Expenses views keep the purely expense-based cards.
  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card" style="--insight-accent:var(--accent-${scoreClass === "good" ? "success" : scoreClass === "moderate" ? "warning" : "danger"})">
        <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">speed</span>Expense Score</span>
        <span class="insight-card__value">${c.expenseScore}<span style="font-size:var(--fs-caption);font-weight:600">/100</span></span>
        <div class="insight-score-bar"><div class="insight-score-bar__fill insight-score-bar__fill--${scoreClass}" style="width:${c.expenseScore}%"></div></div>
        <span class="insight-card__sub">${c.expenseScoreLabel}</span>
      </div>`);

    cards.push(`
      <div class="insight-card" style="--insight-accent:var(--accent-success)">
        <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">savings</span>Saving Rate</span>
        <span class="insight-card__value">${c.savingRate === null ? "—" : c.savingRate + "%"}</span>
        <span class="insight-card__sub">${c.savingRate === null ? "Not enough data" : (c.savingRate >= 0 ? "of estimated income kept" : "spent beyond income")}</span>
      </div>`);
  }

  cards.push(`
    <div class="insight-card" style="--insight-accent:var(--accent-primary)">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">sell</span>Largest Category</span>
      <span class="insight-card__value" style="font-size:var(--fs-h3)">${c.highestCategory ? escapeHtml(c.highestCategory.category) : "—"}</span>
      <span class="insight-card__sub">${c.highestCategory ? formatRupee(c.highestCategory.total) + " this month" : "No expenses yet"}</span>
    </div>`);

  cards.push(`
    <div class="insight-card" style="--insight-accent:var(--accent-danger)">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">trending_up</span>Highest Spending Day</span>
      <span class="insight-card__value" style="font-size:var(--fs-h3)">${highestDay ? shortDate(highestDay.date) : "—"}</span>
      <span class="insight-card__sub">${highestDay ? formatRupee(highestDay.total) + " spent" : "No expenses yet"}</span>
    </div>`);

  cards.push(`
    <div class="insight-card" style="--insight-accent:var(--accent-success)">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">trending_down</span>Lowest Spending Day</span>
      <span class="insight-card__value" style="font-size:var(--fs-h3)">${lowestDay ? shortDate(lowestDay.date) : "—"}</span>
      <span class="insight-card__sub">${lowestDay ? formatRupee(lowestDay.total) + " spent" : "No expenses yet"}</span>
    </div>`);

  cards.push(`
    <div class="insight-card" style="--insight-accent:var(--accent-info)">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">${trendPct === null ? "trending_flat" : trendPct > 0 ? "trending_up" : "trending_down"}</span>Trend</span>
      <span class="insight-card__value">${trendPct === null ? "—" : `${trendPct > 0 ? "+" : ""}${trendPct}%`}</span>
      <span class="insight-card__sub">${trendPct === null ? "Not enough data" : (trendGood ? "Lower than last month" : "Higher than last month")}</span>
    </div>`);

  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card" style="--insight-accent:var(--accent-warning)">
        <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">event_upcoming</span>Predicted Month End</span>
        <span class="insight-card__value">${formatRupee(c.projectedClosingBalance)}</span>
        <span class="insight-card__sub">${c.isProjection ? `Est. total spend ${formatRupee(c.projectedExpense)}` : "Actual month-end balance"}</span>
      </div>`);
  }

  cards.push(`
    <div class="insight-card" style="--insight-accent:var(--accent-warning)">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">local_fire_department</span>Cash Burn Rate</span>
      <span class="insight-card__value">${formatRupee(c.cashBurnRate)}<span style="font-size:var(--fs-caption);font-weight:600">/day</span></span>
      <span class="insight-card__sub">Average daily expense</span>
    </div>`);

  cards.push(`
    <div class="insight-card insight-card--top5">
      <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">emoji_events</span>Top 5 Expenses</span>
      ${c.top5.length ? c.top5.map((e, i) => `
        <div class="insight-top5-row">
          <span style="display:flex;align-items:center"><span class="insight-top5-row__rank">${i + 1}</span>${escapeHtml(e.category)}${e.note ? " · " + escapeHtml(e.note) : ""}</span>
          <span class="numeric" style="font-weight:700">${formatRupee(e.amount)}</span>
        </div>`).join("") : `<span class="insight-card__sub">No expenses yet</span>`}
    </div>`);

  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card insight-card--advice">
        <span class="insight-card__label"><span class="insight-card__icon material-symbols-rounded">lightbulb</span>Spending Advice</span>
        <span style="font-size:var(--fs-body)">${escapeHtml(c.advice)}</span>
      </div>`);
  }

  els.insightGrid.innerHTML = cards.join("");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Collapses a high-frequency event (resize, scroll) down to at most once
 * per animation frame — avoids running layout-reading/writing handlers
 * more often than the browser can actually paint. */
function rafThrottle(fn) {
  let ticking = false;
  return (...args) => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      fn(...args);
    });
  };
}

function todayYyyyMm() { return toLocalYyyyMmDd(new Date()).slice(0, 7); }
function shiftedMonthKey(yyyyMm, delta) {
  const [y, m] = yyyyMm.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shortDate(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
function longDate(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}
function formatRupee(n) { return "₹" + Math.round(n || 0).toLocaleString("en-IN"); }
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}