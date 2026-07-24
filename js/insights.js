/* ==========================================================================
   INSIGHTS — derived entirely from the two months of expense arrays passed
   in. No fixed/hardcoded categories or values, per spec.
   ========================================================================== */

function sumByCategory(expenses) {
  const map = new Map();
  for (const e of expenses) {
    map.set(e.category, (map.get(e.category) || 0) + e.amount);
  }
  return map;
}

function countByKey(expenses, keyFn) {
  const map = new Map();
  for (const e of expenses) {
    const k = keyFn(e);
    map.set(k, (map.get(k) || 0) + 1);
  }
  return map;
}

/**
 * @param {object[]} currentMonth
 * @param {object[]} previousMonth
 */
export function buildMonthlyInsights(currentMonth, previousMonth) {
  const currTotals = sumByCategory(currentMonth);
  const prevTotals = sumByCategory(previousMonth);

  const deltas = [...currTotals.entries()].map(([category, curr]) => {
    const prev = prevTotals.get(category) || 0;
    const pct = prev === 0 ? (curr > 0 ? 100 : 0) : Math.round(((curr - prev) / prev) * 100);
    return { category, curr, prev, pct };
  });

  const sortedByAbsPct = [...deltas].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  const highestGrowing = [...deltas].filter(d => d.pct > 0).sort((a, b) => b.pct - a.pct)[0] || null;
  const highestReduced = [...deltas].filter(d => d.pct < 0).sort((a, b) => a.pct - b.pct)[0] || null;

  const topCategories = [...currTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  const noteFrequency = countByKey(
    currentMonth.filter(e => e.note),
    e => e.note.trim().toLowerCase()
  );
  const mostFrequentNote = [...noteFrequency.entries()].sort((a, b) => b[1] - a[1])[0] || null;

  const headlineDeltas = sortedByAbsPct.slice(0, 3);

  return { deltas, highestGrowing, highestReduced, topCategories, mostFrequentNote, headlineDeltas };
}

/** Highest and lowest single expense in a month, for the "Expense Summary" section. */
export function highLow(expenses) {
  if (expenses.length === 0) return { highest: null, lowest: null };
  const sorted = [...expenses].sort((a, b) => b.amount - a.amount);
  return { highest: sorted[0], lowest: sorted[sorted.length - 1] };
}

/** Groups expenses by date, each with a total — for "Date Wise" summary. */
export function groupByDate(expenses) {
  const map = new Map();
  for (const e of expenses) {
    if (!map.has(e.date)) map.set(e.date, []);
    map.get(e.date).push(e);
  }
  return [...map.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, items]) => ({ date, items, total: items.reduce((s, i) => s + i.amount, 0) }));
}

/** Groups expenses by category, each with a total — for "Category Wise" summary. */
export function groupByCategory(expenses) {
  const map = sumByCategory(expenses);
  return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([category, total]) => ({ category, total }));
}

function daysInMonth(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

/**
 * Builds the data for the Monthly Insights visual cards. Everything here is
 * derived from the actual expenses/ledger figures passed in — nothing is
 * hardcoded. When there isn't enough data for a card, it comes back with
 * `empty: true` so the UI can render "No Data Available" instead of a
 * misleading number.
 *
 * @param {object[]} currentMonth   expenses for the selected month
 * @param {object[]} previousMonth  expenses for the month before
 * @param {object} metrics          output of computeDashboardMetrics()
 * @param {string} yyyyMm           selected month, "YYYY-MM"
 * @param {boolean} isCurrentMonth  whether yyyyMm is the real current month
 */
export function buildInsightCards(currentMonth, previousMonth, metrics, yyyyMm, isCurrentMonth) {
  if (currentMonth.length === 0) {
    return { empty: true };
  }

  const { monthlyExpense, monthlyFlow, openingBalance, closingBalance, avgDailyExpense } = metrics;
  const totalDays = daysInMonth(yyyyMm);

  // How far into the month we actually have ledger coverage for.
  const elapsedDays = isCurrentMonth
    ? Math.min(new Date().getDate(), totalDays)
    : totalDays;

  // Estimated income this month, backed out from the fact that
  // closing = opening + income - expenses  =>  income = monthlyFlow + monthlyExpense
  // (floored at 0 since a pure withdrawal month has no "income" to speak of).
  const estimatedIncome = Math.max(monthlyFlow + monthlyExpense, 0);
  const savingRate = estimatedIncome > 0 ? Math.round((monthlyFlow / estimatedIncome) * 100) : null;

  // Expense Score: 100 = spending is small relative to funds on hand, 0 = spending
  // has eaten through everything available (opening balance + estimated income).
  const fundsAvailable = openingBalance + estimatedIncome;
  const expenseRatio = fundsAvailable > 0 ? monthlyExpense / fundsAvailable : 1;
  const expenseScore = Math.max(0, Math.min(100, Math.round((1 - expenseRatio) * 100)));
  const expenseScoreLabel = expenseScore >= 70 ? "Healthy" : expenseScore >= 40 ? "Moderate" : "Needs Attention";

  const highestCategory = groupByCategory(currentMonth)[0] || null;

  const top5 = [...currentMonth].sort((a, b) => b.amount - a.amount).slice(0, 5);

  // Predicted month end: project the current daily expense/flow rate across the
  // rest of the month. For a fully-elapsed (past) month, the prediction IS the
  // actual result.
  const projectedExpense = elapsedDays > 0 ? Math.round((monthlyExpense / elapsedDays) * totalDays) : monthlyExpense;
  const dailyFlowRate = elapsedDays > 0 ? monthlyFlow / elapsedDays : 0;
  const projectedClosingBalance = Math.round(openingBalance + dailyFlowRate * totalDays);

  const cashBurnRate = avgDailyExpense;

  // Rule-based, plain-language advice derived from the numbers above — not a
  // fixed string bank, the branch taken depends entirely on this month's data.
  let advice;
  if (savingRate === null) {
    advice = "Not enough ledger history yet to judge saving rate — keep the ledger updated daily.";
  } else if (savingRate < 0) {
    advice = "Spending outpaced income this month. Review the highest category below before next month starts.";
  } else if (expenseScore < 40) {
    advice = `Cash burn is high relative to funds on hand (₹${Math.round(cashBurnRate).toLocaleString("en-IN")}/day). Consider trimming ${highestCategory ? highestCategory.category : "the top category"}.`;
  } else if (savingRate < 15) {
    advice = "Saving rate is positive but thin. Small cuts to the top 1-2 categories would meaningfully improve it.";
  } else {
    advice = "Spending is well within available funds this month. Good pace to maintain.";
  }

  return {
    empty: false,
    expenseScore,
    expenseScoreLabel,
    savingRate,
    highestCategory,
    top5,
    projectedExpense,
    projectedClosingBalance,
    cashBurnRate,
    advice,
    isProjection: isCurrentMonth
  };
}
