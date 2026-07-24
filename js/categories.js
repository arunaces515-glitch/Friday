export const DEFAULT_CATEGORIES = [
  { key: "Groceries", emoji: "🛒", icon: "shopping_cart" },
  { key: "Milk", emoji: "🥛", icon: "water_drop" },
  { key: "Vegetables", emoji: "🥬", icon: "nutrition" },
  { key: "Rice", emoji: "🍚", icon: "rice_bowl" },
  { key: "Fruits", emoji: "🍎", icon: "nutrition" },
  { key: "Snacks", emoji: "🍪", icon: "cookie" },

  { key: "Fuel", emoji: "⛽", icon: "local_gas_station" },
  { key: "Dining", emoji: "🍽️", icon: "restaurant" },
  { key: "Hotel", emoji: "🏨", icon: "hotel" },

  { key: "Mobile Recharge", emoji: "📱", icon: "smartphone" },
  { key: "Internet", emoji: "🌐", icon: "wifi" },
  { key: "DTH / Cable", emoji: "📺", icon: "tv" },

  { key: "Travel", emoji: "🚗", icon: "directions_car" },

  { key: "Medicine", emoji: "💊", icon: "medication" },
  { key: "Hospital", emoji: "🏥", icon: "local_hospital" },

  { key: "Family Expense", emoji: "👨‍👩‍👧", icon: "family_restroom" },

  { key: "Online Purchase", emoji: "📦", icon: "package_2" },
  { key: "Shopping", emoji: "🛍️", icon: "shopping_bag" },

  { key: "Electricity (EB)", emoji: "💡", icon: "bolt" },
  { key: "Rent", emoji: "🏠", icon: "home" },

  { key: "Shop Needs", emoji: "🏪", icon: "storefront" },
  { key: "Home Items", emoji: "🪑", icon: "chair" },

  { key: "Movie", emoji: "🎬", icon: "movie" },

  { key: "Chit Savings", emoji: "💰", icon: "savings" },
  { key: "Gold / Finance", emoji: "🥇", icon: "workspace_premium" },

  { key: "Agriculture", emoji: "🌱", icon: "eco" },

  { key: "Investment", emoji: "📈", icon: "trending_up" },

  { key: "Other", emoji: "📌", icon: "label" }
];

/**
 * Orders categories by usage frequency (most-used first), preserving custom
 * imported category names exactly as-is — never renamed or normalized.
 * @param {{category:string}[]} recentExpenses
 */
export function sortByUsage(recentExpenses) {
  const counts = new Map();
  for (const e of recentExpenses) {
    counts.set(e.category, (counts.get(e.category) || 0) + 1);
  }

  const known = DEFAULT_CATEGORIES.map(c => c.key);
  const customKeys = [...counts.keys()].filter(k => !known.includes(k));
  const custom = customKeys.map(key => ({ key, emoji: "🏷", icon: "sell" }));

  const all = [...DEFAULT_CATEGORIES, ...custom];
  return all.sort((a, b) => (counts.get(b.key) || 0) - (counts.get(a.key) || 0));
}

/** Look up the Material Symbols icon name for a category key. */
export function iconForCategory(key) {
  return DEFAULT_CATEGORIES.find(c => c.key === key)?.icon || "sell";
}

/* ==========================================================================
   FAVORITES — client-side only (localStorage), scoped per browser/device.
   Does not touch Firestore, so it can't affect data compatibility or sync.
   ========================================================================== */
const FAVORITES_KEY = "financeos_favorite_categories";

export function getFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function toggleFavorite(key) {
  const favs = getFavorites();
  const idx = favs.indexOf(key);
  if (idx >= 0) favs.splice(idx, 1);
  else favs.unshift(key);
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favs.slice(0, 24)));
  } catch { /* storage unavailable — favorites just won't persist */ }
  return favs;
}

/**
 * Builds the full category list for the entry grid:
 * favorites first (most-recently-favorited first), then categories ranked
 * by recent usage (from the last N expenses, any date — not just today),
 * then the remaining default categories in their natural order.
 * Custom/imported category names that aren't in DEFAULT_CATEGORIES are
 * preserved and included, never dropped or renamed.
 *
 * @param {{category:string}[]} recentExpenses recent expenses across all dates
 * @returns {{key:string, icon:string}[]}
 */
export function buildCategoryOrder(recentExpenses = []) {
  const favorites = getFavorites();
  const counts = new Map();
  for (const e of recentExpenses) {
    counts.set(e.category, (counts.get(e.category) || 0) + 1);
  }

  const known = DEFAULT_CATEGORIES.map(c => c.key);
  const customKeys = [...counts.keys()].filter(k => !known.includes(k));
  const all = [
    ...DEFAULT_CATEGORIES,
    ...customKeys.map(key => ({ key, icon: "sell" }))
  ];

  const byKey = new Map(all.map(c => [c.key, c]));

  const favSection = favorites.filter(k => byKey.has(k)).map(k => byKey.get(k));
  const favSet = new Set(favorites);

  const rest = all
    .filter(c => !favSet.has(c.key))
    .sort((a, b) => (counts.get(b.key) || 0) - (counts.get(a.key) || 0));

  return [...favSection, ...rest];
}
