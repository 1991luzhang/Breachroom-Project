import { getUiSettingsSnapshot, onGlobalMutedChange } from './uiSettings';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted: boolean = getUiSettingsSnapshot().muted;

  constructor() {
    onGlobalMutedChange((muted) => {
      this.setMuted(muted);
    });
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyMuteToActiveAudio();
  }

  private applyMuteToActiveAudio(): void {
    if (this.masterGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.muted ? 0 : 1, now);
      } catch {
        // Ignore Web Audio scheduling errors in restricted environments
      }
    }

    if (this.ctx) {
      if (this.muted && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      } else if (!this.muted && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    if (typeof document !== 'undefined') {
      const mediaElements = document.querySelectorAll<HTMLMediaElement>('audio, video');
      mediaElements.forEach((el) => {
        el.muted = this.muted;
      });
    }
  }

  private getContext(): { ctx: AudioContext; destination: AudioNode } | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : 1, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return {
      ctx: this.ctx,
      destination: this.masterGain ?? this.ctx.destination,
    };
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0
  ): void {
    const audio = this.getContext();
    if (!audio) return;

    const { ctx, destination } = audio;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click(): void {
    this.tone(540, 0.05, 'sine', 0.04);
  }

  hint(): void {
    this.tone(440, 0.09, 'triangle', 0.05, 0);
    this.tone(587.33, 0.12, 'triangle', 0.05, 0.07);
  }

  error(): void {
    this.tone(180, 0.14, 'sawtooth', 0.045, 0);
    this.tone(145, 0.18, 'sawtooth', 0.04, 0.09);
  }

  unlock(): void {
    this.tone(523.25, 0.12, 'sine', 0.06, 0);
    this.tone(659.25, 0.12, 'sine', 0.06, 0.09);
    this.tone(783.99, 0.16, 'sine', 0.065, 0.18);
    this.tone(1046.5, 0.28, 'sine', 0.07, 0.27);
  }

  achievement(): void {
    this.tone(659.25, 0.1, 'triangle', 0.05, 0);
    this.tone(987.77, 0.18, 'triangle', 0.06, 0.09);
  }
}

export const soundFX = new SoundEngine();
