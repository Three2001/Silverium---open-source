import type { UiSoundPackId } from '../../shared/types';

export type UiSoundEvent =
  | 'click'
  | 'tab'
  | 'toggleOn'
  | 'toggleOff'
  | 'claim'
  | 'levelUp'
  | 'launch'
  | 'lightbox'
  | 'error';

interface SoundEngineConfig {
  enabled: boolean;
  pack: UiSoundPackId;
  volume: number;
}

let state: SoundEngineConfig = {
  enabled: true,
  pack: 'victorian-brass',
  volume: 0.45,
};

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioCtx) {
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => undefined);
    }
    return audioCtx;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor();
    return audioCtx;
  } catch {
    return null;
  }
}

export function configureSoundEngine(config: Partial<SoundEngineConfig>): void {
  state = {
    enabled: config.enabled ?? state.enabled,
    pack: config.pack ?? state.pack,
    volume:
      typeof config.volume === 'number'
        ? Math.max(0, Math.min(1, config.volume))
        : state.volume,
  };
}

function playTone(
  ctx: AudioContext,
  opts: {
    freq: number;
    endFreq?: number;
    type?: OscillatorType;
    gain: number;
    attack?: number;
    duration: number;
    delay?: number;
    filterFreq?: number;
  }
): void {
  const now = ctx.currentTime + (opts.delay ?? 0);
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, now);
  if (opts.endFreq && opts.endFreq !== opts.freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), now + opts.duration);
  }

  const attack = Math.min(opts.attack ?? 0.006, opts.duration * 0.4);
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.linearRampToValueAtTime(Math.max(0.0002, opts.gain), now + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  if (opts.filterFreq) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.filterFreq, now);
    osc.connect(filter);
    filter.connect(amp);
  } else {
    osc.connect(amp);
  }
  amp.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

