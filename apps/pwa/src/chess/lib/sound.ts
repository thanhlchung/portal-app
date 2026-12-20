type AudioContextConstructor = typeof AudioContext;

let context: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (context) return context;
  const constructor: AudioContextConstructor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  if (!constructor) return null;
  try {
    context = new constructor();
    return context;
  } catch {
    return null;
  }
}

function tone(frequency: number, duration: number, when: number, type: OscillatorType, gainValue: number): void {
  // Never create an AudioContext from a timer: browsers block that with an
  // autoplay warning. unlockAudio() creates it on a real user gesture, and
  // everything else only plays through an already running context.
  const audio = context;
  if (!audio || audio.state !== "running") return;
  const start = audio.currentTime + when;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

/** Call from a user gesture (tap, click, keyboard submit). */
export function unlockAudio(): void {
  const audio = getAudioContext();
  if (audio && audio.state === "suspended") void audio.resume();
}

export function playMove(enabled: boolean): void {
  if (!enabled) return;
  tone(260, 0.05, 0, "triangle", 0.045);
}

/**
 * A rejected move: a short descending minor second on a square wave. It is
 * deliberately distinct from the move/capture click, the solved arpeggio and
 * the softer sine "miss" used for hints and time-outs.
 */
export function playIncorrect(enabled: boolean): void {
  if (!enabled) return;
  tone(311.13, 0.1, 0, "square", 0.028);
  tone(277.18, 0.16, 0.085, "square", 0.026);
}

export function playCapture(enabled: boolean): void {
  if (!enabled) return;
  tone(170, 0.07, 0, "triangle", 0.06);
  tone(110, 0.08, 0.02, "sine", 0.04);
}

export function playSuccess(enabled: boolean): void {
  if (!enabled) return;
  tone(523.25, 0.14, 0, "sine", 0.06);
  tone(659.25, 0.14, 0.11, "sine", 0.055);
  tone(783.99, 0.22, 0.22, "sine", 0.05);
}

export function playMiss(enabled: boolean): void {
  if (!enabled) return;
  tone(233.08, 0.18, 0, "sine", 0.05);
  tone(155.56, 0.26, 0.13, "sine", 0.045);
}
