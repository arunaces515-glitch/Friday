/* ==========================================================================
   MODERN SELECT ENHANCER
   ==========================================================================
   Progressively enhances every <select class="field__control"> into a
   fully custom trigger + dropdown panel, styled with the app's own CSS
   (see .select-modern* rules in components.css). This exists because the
   native OS option list a plain <select> opens (blue highlight, system
   font, etc.) can't be restyled with CSS in any browser — the only way to
   get a themed option list is to build it ourselves.

   The original <select> is kept in the DOM (visually hidden) as the single
   source of truth: its `.value`, `.options`, and `change` event all keep
   working exactly as before, so no other file needs to change to use this.
   Existing code that does `select.value = x`, rebuilds `.innerHTML` with
   new <option>s, or toggles `select.style.display` to show/hide the whole
   control all continue to work — this module watches for those changes
   and keeps the custom UI in sync automatically.
   ========================================================================== */

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

function enhanceSelect(select) {
  if (select.dataset.modernSelect === "done") return;
  select.dataset.modernSelect = "done";

  const wrap = document.createElement("div");
  wrap.className = "select-modern";
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add("select-modern__native");

  // Preserve any width constraint the original <select> had (e.g. the
  // Ledger month filter's max-width:170px) on the visible wrapper instead.
  if (select.style.maxWidth) wrap.style.maxWidth = select.style.maxWidth;
  if (select.style.width && select.style.width !== "auto") wrap.style.width = select.style.width;

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "select-modern__trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  if (select.hasAttribute("aria-label")) trigger.setAttribute("aria-label", select.getAttribute("aria-label"));
  wrap.appendChild(trigger);

  const panel = document.createElement("div");
  panel.className = "select-modern__panel";
  panel.setAttribute("role", "listbox");
  wrap.appendChild(panel);

  function render() {
    const opts = [...select.options];
    const current = select.options[select.selectedIndex];
    trigger.innerHTML = `
      <span class="select-modern__label">${escapeHtml(current ? current.text : "")}</span>
      <span class="material-symbols-rounded select-modern__chevron">expand_more</span>
    `;
    panel.innerHTML = opts.map(o => `
      <div class="select-modern__option${o.selected ? " is-selected" : ""}" data-value="${escapeHtml(o.value)}" role="option" aria-selected="${o.selected}">
        ${o.selected ? '<span class="material-symbols-rounded select-modern__check">check</span>' : ""}
        <span>${escapeHtml(o.text)}</span>
      </div>
    `).join("");
    trigger.disabled = select.disabled;
    // Mirror the native select's own display:none intent (some pages hide
    // this control until a role check runs) onto the visible wrapper.
    wrap.style.display = select.style.display === "none" ? "none" : "";
  }

  function openPanel() {
    if (trigger.disabled) return;
    render();
    panel.classList.add("is-open");
    trigger.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    document.addEventListener("click", onOutsideClick, true);
    document.addEventListener("keydown", onKeydown, true);
  }
  function closePanel() {
    panel.classList.remove("is-open");
    trigger.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", onOutsideClick, true);
    document.removeEventListener("keydown", onKeydown, true);
  }
  function onOutsideClick(e) {
    if (!wrap.contains(e.target)) closePanel();
  }
  function onKeydown(e) {
    if (e.key === "Escape") closePanel();
  }

  trigger.addEventListener("click", () => {
    panel.classList.contains("is-open") ? closePanel() : openPanel();
  });

  panel.addEventListener("click", (e) => {
    const opt = e.target.closest(".select-modern__option");
    if (!opt) return;
    if (select.value !== opt.dataset.value) {
      select.value = opt.dataset.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    render();
    closePanel();
  });

  // Keep the custom UI in sync whenever app code rebuilds options, changes
  // the selected value, or toggles disabled/display on the real <select>.
  new MutationObserver(render).observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "disabled"]
  });

  render();
}

export function enhanceAllSelects(root = document) {
  root.querySelectorAll("select.field__control:not(.select-modern__native)").forEach(enhanceSelect);
}

// Auto-enhance any matching <select> added anywhere later (edit dialogs,
// dynamically-built popups, etc.) without every call site needing to
// remember to invoke enhanceAllSelects() itself.
new MutationObserver((mutations) => {
  for (const m of mutations) {
    m.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.matches?.("select.field__control")) enhanceSelect(node);
      node.querySelectorAll?.("select.field__control:not(.select-modern__native)").forEach(enhanceSelect);
    });
  }
}).observe(document.documentElement, { childList: true, subtree: true });

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => enhanceAllSelects());
} else {
  enhanceAllSelects();
}
