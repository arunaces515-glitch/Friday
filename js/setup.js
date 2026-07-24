import { createAccount, friendlyAuthError, logout } from "./auth/auth.js";
import { db } from "./firebase/config.js";
import { doc, getDoc, setDoc, Timestamp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const panels = {
  checking: document.getElementById("panelChecking"),
  alreadyDone: document.getElementById("panelAlreadyDone"),
  admin: document.getElementById("panelAdmin"),
  wife: document.getElementById("panelWife"),
  done: document.getElementById("panelDone")
};

// Defensive: don't let a missing panel (e.g. an HTML shell that hasn't been
// wired up to match this file yet) throw on every showPanel() call and take
// the whole script down with it — see SETTINGS_REPORT.md, "pages/setup.html"
// note, for the underlying gap this guards against.
function showPanel(key) {
  Object.values(panels).forEach(p => p?.classList.remove("is-active"));
  panels[key]?.classList.add("is-active");
}

/** Trims, lowercases, and strips anything but letters/digits/._- so two
 *  people can't create "collide" accounts that only differ by case or
 *  stray whitespace copy-pasted from a phone keyboard. */
function normalizeUserId(raw) {
  return String(raw || "").trim().toLowerCase().replace(/\s+/g, "");
}

function isValidUserId(id) {
  return /^[a-z0-9._-]{3,40}$/.test(id);
}

init();

async function init() {
  try {
    const setupSnap = await getDoc(doc(db, "meta", "setup"));
    if (setupSnap.exists()) {
      showPanel("alreadyDone");
      return;
    }
  } catch (err) {
    // If the read itself fails (e.g. offline), fall through and let the
    // Admin step's own write attempt surface the real error.
    console.warn("Could not check setup status:", err);
  }
  showPanel("admin");
  wireAdminForm();
  wireWifeForm();
}

function wireAdminForm() {
  const form = document.getElementById("adminForm");
  if (!form) return; // no matching markup on this page — nothing to wire
  const errorEl = document.getElementById("adminError");
  const btn = document.getElementById("adminSubmitBtn");
  const label = document.getElementById("adminSubmitLabel");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (errorEl) errorEl.textContent = "";

    const name = document.getElementById("adminName")?.value.trim() || "";
    const userId = normalizeUserId(document.getElementById("adminUserId")?.value);
    const password = document.getElementById("adminPassword")?.value || "";
    const confirm = document.getElementById("adminPasswordConfirm")?.value || "";

    if (!name || !userId || !password) {
      if (errorEl) errorEl.textContent = "Fill in every field.";
      return;
    }
    if (!isValidUserId(userId)) {
      if (errorEl) errorEl.textContent = "User ID must be 3–40 characters: letters, numbers, dots, dashes, or underscores only.";
      return;
    }
    if (password.length < 6) {
      if (errorEl) errorEl.textContent = "Password must be at least 6 characters.";
      return;
    }
    if (password !== confirm) {
      if (errorEl) errorEl.textContent = "Passwords don't match.";
      return;
    }

    setFormBusy(form, btn, label, true, "Continue");
    try {
      await createAccount(userId, password, { role: "admin", name });
      showPanel("wife");
    } catch (err) {
      console.error(err);
      if (errorEl) errorEl.textContent = friendlyAuthError(err);
    } finally {
      setFormBusy(form, btn, label, false, "Continue");
    }
  });
}

/** Disables the whole form (not just the submit button) while a request is
 *  in flight, so a fast double-tap on mobile can't fire createAccount()
 *  twice — and restores the button's label/spinner consistently in every
 *  exit path (success, error, or the early-return validation branches
 *  above never reach here at all). */
function setFormBusy(form, btn, label, busy, idleLabel) {
  if (btn) btn.disabled = busy;
  if (label) label.innerHTML = busy ? '<span class="btn-spinner"></span>' : idleLabel;
  form.querySelectorAll("input").forEach(input => { input.disabled = busy; });
}

function wireWifeForm() {
  const form = document.getElementById("wifeForm");
  if (!form) return; // no matching markup on this page — nothing to wire
  const errorEl = document.getElementById("wifeError");
  const btn = document.getElementById("wifeSubmitBtn");
  const label = document.getElementById("wifeSubmitLabel");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (errorEl) errorEl.textContent = "";

    const name = document.getElementById("wifeName")?.value.trim() || "";
    const userId = normalizeUserId(document.getElementById("wifeUserId")?.value);
    const password = document.getElementById("wifePassword")?.value || "";
    const confirm = document.getElementById("wifePasswordConfirm")?.value || "";

    if (!name || !userId || !password) {
      if (errorEl) errorEl.textContent = "Fill in every field.";
      return;
    }
    if (!isValidUserId(userId)) {
      if (errorEl) errorEl.textContent = "User ID must be 3–40 characters: letters, numbers, dots, dashes, or underscores only.";
      return;
    }
    if (password.length < 6) {
      if (errorEl) errorEl.textContent = "Password must be at least 6 characters.";
      return;
    }
    if (password !== confirm) {
      if (errorEl) errorEl.textContent = "Passwords don't match.";
      return;
    }

    setFormBusy(form, btn, label, true, "Finish Setup");
    try {
      // Creating this account signs the browser in as Wife (Firebase Auth
      // behavior) — that's fine, we only need an authenticated session to
      // write meta/setup next, then we sign out before handing off to Login.
      await createAccount(userId, password, { role: "wife", name });
      await setDoc(doc(db, "meta", "setup"), { completedAt: Timestamp.now() });
      await logout().catch(() => {});
      showPanel("done");
    } catch (err) {
      console.error(err);
      if (errorEl) errorEl.textContent = friendlyAuthError(err);
      setFormBusy(form, btn, label, false, "Finish Setup");
    }
  });
}