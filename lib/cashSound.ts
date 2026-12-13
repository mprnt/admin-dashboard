'use client';

/**
 * A short two-note chime for a new cash order. Made in the browser, so there is
 * no audio file to load. Browsers only allow sound after the person has used
 * the page, so a chime that is refused just does nothing.
 */

const STORAGE_KEY = 'mprnt-cash-sound';

let ctx: AudioContext | null = null;

export function cashSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(STORAGE_KEY) !== 'off';
}

export function setCashSoundEnabled(on: boolean): void {
  window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
}

export function playCashChime(): void {
  if (!cashSoundEnabled()) return;
  try {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    ctx = ctx ?? new AudioCtor();
    if (ctx.state === 'suspended') void ctx.resume();

    const start = ctx.currentTime;
    [880, 1175].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  } catch {
    // Sound is a courtesy; the popup and the list still show the order.
  }
}
