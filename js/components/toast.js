/* ==========================================================================
   TOAST — queued, one visible at a time, top-center, auto-hide, optional vibration
   ========================================================================== */

import { playSuccessSound, playErrorSound } from "./sound.js";

const QUEUE = [];
let showing = false;
let stackEl = null;

function ensureStack() {
  if (stackEl) return stackEl;
  stackEl = document.createElement("div");
  stackEl.className = "toast-stack";
  stackEl.setAttribute("role", "status");
  stackEl.setAttribute("aria-live", "polite");
  document.body.appendChild(stackEl);
  return stackEl;
}

/**
 * @param {string} message
 * @param {"success"|"error"|"warning"|"info"} type
 * @param {number} duration ms
 */
export function showToast(message, type = "info", duration = 2400) {
  QUEUE.push({ message, type, duration });
  if (!showing) processQueue();
}

function processQueue() {
  if (QUEUE.length === 0) { showing = false; return; }
  showing = true;
  const { message, type, duration } = QUEUE.shift();
  const stack = ensureStack();

  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.textContent = message;
  stack.appendChild(el);

  requestAnimationFrame(() => el.classList.add("is-visible"));

  if (window.navigator?.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
    window.navigator.vibrate(type === "error" ? [70, 50, 70, 50, 70] : 35);
  }
  if (type === "success") playSuccessSound();
  if (type === "error") playErrorSound();

  setTimeout(() => {
    el.classList.remove("is-visible");
    setTimeout(() => {
      el.remove();
      processQueue();
    }, 220);
  }, duration);
}