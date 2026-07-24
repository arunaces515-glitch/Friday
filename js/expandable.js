/* ==========================================================================
   EXPANDABLE — accordion sections used by Ledger (Cash Counter, Wallet
   Manager, Update Ledger) and reusable anywhere else a collapsed-by-default
   section is needed.
   ========================================================================== */

/**
 * Wires up all .expandable elements within a root. Each needs:
 *   <div class="expandable">
 *     <button class="expandable__header">Title<span class="expandable__chevron">⌄</span></button>
 *     <div class="expandable__body"><div class="expandable__content">...</div></div>
 *   </div>
 * @param {ParentNode} root
 * @param {{ openByDefault?: string[] }} [opts] element ids to start open
 */
export function initExpandables(root = document, opts = {}) {
  const sections = root.querySelectorAll(".expandable");
  sections.forEach((section) => {
    const header = section.querySelector(".expandable__header");
    if (!header) return;

    if (opts.openByDefault?.includes(section.id)) {
      section.classList.add("is-open");
    }

    header.setAttribute("aria-expanded", section.classList.contains("is-open") ? "true" : "false");

    header.addEventListener("click", () => {
      const willOpen = !section.classList.contains("is-open");
      section.classList.toggle("is-open", willOpen);
      header.setAttribute("aria-expanded", String(willOpen));
    });
  });
}