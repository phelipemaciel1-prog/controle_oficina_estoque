export type ScannerToneType = 'valid' | 'duplicate' | 'not_found';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockScannerAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function playScannerTone(type: ScannerToneType): void {
  try {
    const ctx = getAudioContext();
    if (ctx) {
      const now = ctx.currentTime;

      if (type === 'valid') {
        // Ascending crisp confirmation chime (880Hz -> 1320Hz)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(880, now);
        osc1.frequency.setValueAtTime(1320, now + 0.085);
        gain1.gain.setValueAtTime(0.001, now);
        gain1.gain.exponentialRampToValueAtTime(0.26, now + 0.015);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.25);
      } else if (type === 'duplicate') {
        // Distinct double-beep warning for duplicate scan
        for (let i = 0; i < 2; i++) {
          const start = now + i * 0.14;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(i === 0 ? 440 : 330, start);
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.exponentialRampToValueAtTime(0.28, start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.11);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.12);
        }
      } else {
        // Low alert buzz for not found / invalid RG
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(210, now);
        osc.frequency.linearRampToValueAtTime(140, now + 0.34);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.24, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.39);
      }
    }
  } catch {
    // ignore WebAudio failures
  }

  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      if (type === 'valid') navigator.vibrate(100);
      else if (type === 'duplicate') navigator.vibrate([120, 70, 120]);
      else navigator.vibrate([220, 80, 220]);
    }
  } catch {
    // ignore vibration failures
  }
}
