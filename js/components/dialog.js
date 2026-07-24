/* ==========================================================================
   DIALOG — premium in-app replacement for browser alert()/confirm()/prompt()
   Promise-based. Reuses .popup-overlay / .popup-sheet tokens so it matches
   the rest of the app (neumorphic / glass / dark all inherited for free).
   ========================================================================== */

let overlayEl = null;
let sheetEl = null;
let activeResolve = null;

function ensureDom() {
  if (overlayEl) return;

  overlayEl = document.createElement("div");
  overlayEl.className = "popup-overlay dialog-overlay";

  sheetEl = document.createElement("div");
  sheetEl.className = "popup-sheet dialog-sheet";
  sheetEl.setAttribute("role", "alertdialog");
  sheetEl.setAttribute("aria-modal", "true");

  overlayEl.appendChild(sheetEl);
  document.body.appendChild(overlayEl);

  overlayEl.addEventListener("click", (e) => {
    if (e.target === overlayEl) close(false);
  });
  document.addEventListener("keydown", (e) => {
    if (!overlayEl.classList.contains("popupOpen")) return;
    if (e.key === "Escape") close(false);
    if (e.key === "Enter" && sheetEl.querySelector("[data-dialog-input]")) {
      // let the input's own Enter handling (if any) proceed naturally
    }
  });
}

function open(html, { focusSelector } = {}) {
  ensureDom();
  sheetEl.innerHTML = `<div class="popup-handle"></div>${html}`;
  overlayEl.classList.add("popupOpen");
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => {
    const target = focusSelector ? sheetEl.querySelector(focusSelector) : sheetEl.querySelector("[data-dialog-autofocus]");
    target?.focus();
  });
}

function close(result) {
  if (!overlayEl) return;
  overlayEl.classList.remove("popupOpen");
  document.body.style.overflow = "";
  if (activeResolve) {
    const r = activeResolve;
    activeResolve = null;
    r(result);
  }
}

function iconFor(tone) {
  const map = {
    danger: "delete",
    warning: "warning",
    success: "check_circle",
    info: "info"
  };
  return map[tone] || "help";
}

/**
 * Confirmation dialog. Resolves true/false.
 * @param {string} message
 * @param {{title?:string, tone?:"danger"|"warning"|"info", confirmLabel?:string, cancelLabel?:string}} opts
 */
export function confirmDialog(message, opts = {}) {
  const { title = "Are you sure?", tone = "warning", confirmLabel = "Confirm", cancelLabel = "Cancel" } = opts;
  if (window.navigator?.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
    window.navigator.vibrate(25);
  }
  return new Promise((resolve) => {
    activeResolve = resolve;
    open(`
      <div class="dialog__icon dialog__icon--${tone}">
        <span class="material-symbols-rounded">${iconFor(tone)}</span>
      </div>
      <h3 class="dialog__title">${escapeHtml(title)}</h3>
      <p class="dialog__message">${escapeHtml(message)}</p>
      <div class="dialog__actions">
        <button type="button" class="btn btn--ghost" data-dialog-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="btn btn--${tone === "danger" ? "danger" : "primary"}" data-dialog-confirm data-dialog-autofocus>${escapeHtml(confirmLabel)}</button>
      </div>
    `);
    sheetEl.querySelector("[data-dialog-cancel]").addEventListener("click", () => close(false));
    sheetEl.querySelector("[data-dialog-confirm]").addEventListener("click", () => close(true));
  });
}

/**
 * Alert dialog (info/success/error/warning). Resolves when dismissed.
 */
export function alertDialog(message, opts = {}) {
  const { title = "Notice", tone = "info", okLabel = "OK" } = opts;
  return new Promise((resolve) => {
    activeResolve = resolve;
    open(`
      <div class="dialog__icon dialog__icon--${tone}">
        <span class="material-symbols-rounded">${iconFor(tone)}</span>
      </div>
      <h3 class="dialog__title">${escapeHtml(title)}</h3>
      <p class="dialog__message">${escapeHtml(message)}</p>
      <div class="dialog__actions dialog__actions--single">
        <button type="button" class="btn btn--primary" data-dialog-ok data-dialog-autofocus>${escapeHtml(okLabel)}</button>
      </div>
    `);
    sheetEl.querySelector("[data-dialog-ok]").addEventListener("click", () => close(true));
  });
}

/**
 * Prompt dialog — single text/password input. Resolves string or null.
 * @param {string} message
 * @param {{title?:string, type?:"text"|"password", placeholder?:string, confirmLabel?:string, minLength?:number}} opts
 */
export function promptDialog(message, opts = {}) {
  const { title = "Enter value", type = "text", placeholder = "", confirmLabel = "Save", minLength = 0 } = opts;
  return new Promise((resolve) => {
    activeResolve = resolve;
    open(`
      <h3 class="dialog__title">${escapeHtml(title)}</h3>
      <p class="dialog__message">${escapeHtml(message)}</p>
      <div class="field" style="margin:var(--space-4) 0">
        <input class="field__control field__control--boxed" type="${type}" id="dialogPromptInput"
          data-dialog-input placeholder="${escapeHtml(placeholder)}" data-dialog-autofocus />
        <p class="dialog__error" id="dialogPromptError" hidden></p>
      </div>
      <div class="dialog__actions">
        <button type="button" class="btn btn--ghost" data-dialog-cancel>Cancel</button>
        <button type="button" class="btn btn--primary" data-dialog-confirm>${escapeHtml(confirmLabel)}</button>
      </div>
    `);
    const input = sheetEl.querySelector("#dialogPromptInput");
    const errorEl = sheetEl.querySelector("#dialogPromptError");

    const submit = () => {
      const val = input.value;
      if (minLength && val.trim().length < minLength) {
        errorEl.textContent = `Must be at least ${minLength} characters`;
        errorEl.hidden = false;
        input.focus();
        return;
      }
      close(val);
    };

    sheetEl.querySelector("[data-dialog-cancel]").addEventListener("click", () => close(null));
    sheetEl.querySelector("[data-dialog-confirm]").addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
    });
  });
}

/**
 * Generic dialog for arbitrary multi-field content (e.g. an Edit form).
 * Reuses the same overlay/sheet chrome as confirm/alert/prompt.
 * @param {string} html - inner HTML of the sheet (you control all markup/ids)
 * @param {(sheet: HTMLElement, close: (result:any)=>void) => void} wire -
 *   called right after the HTML is inserted so you can attach listeners;
 *   call the provided `close(result)` to resolve and dismiss the dialog.
 * @returns {Promise<any>}
 */
export function customDialog(html, wire) {
  return new Promise((resolve) => {
    activeResolve = resolve;
    open(html);
    wire(sheetEl, close);
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}