export const NOTIFICATION_SOUNDS = [
  { id: 'chime', label: '🔔 Gold Chime' },
  { id: 'bell', label: '🛎️ Service Bell' },
  { id: 'pulse', label: '📢 Alert Pulse' },
  { id: 'soft', label: '✨ Soft Ping' },
  { id: 'none', label: '🔕 No Sound (Silent)' },
];

let sharedAudioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(ctx, freq, startOffset, duration, type = 'sine', peakGain = 0.16) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playNotificationSound(soundId) {
  if (!soundId || soundId === 'none') return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (soundId === 'chime') {
      playTone(ctx, 659.25, 0, 0.22, 'triangle', 0.18);
      playTone(ctx, 880, 0.14, 0.3, 'triangle', 0.2);
    } else if (soundId === 'bell') {
      playTone(ctx, 1046.5, 0, 0.45, 'sine', 0.2);
      playTone(ctx, 1567.98, 0.02, 0.35, 'sine', 0.1);
    } else if (soundId === 'pulse') {
      playTone(ctx, 740, 0, 0.12, 'square', 0.09);
      playTone(ctx, 740, 0.16, 0.12, 'square', 0.09);
      playTone(ctx, 987.77, 0.32, 0.24, 'triangle', 0.16);
    } else if (soundId === 'soft') {
      playTone(ctx, 523.25, 0, 0.28, 'sine', 0.14);
      playTone(ctx, 783.99, 0.12, 0.32, 'sine', 0.12);
    }
  } catch {
    // Browser blocked autoplay before user interaction
  }
}
