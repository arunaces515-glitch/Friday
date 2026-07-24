/* ==========================================================================
   CUSTOM DATE PICKER
   Replaces the native browser calendar (input[type=date]) with an in-app
   popover calendar matching the neumorphic/glass/dark design system.

   Backward-compatible by design: the original <input type="date"> element
   is kept in the DOM (visually hidden) as the single source of truth for
   its value/min/max — every existing call site that reads `input.value`
   or sets `input.max` keeps working with zero changes. This module only
   adds a visible trigger + popover on top and dispatches real "change"/
   "input" events on the original input when a date is picked, so any
   addEventListener already wired to it still fires normally.
   ========================================================================== */

let openPopover = null; // only one at a time

export function initDatePicker(input) {
  if (!input || input.dataset.datepickerInit) return;
  input.dataset.datepickerInit = "true";

  const wrapper = document.createElement("div");
  wrapper.className = "dp-wrapper";
  input.parentNode.insertBefore(wrapper, input);
  wrapper.appendChild(input);
  input.classList.add("dp-native-input");

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "field__control dp-trigger";
  trigger.innerHTML = `<span class="dp-trigger__label"></span><span class="material-symbols-rounded dp-trigger__icon">calendar_month</span>`;
  wrapper.appendChild(trigger);

  const label = trigger.querySelector(".dp-trigger__label");

  function syncLabel() {
    label.textContent = input.value ? formatDisplay(input.value) : "Select date";
    label.classList.toggle("dp-trigger__label--empty", !input.value);
  }
  syncLabel();

  // Keep the visible trigger in sync if something else in the app sets input.value directly
  // and then dispatches a change/input event (setting .value alone won't trigger this, but
  // every call site in this codebase dispatches one right after — see e.g. handleEdit's dialog).
  input.addEventListener("change", syncLabel);
  input.addEventListener("input", syncLabel);

  // The native input is visually hidden, so a "field--error" class added to it (form
  // validation) would be invisible. Mirror that one class onto the trigger instead —
  // class attribute changes DO fire MutationObserver, so this is reliable.
  const errorObserver = new MutationObserver(() => {
    trigger.classList.toggle("field--error", input.classList.contains("field--error"));
  });
  errorObserver.observe(input, { attributes: true, attributeFilter: ["class"] });

  trigger.addEventListener("click", () => {
    if (openPopover) { openPopover.close(); if (openPopover.trigger === trigger) return; }
    openPopover = openCalendar(input, trigger, syncLabel);
  });
}

/** Convenience: wire every input[type=date] under a root (or the whole document). */
export function initAllDatePickers(root = document) {
  root.querySelectorAll('input[type="date"]').forEach(initDatePicker);
}

function formatDisplay(isoStr) {
  const [y, m, d] = isoStr.split("-").map(Number);
  if (!y || !m || !d) return isoStr;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function openCalendar(input, trigger, syncLabel) {
  const pop = document.createElement("div");
  pop.className = "dp-popover";
  document.body.appendChild(pop);

  const minDate = input.min || null;
  const maxDate = input.max || null;
  let viewDate = input.value ? new Date(input.value + "T00:00:00") : new Date();
  if (isNaN(viewDate.getTime())) viewDate = new Date();
  let viewYear = viewDate.getFullYear();
  let viewMonth = viewDate.getMonth();

  function render() {
    const first = new Date(viewYear, viewMonth, 1);
    const startWeekday = first.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const monthLabel = first.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

    let cells = "";
    for (let i = 0; i < startWeekday; i++) cells += `<span class="dp-day dp-day--pad"></span>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const cellIso = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const disabled = (minDate && cellIso < minDate) || (maxDate && cellIso > maxDate);
      const isSelected = cellIso === input.value;
      const isToday = cellIso === todayIso();
      cells += `<button type="button" class="dp-day${isSelected ? " dp-day--selected" : ""}${isToday ? " dp-day--today" : ""}"
                   ${disabled ? "disabled" : ""} data-iso="${cellIso}">${d}</button>`;
    }

    pop.innerHTML = `
      <div class="dp-header">
        <button type="button" class="dp-nav" data-nav="-1" aria-label="Previous month">‹</button>
        <span class="dp-month-label">${monthLabel}</span>
        <button type="button" class="dp-nav" data-nav="1" aria-label="Next month">›</button>
      </div>
      <div class="dp-weekdays">${["S", "M", "T", "W", "T", "F", "S"].map(w => `<span>${w}</span>`).join("")}</div>
      <div class="dp-days">${cells}</div>
      <div class="dp-footer">
        <button type="button" class="dp-today-btn" data-today>Today</button>
      </div>
    `;

    pop.querySelector('[data-nav="-1"]').addEventListener("click", () => { shiftMonth(-1); });
    pop.querySelector('[data-nav="1"]').addEventListener("click", () => { shiftMonth(1); });
    pop.querySelector("[data-today]").addEventListener("click", () => pick(todayIso()));
    pop.querySelectorAll(".dp-day[data-iso]").forEach(btn => {
      btn.addEventListener("click", () => pick(btn.dataset.iso));
    });
  }

  function shiftMonth(delta) {
    viewMonth += delta;
    if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    render();
  }

  function pick(iso) {
    if ((minDate && iso < minDate) || (maxDate && iso > maxDate)) return;
    input.value = iso;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    syncLabel();
    close();
  }

  function position() {
    const r = trigger.getBoundingClientRect();
    const popW = 280;
    let left = r.left + window.scrollX;
    if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8 + window.scrollX;
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${r.bottom + window.scrollY + 6}px`;
  }

  function close() {
    document.removeEventListener("mousedown", onOutside, true);
    window.removeEventListener("resize", position);
    window.removeEventListener("scroll", position, true);
    pop.remove();
    if (openPopover && openPopover.trigger === trigger) openPopover = null;
  }

  function onOutside(e) {
    if (!pop.contains(e.target) && e.target !== trigger) close();
  }

  render();
  position();
  requestAnimationFrame(() => pop.classList.add("dp-popover--open"));
  document.addEventListener("mousedown", onOutside, true);
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, true);

  return { trigger, close };
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}
