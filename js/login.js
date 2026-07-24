import { login, friendlyAuthError } from "./auth/auth.js";
import { db, IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { showToast } from "./components/toast.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";

const form = document.getElementById("loginForm");
const errorEl = document.getElementById("loginError");
const msgEl = document.getElementById("loginMsg");
const btn = document.getElementById("loginBtn");
const btnLabel = document.getElementById("loginBtnLabel");
const forgotLink = document.getElementById("forgotPasswordLink");
const setupLink = document.getElementById("setupWizardLink");

if (IS_CONFIG_PLACEHOLDER) {
  errorEl.textContent = "Firebase not configured yet — see js/firebase/config.js";
} else {
  getDoc(doc(db, "meta", "setup"))
    .then(snap => { if (!snap.exists()) setupLink.style.display = ""; })
    .catch(() => {}); // if this fails, leave the link hidden — worst case is a manual /pages/setup.html visit
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";

  const userId = document.getElementById("userId").value;
  const password = document.getElementById("password").value;

  if (!userId || !password) {
    errorEl.textContent = "Enter both User ID and Password.";
    return;
  }

  btn.disabled = true;
  btnLabel.innerHTML = '<span class="btn-spinner"></span>';

  try {
    const profile = await login(userId, password);
    sessionStorage.setItem("financeos_role", profile.role);
    sessionStorage.setItem("financeos_name", profile.name || userId);
    logActivity(ACTIVITY_TYPES.LOGIN, `${profile.name || userId} signed in`, profile.uid);

    if (profile.role === "wife") {
      window.location.href = "pages/expense-entry.html?mode=wife";
    } else {
      window.location.href = "pages/dashboard.html";
    }
  } catch (err) {
    console.error(err);
    errorEl.textContent = IS_CONFIG_PLACEHOLDER
      ? "Can't connect — Firebase config is still a placeholder."
      : friendlyAuthError(err);
    showToast("Sign in failed", "error");
  } finally {
    btn.disabled = false;
    btnLabel.textContent = "Sign In";
  }
});

forgotLink.addEventListener("click", (e) => {
  e.preventDefault();
  errorEl.textContent = "";
  const userId = document.getElementById("userId").value.trim().toLowerCase();

  // This app's two accounts (admin/wife) use synthetic @financeos.local
  // addresses that are not real, monitored inboxes — Firebase's email-based
  // reset flow would report "sent" but the mail goes nowhere. Rather than
  // fake a working reset, tell the person the actual recovery path: the
  // Admin resets passwords by re-running provision-users.js (the only
  // privileged path, since that requires the Admin SDK — see that file's
  // header comment for why it can't run from the browser).
  if (userId === "admin") {
    msgEl.textContent = "Admin password reset: run provision-users.js with a new password (needs the Firebase service account key).";
  } else if (userId) {
    msgEl.textContent = "Ask the Admin to reset your password by re-running provision-users.js.";
  } else {
    msgEl.textContent = "Enter your User ID above, then tap this again for reset instructions.";
  }
});