export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS: Record<string, { label: string; gains: number[] }> = {
  flat: { label: "Flat Studio", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  harman: { label: "Harman IEM", gains: [3.2, 2.4, 0.8, -0.8, -0.5, 0.4, 2.2, 2.8, 1.5, 0.5] },
  warm: { label: "Warm Analog", gains: [3.5, 3.0, 2.0, 1.0, 0.2, -0.6, -1.2, -1.5, -1.0, -0.5] },
  vocal: { label: "Vocal Air", gains: [-1.5, -1.0, -0.5, 0.5, 1.8, 3.2, 3.5, 2.2, 1.4, 1.0] },
  basshead: { label: "Sub Basshead", gains: [6.0, 5.2, 3.4, 1.2, -0.5, -0.5, 0.8, 1.4, 1.0, 0.4] },
  latenight: { label: "Late Night", gains: [2.8, 2.2, 1.0, 0.4, 0, 0.6, 0.2, -1.4, -2.4, -3.0] },
};

export type ReverbPreset = "off" | "room" | "hall" | "cathedral";
export type AmbientKey = "rain" | "vinyl" | "cafe";

class WavAudioEngine {
  private ctx: AudioContext | null = null;
  private attachedDecks: [HTMLAudioElement | null, HTMLAudioElement | null] = [null, null];
  private failedDecks = new WeakSet<HTMLAudioElement>();
  private deckGains: [GainNode | null, GainNode | null] = [null, null];
  private mixerBus: GainNode | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array | null = null;

  private ambientGains: Partial<Record<AmbientKey, GainNode>> = {};
  private ambientLevels: Record<AmbientKey, number> = { rain: 0, vinyl: 0, cafe: 0 };
  private ambientStarted: Partial<Record<AmbientKey, boolean>> = {};
  private masterMuted = false;

  private currentGains: number[] = [...EQ_PRESETS.flat.gains];
  private currentReverb: ReverbPreset = "off";
  private reverbBuffers: Partial<Record<Exclude<ReverbPreset, "off">, AudioBuffer>> = {};

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private ensureDspChain(ctx: AudioContext) {
    if (this.mixerBus) return;
    this.mixerBus = ctx.createGain();
    this.mixerBus.gain.value = 1;

    this.eqNodes = EQ_BANDS.map((freq, idx) => {
      const filter = ctx.createBiquadFilter();
      filter.type =
        idx === 0
          ? "lowshelf"
          : idx === EQ_BANDS.length - 1
          ? "highshelf"
          : "peaking";
      filter.frequency.value = freq;
      filter.Q.value = 1.25;
      filter.gain.value = this.currentGains[idx] ?? 0;
      return filter;
    });

    let chain: AudioNode = this.mixerBus;
    for (const node of this.eqNodes) {
      chain.connect(node);
      chain = node;
    }

    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);

    this.dryGain.gain.value = 1;
    this.wetGain.gain.value = 0;

    chain.connect(this.dryGain);
    this.dryGain.connect(this.analyser);

    chain.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.analyser);

    this.analyser.connect(ctx.destination);
    this.setReverb(this.currentReverb, true);
  }

  public resume() {
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  public attachLocalDeck(deckIdx: 0 | 1, el: HTMLAudioElement | null) {
    if (!el || this.attachedDecks[deckIdx] === el || this.failedDecks.has(el)) return;
    const ctx = this.ensureContext();
    this.ensureDspChain(ctx);
    if (!this.mixerBus) return;

    try {
      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      gain.gain.value = deckIdx === 0 ? 1 : 0;
      source.connect(gain);
      gain.connect(this.mixerBus);
      this.attachedDecks[deckIdx] = el;
      this.deckGains[deckIdx] = gain;
    } catch (err) {
      this.failedDecks.add(el);
      console.warn("Wav AudioEngine deck attach skipped:", err);
    }
  }

  public attachLocalAudio(el: HTMLAudioElement | null) {
    this.attachLocalDeck(0, el);
  }

  public setDeckGainImmediate(deckIdx: 0 | 1, gain01: number) {
    const ctx = this.ctx;
    const node = this.deckGains[deckIdx];
    if (!ctx || !node) return;
    const clamped = Math.max(0, Math.min(1, gain01));
    const now = ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(clamped, now);
  }

  public rampDeckGain(
    deckIdx: 0 | 1,
    from01: number,
    to01: number,
    durationSec: number,
    curve: "in" | "out"
  ) {
    const ctx = this.ctx;
    const node = this.deckGains[deckIdx];
    if (!ctx || !node) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.08, durationSec);
    const startVal = Math.max(0, Math.min(1, from01));
    const endVal = Math.max(0, Math.min(1, to01));

    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(startVal, now);

    // 16-step equal-power sin/cos ramp (constant perceived loudness, WebKit-safe)
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const val =
        curve === "in"
          ? startVal + (endVal - startVal) * Math.sin(p * Math.PI * 0.5)
          : endVal + (startVal - endVal) * Math.cos(p * Math.PI * 0.5);
      node.gain.linearRampToValueAtTime(Math.max(0, Math.min(1, val)), now + dur * p);
    }
  }

  public getFrequencyData(): Uint8Array | null {
    if (!this.analyser || !this.freqBuf) return null;
    this.analyser.getByteFrequencyData(this.freqBuf as Uint8Array<ArrayBuffer>);
    return this.freqBuf;
  }

  public setBandGain(index: number, db: number) {
    this.currentGains[index] = db;
    if (this.eqNodes[index] && this.ctx) {
      this.eqNodes[index].gain.setTargetAtTime(db, this.ctx.currentTime, 0.03);
    }
  }

  public setAllGains(gains: number[]) {
    gains.forEach((db, i) => this.setBandGain(i, db));
  }

  public setReverb(preset: ReverbPreset, force = false) {
    if (!force && preset === this.currentReverb && this.convolver?.buffer) return;
    this.currentReverb = preset;
    if (!this.ctx || !this.convolver || !this.wetGain || !this.dryGain) return;

    const now = this.ctx.currentTime;
    if (preset === "off") {
      this.wetGain.gain.setTargetAtTime(0, now, 0.08);
      this.dryGain.gain.setTargetAtTime(1, now, 0.08);
      return;
    }

    const specs: Record<Exclude<ReverbPreset, "off">, { dur: number; decay: number; wet: number }> = {
      room: { dur: 1.1, decay: 2.8, wet: 0.24 },
      hall: { dur: 2.3, decay: 2.2, wet: 0.34 },
      cathedral: { dur: 3.8, decay: 1.8, wet: 0.42 },
    };

    const { dur, decay, wet } = specs[preset];
    let impulse = this.reverbBuffers[preset];
    if (!impulse || impulse.sampleRate !== this.ctx.sampleRate) {
      const rate = this.ctx.sampleRate;
      const len = Math.floor(rate * dur);
      impulse = this.ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        }
      }
      this.reverbBuffers[preset] = impulse;
    }
    this.convolver.buffer = impulse;
    this.wetGain.gain.setTargetAtTime(wet, now, 0.08);
    this.dryGain.gain.setTargetAtTime(1 - wet * 0.35, now, 0.08);
  }

  private startAmbientLayer(key: AmbientKey) {
    if (this.ambientStarted[key]) return;
    const ctx = this.ensureContext();
    const rate = ctx.sampleRate;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);

    if (key === "rain") {
      const len = rate * 4;
      const buf = ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const out = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.035;
          b6 = white * 0.115926;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1800;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 240;
      src.connect(lp);
      lp.connect(hp);
      hp.connect(gain);
      src.start();
    } else if (key === "vinyl") {
      const len = rate * 5;
      const buf = ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const out = buf.getChannelData(ch);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.04 * white) / 1.04;
          let sample = last * 0.14;
          if (Math.random() < 0.00045) {
            sample += (Math.random() * 2 - 1) * 0.65;
          }
          out[i] = sample;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 380;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 5200;
      src.connect(hp);
      hp.connect(lp);
      lp.connect(gain);
      src.start();
    } else if (key === "cafe") {
      const len = rate * 6;
      const buf = ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const out = buf.getChannelData(ch);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.02 * white) / 1.02;
          out[i] = last * 0.45;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 460;
      const warmth = ctx.createBiquadFilter();
      warmth.type = "peaking";
      warmth.frequency.value = 210;
      warmth.gain.value = 5;
      src.connect(lp);
      lp.connect(warmth);
      warmth.connect(gain);
      src.start();
    }

    this.ambientGains[key] = gain;
    this.ambientStarted[key] = true;
  }

  private applyAmbientGain(key: AmbientKey) {
    const ctx = this.ctx;
    const node = this.ambientGains[key];
    if (!ctx || !node) return;
    const level = this.masterMuted ? 0 : this.ambientLevels[key];
    const maxGain = key === "vinyl" ? 0.55 : key === "cafe" ? 0.75 : 0.65;
    node.gain.setTargetAtTime(level * level * maxGain, ctx.currentTime, 0.08);
  }

  public setMasterMuted(muted: boolean) {
    if (this.masterMuted === muted) return;
    this.masterMuted = muted;
    (["rain", "vinyl", "cafe"] as AmbientKey[]).forEach((k) => this.applyAmbientGain(k));
  }

  public setAmbientLevel(key: AmbientKey, level01: number) {
    const clamped = Math.max(0, Math.min(1, level01));
    this.ambientLevels[key] = clamped;
    if (clamped > 0.005 && !this.ambientStarted[key]) {
      this.startAmbientLayer(key);
    }
    const ctx = this.ctx;
    if (ctx && this.ambientGains[key]) {
      if (ctx.state === "suspended" && clamped > 0.005 && !this.masterMuted) {
        ctx.resume().catch(() => {});
      }
      this.applyAmbientGain(key);
    }
  }
}

export const audioEngine = new WavAudioEngine();
