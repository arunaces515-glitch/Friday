/* ==========================================================================
   SHARED NAV
   Desktop: Sticky, expandable/collapsible sidebar
   Mobile: Sticky, icon-only bottom navigation
   ========================================================================== */

import { logout } from "../auth/auth.js";
import { auth } from "../firebase/config.js";
import { logActivity, ACTIVITY_TYPES } from "../firebase/firestore-activity.js";
import { wireGlobalClickSound, playClickSound } from "./sound.js";

const NAV_ITEMS = [
  { id: "dashboard", href: "dashboard.html", icon: "space_dashboard", label: "Dashboard" },
  { id: "expense-entry", href: "expense-entry.html", icon: "add_circle", label: "Add" },
  { id: "ledger", href: "ledger.html", icon: "receipt_long", label: "Ledger" },
  { id: "planning", href: "planning.html", icon: "event_note", label: "Plan" },
  { id: "settings", href: "settings.html", icon: "settings", label: "Settings" }
];

// Wife's login never renders Dashboard, Ledger, or Settings (Admin-only
// financial data — enforced server-side in firestore.rules too), but she
// does have Add (expense entry) and, now, Plan — full Planning feature
// parity with Admin, restricted only to the plans she created herself (see
// the /plans rule in firestore.rules and ownerUid in firestore-plans.js).
const WIFE_NAV_ITEMS = [
  { id: "expense-entry", href: "expense-entry.html", icon: "add_circle", label: "Add" },
  { id: "planning", href: "planning.html", icon: "event_note", label: "Plan" }
];

/**
 * Nav links normally navigate away immediately, which can cut the click
 * sound off before it's audible. This intercepts plain left-clicks (letting
 * ctrl/cmd/shift/middle-click open-in-new-tab behave exactly as the browser
 * default), plays the click feedback, then continues the navigation after a
 * short delay just long enough for the tick to play.
 */
function wireNavLinkFeedback(container, onNavigate) {
  container.querySelectorAll("a[href]").forEach(link => {
    link.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = link.getAttribute("href");
      e.preventDefault();
      playClickSound();
      if (onNavigate) onNavigate(link);
      if (navigator.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
        navigator.vibrate(20);
      }
      setTimeout(() => { window.location.href = href; }, 70);
    });
  });
}

