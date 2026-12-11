class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType, volume: number, delay = 0): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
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