export function playUiSound(event: UiSoundEvent, overridePack?: UiSoundPackId): void {
  const pack = overridePack ?? state.pack;
  if ((!state.enabled && !overridePack) || pack === 'silent' || state.volume <= 0.001) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) return;

  const v = state.volume * 0.18; // tasteful headroom; never clips

  try {
    if (pack === 'soft-tactile') {
      switch (event) {
        case 'click':
          playTone(ctx, { freq: 240, endFreq: 130, type: 'triangle', gain: v * 0.65, duration: 0.04, filterFreq: 950 });
          break;
        case 'tab':
          playTone(ctx, { freq: 310, endFreq: 210, type: 'triangle', gain: v * 0.55, duration: 0.055, filterFreq: 1100 });
          break;
        case 'toggleOn':
          playTone(ctx, { freq: 320, endFreq: 480, type: 'sine', gain: v * 0.65, duration: 0.07 });
          break;
        case 'toggleOff':
          playTone(ctx, { freq: 420, endFreq: 250, type: 'sine', gain: v * 0.55, duration: 0.065 });
          break;
        case 'claim':
          playTone(ctx, { freq: 440, type: 'sine', gain: v * 0.7, duration: 0.11 });
          playTone(ctx, { freq: 660, type: 'sine', gain: v * 0.65, duration: 0.18, delay: 0.06 });
          break;
        case 'levelUp':
          [392, 493.88, 587.33, 783.99].forEach((f, idx) => {
            playTone(ctx, { freq: f, type: 'sine', gain: v * 0.75, duration: 0.28, delay: idx * 0.07 });
          });
          break;
        case 'launch':
          playTone(ctx, { freq: 196, endFreq: 293.66, type: 'triangle', gain: v * 0.85, duration: 0.22, filterFreq: 900 });
          playTone(ctx, { freq: 392, type: 'sine', gain: v * 0.5, duration: 0.3, delay: 0.08 });
          break;
        case 'lightbox':
          playTone(ctx, { freq: 350, endFreq: 520, type: 'sine', gain: v * 0.5, duration: 0.12 });
          break;
        case 'error':
          playTone(ctx, { freq: 210, endFreq: 150, type: 'triangle', gain: v * 0.7, duration: 0.12, filterFreq: 700 });
          break;
      }
      return;
    }

    if (pack === 'crystal-chime') {
      switch (event) {
        case 'click':
          playTone(ctx, { freq: 1180, endFreq: 980, type: 'sine', gain: v * 0.48, duration: 0.07 });
          break;
        case 'tab':
          playTone(ctx, { freq: 880, type: 'sine', gain: v * 0.45, duration: 0.09 });
          playTone(ctx, { freq: 1320, type: 'sine', gain: v * 0.28, duration: 0.12, delay: 0.025 });
          break;
        case 'toggleOn':
          playTone(ctx, { freq: 784, type: 'sine', gain: v * 0.55, duration: 0.14 });
          playTone(ctx, { freq: 1174.66, type: 'sine', gain: v * 0.45, duration: 0.18, delay: 0.045 });
          break;
        case 'toggleOff':
          playTone(ctx, { freq: 987.77, type: 'sine', gain: v * 0.45, duration: 0.11 });
          playTone(ctx, { freq: 659.25, type: 'sine', gain: v * 0.38, duration: 0.14, delay: 0.04 });
          break;
        case 'claim':
          [784, 1046.5, 1318.5].forEach((f, idx) => {
            playTone(ctx, { freq: f, type: 'sine', gain: v * 0.55, duration: 0.26, delay: idx * 0.055 });
          });
          break;
        case 'levelUp':
          [587.33, 783.99, 987.77, 1174.66, 1567.98].forEach((f, idx) => {
            playTone(ctx, { freq: f, type: 'sine', gain: v * 0.6, duration: 0.36, delay: idx * 0.065 });
          });
          break;
        case 'launch':
          playTone(ctx, { freq: 523.25, type: 'sine', gain: v * 0.58, duration: 0.32 });
          playTone(ctx, { freq: 783.99, type: 'sine', gain: v * 0.5, duration: 0.38, delay: 0.06 });
          playTone(ctx, { freq: 1046.5, type: 'sine', gain: v * 0.42, duration: 0.42, delay: 0.12 });
          break;
        case 'lightbox':
          playTone(ctx, { freq: 659.25, type: 'sine', gain: v * 0.48, duration: 0.2 });
          playTone(ctx, { freq: 987.77, type: 'sine', gain: v * 0.35, duration: 0.24, delay: 0.04 });
          break;
        case 'error':
          playTone(ctx, { freq: 392, endFreq: 293.66, type: 'triangle', gain: v * 0.55, duration: 0.16, filterFreq: 1200 });
          break;
      }
      return;
    }

    // Default: victorian-brass (warm clockwork + brass chime)
    switch (event) {
      case 'click':
        playTone(ctx, { freq: 520, endFreq: 290, type: 'triangle', gain: v * 0.55, duration: 0.045, filterFreq: 1800 });
        playTone(ctx, { freq: 1480, type: 'sine', gain: v * 0.18, duration: 0.032 });
        break;
      case 'tab':
        playTone(ctx, { freq: 420, endFreq: 310, type: 'triangle', gain: v * 0.5, duration: 0.06, filterFreq: 1500 });
        playTone(ctx, { freq: 840, type: 'sine', gain: v * 0.25, duration: 0.08, delay: 0.02 });
        break;
      case 'toggleOn':
        playTone(ctx, { freq: 440, type: 'triangle', gain: v * 0.55, duration: 0.09, filterFreq: 1800 });
        playTone(ctx, { freq: 659.25, type: 'sine', gain: v * 0.55, duration: 0.18, delay: 0.045 });
        break;
      case 'toggleOff':
        playTone(ctx, { freq: 523.25, endFreq: 330, type: 'triangle', gain: v * 0.45, duration: 0.1, filterFreq: 1300 });
        break;
      case 'claim':
        playTone(ctx, { freq: 523.25, type: 'triangle', gain: v * 0.62, duration: 0.16, filterFreq: 2200 });
        playTone(ctx, { freq: 659.25, type: 'sine', gain: v * 0.58, duration: 0.22, delay: 0.055 });
        playTone(ctx, { freq: 1046.5, type: 'sine', gain: v * 0.45, duration: 0.34, delay: 0.11 });
        break;
      case 'levelUp':
        [392, 493.88, 587.33, 783.99, 987.77].forEach((f, idx) => {
          playTone(ctx, {
            freq: f,
            type: idx < 2 ? 'triangle' : 'sine',
            gain: v * 0.68,
            duration: idx === 4 ? 0.42 : 0.26,
            delay: idx * 0.075,
            filterFreq: 2400,
          });
        });
        break;
      case 'launch':
        playTone(ctx, { freq: 220, type: 'triangle', gain: v * 0.72, duration: 0.28, filterFreq: 1100 });
        playTone(ctx, { freq: 329.63, type: 'sine', gain: v * 0.52, duration: 0.34, delay: 0.05 });
        playTone(ctx, { freq: 440, type: 'sine', gain: v * 0.48, duration: 0.42, delay: 0.1 });
        break;
      case 'lightbox':
        playTone(ctx, { freq: 392, endFreq: 587.33, type: 'sine', gain: v * 0.45, duration: 0.18 });
        playTone(ctx, { freq: 1174.66, type: 'sine', gain: v * 0.22, duration: 0.24, delay: 0.04 });
        break;
      case 'error':
        playTone(ctx, { freq: 220, endFreq: 165, type: 'sawtooth', gain: v * 0.35, duration: 0.14, filterFreq: 680 });
        playTone(ctx, { freq: 175, endFreq: 130, type: 'triangle', gain: v * 0.4, duration: 0.16, delay: 0.09, filterFreq: 600 });
        break;
    }
  } catch {
    // audio failure must never break UI
  }
}
