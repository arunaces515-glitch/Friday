/* ==========================================================================
   SOUND — short synthesized success/error tones (WebAudio, no asset files)
   Respects the "soundEnabled" preference set in Settings.
   ========================================================================== */

let ctx = null;

function getCtx() {
  if (ctx) return ctx;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  ctx = new AudioCtx();
  return ctx;
}

function isSoundEnabled() {
  return localStorage.getItem("soundEnabled") !== "false";
}

function tone(freq, startTime, duration, gainPeak = 0.24) {
  const audio = getCtx();
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

/** Two-note rising chime for success. */
export async function playSuccessSound() {
  if (!isSoundEnabled()) return;
  const audio = getCtx();
  if (!audio) return;
  if (audio.state === "suspended") {
    await audio.resume().catch(console.error);
};
  const now = audio.currentTime;
  tone(880, now, 0.11);
  tone(1318.5, now + 0.09, 0.16);
}

/** Single low buzz for error. */
export async function playErrorSound() {
  if (!isSoundEnabled()) return;
  const audio = getCtx();
  if (!audio) return;
  if (audio.state === "suspended") {
    await audio.resume().catch(console.error);
};
  const now = audio.currentTime;
  tone(220, now, 0.16, 0.12);
  tone(196, now + 0.09, 0.18, 0.12);
}

/** Soft, short tick for generic button clicks. */
export async function playClickSound() {
  if (!isSoundEnabled()) return;
  const audio = getCtx();
  if (!audio) return;
  if (audio.state === "suspended") {
    await audio.resume().catch(console.error);
  }
  tone(660, audio.currentTime, 0.045, 0.12);
}

let clickSoundWired = false;
/**
 * Wires a single document-wide click listener that plays a soft tick and a
 * light vibration for any button press. Safe to call from every page —
 * idempotent, so importing this module more than once (e.g. via toast.js
 * and nav.js) never double-wires. Elements can opt out with a
 * `data-silent-click` attribute (used by controls that already have their
 * own dedicated sound, like the Settings toggles).
 */
export function wireGlobalClickSound() {
  if (clickSoundWired) return;
  clickSoundWired = true;
  document.addEventListener("click", (e) => {
    const target = e.target.closest("button, .btn, [role='button']");
    if (!target || target.hasAttribute("data-silent-click")) return;
    playClickSound();
    if (navigator.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
      navigator.vibrate(20);
    }
  });
}