export function initNav(activePageId) {
  wireGlobalClickSound();
  const role = sessionStorage.getItem("financeos_role") || "admin";
  const isWife = role === "wife";
  const items = isWife ? WIFE_NAV_ITEMS : NAV_ITEMS;
  // Wife has no access to Dashboard (Admin-only financial data), so her
  // brand link goes to Add instead — everything else about the nav
  // (sidebar, bottom nav, collapse, active-page liquid indicator, logout)
  // behaves identically to the Admin version.
  const brandHref = isWife ? "expense-entry.html" : "dashboard.html";

  const shell = document.querySelector(".app-shell");

  if (!shell) {
    console.error("app-shell not found");
    return;
  }

  // Remove old sidebar if exists
  const oldSidebar = shell.querySelector(".app-sidebar");
  if (oldSidebar) oldSidebar.remove();

  // Remove old bottom nav if exists
  const oldBottom = document.querySelector(".bottom-nav");
  if (oldBottom) oldBottom.remove();

  // ======================
  // Desktop Sidebar (sticky, expand/collapse)
  // ======================
  const collapsed = localStorage.getItem("financeos_navCollapsed") === "true";
  document.documentElement.style.setProperty("--sidebar-w", collapsed ? "96px" : "232px");

  const sidebar = document.createElement("nav");
  sidebar.className = "app-sidebar" + (collapsed ? " is-collapsed" : "");
  sidebar.setAttribute("aria-label", "Primary");

  sidebar.innerHTML = `
    <a class="app-sidebar__brand" href="${brandHref}" aria-label="My Finance">
      <span class="app-sidebar__brand-icon">
        <span class="material-symbols-rounded">account_balance_wallet</span>
      </span>
      <span class="app-sidebar__brand-text">
        <span class="app-sidebar__brand-name">My<em>Finance</em></span>
        <span class="app-sidebar__brand-sub">Your Financial Control Center</span>
      </span>
    </a>
    <div class="app-sidebar__items">
      <div class="app-sidebar__liquid" aria-hidden="true"></div>
      ${items.map(item => `
        <a
          class="app-sidebar__item"
          href="${item.href}"
          title="${item.label}"
          ${item.id === activePageId ? 'aria-current="page"' : ""}
        >
          <span class="material-symbols-rounded">${item.icon}</span>
          <span class="app-sidebar__label">${item.label}</span>
        </a>
      `).join("")}
    </div>
    <div class="app-sidebar__footer">
      <button type="button" class="app-sidebar__item app-sidebar__logout" id="sidebarLogoutBtn" title="Log out">
        <span class="material-symbols-rounded">logout</span>
        <span class="app-sidebar__label">Log out</span>
      </button>
      <button type="button" class="app-sidebar__item app-sidebar__collapseBtn" id="sidebarCollapseBtn" title="Expand / Collapse">
        <span class="material-symbols-rounded">${collapsed ? "chevron_right" : "chevron_left"}</span>
        <span class="app-sidebar__label">Collapse</span>
      </button>
    </div>
  `;

  shell.prepend(sidebar);

  // Liquid active-page indicator: an absolutely-positioned pill that slides
  // to whichever item is active, so the active state animates instead of
  // snapping. It also jumps to the clicked item immediately on click (see
  // wireNavLinkFeedback below) so there's motion even though the actual
  // page swap is a full navigation.
  const sidebarLiquid = sidebar.querySelector(".app-sidebar__liquid");
  function moveSidebarLiquid(el) {
    if (!el) { sidebarLiquid.classList.remove("is-active"); return; }
    sidebarLiquid.style.transform = `translateY(${el.offsetTop}px)`;
    sidebarLiquid.style.height = `${el.offsetHeight}px`;
    sidebarLiquid.classList.add("is-active");
  }
  requestAnimationFrame(() => {
    moveSidebarLiquid(sidebar.querySelector('.app-sidebar__item[aria-current="page"]'));
  });

  wireNavLinkFeedback(sidebar, (link) => {
    if (link.classList.contains("app-sidebar__item")) moveSidebarLiquid(link);
  });

  sidebar.querySelector("#sidebarCollapseBtn").addEventListener("click", () => {
    const nowCollapsed = sidebar.classList.toggle("is-collapsed");
    localStorage.setItem("financeos_navCollapsed", String(nowCollapsed));
    document.documentElement.style.setProperty("--sidebar-w", nowCollapsed ? "96px" : "232px");
    const icon = sidebar.querySelector("#sidebarCollapseBtn .material-symbols-rounded");
    icon.textContent = nowCollapsed ? "chevron_right" : "chevron_left";
    requestAnimationFrame(() => {
      moveSidebarLiquid(sidebar.querySelector('.app-sidebar__item[aria-current="page"]'));
    });
  });

  sidebar.querySelector("#sidebarLogoutBtn").addEventListener("click", async () => {
    const uid = auth.currentUser?.uid;
    const name = sessionStorage.getItem("financeos_name") || "User";
    if (uid) logActivity(ACTIVITY_TYPES.LOGOUT, `${name} signed out`, uid);
    await logout().catch(() => {});
    sessionStorage.clear();
    window.location.href = activePageId === "dashboard" ? "../index.html" : "../index.html";
  });

  // ======================
  // Mobile Bottom Nav (sticky, icons only, larger)
  // ======================
  const bottomNav = document.createElement("nav");
  bottomNav.className = "bottom-nav";
  bottomNav.setAttribute("aria-label", "Primary");

  bottomNav.innerHTML = `
    <span class="bottom-nav__liquid" aria-hidden="true"></span>
    ${items.map(item => `
      <a
        class="bottom-nav__item"
        href="${item.href}"
        aria-label="${item.label}"
        title="${item.label}"
        ${item.id === activePageId ? 'aria-current="page"' : ""}
      >
        <span class="material-symbols-rounded">${item.icon}</span>
      </a>
    `).join("")}
  `;

  document.body.appendChild(bottomNav);

  const bottomLiquid = bottomNav.querySelector(".bottom-nav__liquid");
  function moveBottomLiquid(el) {
    if (!el) { bottomLiquid.classList.remove("is-active"); return; }
    const navRect = bottomNav.getBoundingClientRect();
    const itemRect = el.getBoundingClientRect();
    const dotX = itemRect.left - navRect.left + itemRect.width / 2 - 2.5;
    bottomLiquid.style.transform = `translateX(${dotX}px)`;
    bottomLiquid.classList.add("is-active");
  }
  requestAnimationFrame(() => {
    moveBottomLiquid(bottomNav.querySelector('.bottom-nav__item[aria-current="page"]'));
  });
  window.addEventListener("resize", () => {
    moveBottomLiquid(bottomNav.querySelector('.bottom-nav__item[aria-current="page"]'));
  });

  wireNavLinkFeedback(bottomNav, (link) => {
    if (link.classList.contains("bottom-nav__item")) moveBottomLiquid(link);
  });
}