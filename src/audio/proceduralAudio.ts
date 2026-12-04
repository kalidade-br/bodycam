import { resolvePublicAssetUrl } from '../types/bodycam';

export type FootstepSurface = 'mud' | 'wood';

interface WeaponSampleSlot {
  url: string;
  rawBytes: ArrayBuffer | null;
  buffer: AudioBuffer | null;
  trimStart: number;
  fetchStarted: boolean;
  decoding: boolean;
}

export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private samples: Record<'glock' | 'ak' | 'headshot', WeaponSampleSlot> = {
    glock: {
      url: resolvePublicAssetUrl('/assets/audio/pistol_shot.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    ak: {
      url: resolvePublicAssetUrl('/assets/aistudio/sovetsky_rastov72-ak74-sound-effect-351437_5ee165b8.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    headshot: {
      url: resolvePublicAssetUrl('/assets/aistudio/audio_66041527.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
  };
  private windGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private enabled = true;
  private artilleryTimer: number | null = null;
  private lastShellSoundMs = 0;

  private prefetchPromises: Promise<void>[] = [];

  constructor() {
    this.prefetchPromises = [
      this.prefetchSample('glock'),
      this.prefetchSample('ak'),
      this.prefetchSample('headshot'),
    ];
  }

  public whenSamplesPrefetched(): Promise<void> {
    if (this.prefetchPromises.length === 0) return Promise.resolve();
    const allSamples = Promise.all(this.prefetchPromises).then(() => undefined);
    const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, 10000));
    return Promise.race([allSamples, timeout]);
  }

  private prefetchSample(key: 'glock' | 'ak' | 'headshot'): Promise<void> {
    const slot = this.samples[key];
    if (slot.fetchStarted || typeof fetch !== 'function') return Promise.resolve();
    slot.fetchStarted = true;
    return fetch(slot.url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        if (!buf) return;
        slot.rawBytes = buf;
        this.decodeSampleIfReady(key);
      })
      .catch(() => {
        // Fallback to procedural synthesis if offline/unavailable
      });
  }

  private decodeSampleIfReady(key: 'glock' | 'ak' | 'headshot'): void {
    const slot = this.samples[key];
    if (!this.ctx || !slot.rawBytes || slot.buffer || slot.decoding) return;
    slot.decoding = true;
    const copy = slot.rawBytes.slice(0);
    void this.ctx
      .decodeAudioData(copy)
      .then((decoded) => {
        slot.buffer = decoded;
        if (key === 'headshot') {
          slot.trimStart = 0;
          return;
        }
        const ch = decoded.getChannelData(0);
        let firstActive = 0;
        for (let i = 0; i < Math.min(ch.length, Math.floor(decoded.sampleRate * 0.18)); i++) {
          if (Math.abs(ch[i]) > 0.035) {
            firstActive = Math.max(0, i - 24);
            break;
          }
        }
        slot.trimStart = firstActive / decoded.sampleRate;
      })
      .catch(() => {
        // Keep procedural fallback
      })
      .finally(() => {
        slot.decoding = false;
      });
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.windGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(enabled ? 0.045 : 0.0, this.ctx.currentTime, 0.25);
    }
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 3.0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.prefetchSample('glock');
    this.prefetchSample('ak');
    this.prefetchSample('headshot');
    this.decodeSampleIfReady('glock');
    this.decodeSampleIfReady('ak');
    this.decodeSampleIfReady('headshot');
    this.startAmbientWind();
    this.scheduleDistantArtillery();
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
    }
    return buffer;
  }

  private startAmbientWind(): void {
    if (!this.ctx || !this.noiseBuffer || this.windSource) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 280;
    filter.Q.value = 1.4;

    // Slow wind gust modulation
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.11;
    lfoGain.gain.value = 130;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    const gain = this.ctx.createGain();
    gain.gain.value = this.enabled ? 0.045 : 0.0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();

    this.windSource = src;
    this.windGain = gain;
  }

  private scheduleDistantArtillery(): void {
    if (this.artilleryTimer !== null) return;
    const triggerNext = () => {
      const delayMs = 11000 + Math.random() * 17000;
      this.artilleryTimer = window.setTimeout(() => {
        this.artilleryTimer = null;
        this.playDistantArtillery();
        triggerNext();
      }, delayMs);
    };
    triggerNext();
  }

  private playDistantArtillery(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Muffled sub-bass horizon thud + rumble tail
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(52 + Math.random() * 12, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + 0.55);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.09, now + 0.05);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.75);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(210, now);
    lp.frequency.exponentialRampToValueAtTime(65, now + 1.4);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.085, now + 0.08);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.6);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now, Math.random(), 1.65);
  }

  public playFootstep(intensity: number, isLeft: boolean, surface: FootstepSurface = 'mud'): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.min(1.2, Math.max(0.2, intensity));

    if (surface === 'wood') {
      // Hollow wooden duckboard plank resonance
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = isLeft ? 128 : 136;
      osc.frequency.setValueAtTime(baseFreq + Math.random() * 12, now);
      osc.frequency.exponentialRampToValueAtTime(54, now + 0.075);

      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.19 * clamped, now + 0.006);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      osc.connect(oscGain);
      oscGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(680, now);
      filter.Q.setValueAtTime(1.5, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.09 * clamped, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.ctx.destination);
      noise.start(now, Math.random() * 1.2, 0.07);
    } else {
      // Wet mud / grit boot impact
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'sine';
      const baseFreq = isLeft ? 68 : 74;
      osc.frequency.setValueAtTime(baseFreq + Math.random() * 6, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.09);

      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.14 * clamped, now + 0.008);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(oscGain);
      oscGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isLeft ? 920 : 1040, now);
      filter.Q.setValueAtTime(0.95, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.12 * clamped, now + 0.012);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.ctx.destination);
      noise.start(now, Math.random() * 1.4, 0.1);
    }
  }

  public playBreath(heavy: boolean, exertion?: number, isInhale = false): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const level = Math.max(0.05, Math.min(1.0, exertion ?? (heavy ? 0.78 : 0.14)));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    // Primary airway / throat formant
    const airway = this.ctx.createBiquadFilter();
    airway.type = 'bandpass';
    const baseFreq = isInhale ? 640 + level * 340 : 350 + level * 210;
    airway.frequency.setValueAtTime(baseFreq, now);
    airway.frequency.exponentialRampToValueAtTime(
      isInhale ? baseFreq * 1.18 : Math.max(220, baseFreq * 0.76),
      now + (isInhale ? 0.22 : 0.34)
    );
    airway.Q.setValueAtTime(isInhale ? 1.55 : 1.35, now);

    // Secondary open-mouth air turbulence when panting hard
    const mouthAir = this.ctx.createBiquadFilter();
    mouthAir.type = 'bandpass';
    mouthAir.frequency.setValueAtTime(isInhale ? 1950 : 1280, now);
    mouthAir.Q.setValueAtTime(1.15, now);

    const dur = isInhale
      ? 0.21 + (1 - level) * 0.16
      : 0.28 + (1 - level) * 0.24;
    const peakGain = (isInhale ? 0.014 : 0.017) + level * level * (isInhale ? 0.115 : 0.135);

    const mainGain = this.ctx.createGain();
    mainGain.gain.setValueAtTime(0.0008, now);
    mainGain.gain.linearRampToValueAtTime(peakGain, now + dur * (isInhale ? 0.42 : 0.24));
    mainGain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    const mouthGain = this.ctx.createGain();
    const mouthPeak = peakGain * (0.28 + level * 0.55);
    mouthGain.gain.setValueAtTime(0.0008, now);
    mouthGain.gain.linearRampToValueAtTime(mouthPeak, now + dur * (isInhale ? 0.45 : 0.22));
    mouthGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.95);

    noise.connect(airway);
    airway.connect(mainGain);
    mainGain.connect(this.ctx.destination);

    noise.connect(mouthAir);
    mouthAir.connect(mouthGain);
    mouthGain.connect(this.ctx.destination);

    noise.start(now, Math.random() * 1.6, dur + 0.04);

    // Subtle vocal-cord breathy sigh on heavy exhales
    if (!isInhale && level > 0.52) {
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(126 + level * 18, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + dur * 0.85);

      oGain.gain.setValueAtTime(0.0005, now);
      oGain.gain.linearRampToValueAtTime(0.012 * (level - 0.45), now + dur * 0.22);
      oGain.gain.exponentialRampToValueAtTime(0.0005, now + dur * 0.85);

      osc.connect(oGain);
      oGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur * 0.9);
    }
  }

  public playLanding(impactSpeed: number): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const strength = Math.min(1.4, Math.max(0.25, impactSpeed / 8.5));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(25, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28 * strength, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(860, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.16 * strength, now + 0.014);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.5, 0.16);
  }

  public playCrouchToggle(crouching: boolean): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(crouching ? 520 : 680, now);
    filter.Q.setValueAtTime(1.6, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.6, 0.13);
  }

  public playSlide(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);
    filter.Q.setValueAtTime(0.9, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now, 0.1, 0.48);
  }

  public playFlashlightClick(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(2200, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.018);

    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.025);
  }

  public playReloadStage(
    stage:
      | 'magCatch'
      | 'magOut'
      | 'magDrop'
      | 'magFumble'
      | 'magIn'
      | 'magTap'
      | 'boltPull'
      | 'boltRack'
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;

    if (stage === 'magDrop') {
      // Double-bounce empty magazine clatter on ground (hollow polymer + steel feed-lip ring)
      [
        { t: 0, amp: 1.0, pitch: 1.0 },
        { t: 0.088 + Math.random() * 0.032, amp: 0.44, pitch: 1.18 },
      ].forEach((b) => {
        if (!this.ctx || !this.noiseBuffer) return;
        const bt = now + b.t;
        const bodyOsc = this.ctx.createOscillator();
        const bodyGain = this.ctx.createGain();
        bodyOsc.type = 'triangle';
        bodyOsc.frequency.setValueAtTime((260 + Math.random() * 55) * b.pitch, bt);
        bodyOsc.frequency.exponentialRampToValueAtTime(105 * b.pitch, bt + 0.052);
        bodyGain.gain.setValueAtTime(0.001, bt);
        bodyGain.gain.linearRampToValueAtTime(0.11 * b.amp, bt + 0.004);
        bodyGain.gain.exponentialRampToValueAtTime(0.0008, bt + 0.058);
        bodyOsc.connect(bodyGain);
        bodyGain.connect(this.ctx.destination);
        bodyOsc.start(bt);
        bodyOsc.stop(bt + 0.065);

        const ringOsc = this.ctx.createOscillator();
        const ringGain = this.ctx.createGain();
        ringOsc.type = 'sine';
        ringOsc.frequency.setValueAtTime((1240 + Math.random() * 240) * b.pitch, bt);
        ringOsc.frequency.exponentialRampToValueAtTime(680 * b.pitch, bt + 0.045);
        ringGain.gain.setValueAtTime(0.001, bt);
        ringGain.gain.linearRampToValueAtTime(0.052 * b.amp, bt + 0.002);
        ringGain.gain.exponentialRampToValueAtTime(0.0008, bt + 0.05);
        ringOsc.connect(ringGain);
        ringGain.connect(this.ctx.destination);
        ringOsc.start(bt);
        ringOsc.stop(bt + 0.055);

        const n = this.ctx.createBufferSource();
        n.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1450 * b.pitch, bt);
        bp.Q.setValueAtTime(1.8, bt);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.001, bt);
        ng.gain.linearRampToValueAtTime(0.085 * b.amp, bt + 0.003);
        ng.gain.exponentialRampToValueAtTime(0.0008, bt + 0.048);
        n.connect(bp);
        bp.connect(ng);
        ng.connect(this.ctx.destination);
        n.start(bt, Math.random() * 0.5, 0.055);
      });
      return;
    }

    if (stage === 'magFumble') {
      // Nervous mag-tip rim bump / scrape against magwell lip
      const jitter = 0.88 + Math.random() * 0.26;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(590 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(240 * jitter, now + 0.036);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.095, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.048);

      const scrape = this.ctx.createBufferSource();
      scrape.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2150 * jitter, now);
      bp.Q.setValueAtTime(2.6, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.082, now + 0.004);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      scrape.connect(bp);
      bp.connect(ng);
      ng.connect(this.ctx.destination);
      scrape.start(now, Math.random() * 0.4, 0.065);
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = stage === 'boltRack' || stage === 'boltPull' ? 'sawtooth' : 'triangle';

    let noiseFreq = 1550;
    let noisePeak = 0.09;
    let noiseDur = 0.075;

    if (stage === 'magCatch') {
      osc.frequency.setValueAtTime(1650, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.024);
      gain.gain.setValueAtTime(0.085, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      noiseFreq = 2600;
      noisePeak = 0.065;
      noiseDur = 0.032;
    } else if (stage === 'magOut') {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(155, now + 0.065);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
      noiseFreq = 1480;
      noisePeak = 0.10;
      noiseDur = 0.085;
    } else if (stage === 'magIn') {
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(560, now + 0.044);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
      noiseFreq = 1750;
      noisePeak = 0.12;
      noiseDur = 0.075;
    } else if (stage === 'magTap') {
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.045);
      gain.gain.setValueAtTime(0.10, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      noiseFreq = 1280;
      noisePeak = 0.075;
      noiseDur = 0.055;
    } else if (stage === 'boltPull') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(890, now + 0.095);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.105);
      noiseFreq = 2250;
      noisePeak = 0.115;
      noiseDur = 0.105;
    } else {
      osc.frequency.setValueAtTime(810, now);
      osc.frequency.exponentialRampToValueAtTime(275, now + 0.078);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      noiseFreq = 2500;
      noisePeak = 0.145;
      noiseDur = 0.082;
    }

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + noiseDur + 0.03);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(noiseFreq, now);
    filter.Q.setValueAtTime(2.2, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(noisePeak, now + 0.006);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + noiseDur);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.4, noiseDur + 0.015);
  }

  public playGunshot(weapon: 'ak' | 'glock', distanceM = 0): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const atten = distanceM <= 0.5 ? 1.0 : Math.max(0.045, 1.0 / (1.0 + distanceM * 0.14));
    const isAk = weapon === 'ak';

    // Real MP3 weapon gunshot processed in real time with distance absorption & trench reflection
    const slot = this.samples[weapon];
    if (slot.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.playbackRate.value = isAk
        ? 0.975 + Math.random() * 0.05
        : 0.97 + Math.random() * 0.06;

      const airLp = this.ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const cutoff = distanceM <= 0.5 ? 16800 : Math.max(680, 14800 - distanceM * 265);
      airLp.frequency.setValueAtTime(cutoff, now);

      const mainGain = this.ctx.createGain();
      const baseVol = isAk
        ? distanceM <= 0.5
          ? 0.84
          : 0.78
        : distanceM <= 0.5
          ? 0.78
          : 0.72;
      mainGain.gain.setValueAtTime(baseVol * atten, now);

      src.connect(airLp);
      airLp.connect(mainGain);
      mainGain.connect(this.ctx.destination);

      // Subtle trench-wall early reflection echo tail
      const delay = this.ctx.createDelay(0.25);
      delay.delayTime.setValueAtTime(0.068 + Math.min(0.06, distanceM * 0.002), now);
      const echoLp = this.ctx.createBiquadFilter();
      echoLp.type = 'lowpass';
      echoLp.frequency.setValueAtTime(1250, now);
      const echoGain = this.ctx.createGain();
      echoGain.gain.setValueAtTime((isAk ? 0.19 : 0.16) * atten, now);

      airLp.connect(delay);
      delay.connect(echoLp);
      echoLp.connect(echoGain);
      echoGain.connect(this.ctx.destination);

      const maxClip = isAk ? 1.48 : 1.62;
      const playDur = Math.min(maxClip, Math.max(0.2, slot.buffer.duration - slot.trimStart));
      src.start(now, slot.trimStart, playDur);
      return;
    }

    // 1. Sharp supersonic muzzle crack / transient punch
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = isAk ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isAk ? 195 + Math.random() * 22 : 240 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + (isAk ? 0.11 : 0.075));

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime((isAk ? 0.34 : 0.24) * atten, now + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (isAk ? 0.13 : 0.09));
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);

    // 2. Concussive muzzle blast + trench echo tail (lowpass deepens with distance)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff = Math.max(650, (isAk ? 4800 : 3800) - distanceM * 85);
    filter.frequency.setValueAtTime(startCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + (isAk ? 0.42 : 0.26));

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime((isAk ? 0.42 : 0.30) * atten, now + 0.004);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + (isAk ? 0.44 : 0.28));

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.6, 0.48);
  }

  public playEmptyClick(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.014);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  public playShellCasingBounce(
    surface: 'mud' | 'wood' | 'metal' | 'brick',
    impactSpeed: number,
    distanceM = 0
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    if (distanceM > 10 || impactSpeed < 0.4) return;
    const nowMs = performance.now();
    if (nowMs - this.lastShellSoundMs < 24) return;
    this.lastShellSoundMs = nowMs;

    const now = this.ctx.currentTime;
    const atten = 1.0 / (1.0 + distanceM * 0.45);
    const speedAmp = Math.min(1.0, Math.max(0.2, (impactSpeed - 0.3) / 2.6));
    const amp = atten * speedAmp;

    if (surface === 'mud') {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1600 + Math.random() * 600, now);
      bp.Q.setValueAtTime(1.8, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.024 * amp, now + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0005, now + 0.028);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.ctx.destination);
      n.start(now, Math.random() * 0.5, 0.035);
      return;
    }

    const baseFreq =
      surface === 'metal'
        ? 4400 + Math.random() * 900
        : surface === 'brick'
          ? 3700 + Math.random() * 850
          : 2550 + Math.random() * 650;
    const ringDur = surface === 'metal' ? 0.085 : surface === 'brick' ? 0.068 : 0.045;
    const ringGainPeak = (surface === 'metal' ? 0.055 : surface === 'brick' ? 0.042 : 0.034) * amp;

    [1.0, 1.47].forEach((mult, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * mult, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(idx === 0 ? ringGainPeak : ringGainPeak * 0.55, now + 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0004, now + (idx === 0 ? ringDur : ringDur * 0.65));
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + ringDur + 0.01);
    });
  }

  public playBulletCrack(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3200 + Math.random() * 900, now);
    hp.Q.setValueAtTime(1.4, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    noise.connect(hp);
    hp.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.5, 0.08);
  }

  public playBulletImpact(isFlesh: boolean, isHeadshot: boolean, distanceM: number): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.08, 1.0 / (1.0 + distanceM * 0.09));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isHeadshot ? 1900 : isFlesh ? 680 : 1200, now);
    filter.Q.setValueAtTime(isFlesh ? 1.2 : 2.1, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((isHeadshot ? 0.24 : 0.14) * atten, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.4, 0.1);
  }

  public playHeadshot(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const slot = this.samples.headshot;
    if (!slot.buffer) {
      this.decodeSampleIfReady('headshot');
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.88, now);
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now, slot.trimStart);
  }

  public playHelmetRicochet(distanceM: number): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.12, 1.0 / (1.0 + distanceM * 0.075));

    // Steel war-helmet dome metallic ring (two inharmonic partials)
    const freqs = [1860 + Math.random() * 240, 2980 + Math.random() * 340];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.24);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime((idx === 0 ? 0.22 : 0.16) * atten, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0006, now + (idx === 0 ? 0.26 : 0.18));
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    });

    // High-velocity spark crack / graze transient
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(4200 + Math.random() * 800, now);
    hp.Q.setValueAtTime(1.8, now);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.28 * atten, now + 0.002);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.5, 0.09);
  }

  public playGoreCrunch(distanceM: number): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.10, 1.0 / (1.0 + distanceM * 0.08));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920, now);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.16);
    bp.Q.setValueAtTime(1.1, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.26 * atten, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    noise.connect(bp);
    bp.connect(g);
    g.connect(this.ctx.destination);
    noise.start(now, Math.random() * 0.4, 0.2);
  }

  public playPlayerHit(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Low chest thump + brief tinnitus ring
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
    gain.gain.setValueAtTime(0.36, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);

    const ring = this.ctx.createOscillator();
    const rGain = this.ctx.createGain();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(3450, now);
    rGain.gain.setValueAtTime(0.001, now);
    rGain.gain.linearRampToValueAtTime(0.032, now + 0.03);
    rGain.gain.exponentialRampToValueAtTime(0.0005, now + 1.4);
    ring.connect(rGain);
    rGain.connect(this.ctx.destination);
    ring.start(now);
    ring.stop(now + 1.45);
  }

  public playHeartbeat(intensity: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.28, Math.max(0.04, intensity * 0.24));

    [0, 0.19].forEach((offset, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 58 : 48, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.12);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(idx === 0 ? vol : vol * 0.72, now + offset + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.16);
    });
  }

  public dispose(): void {
    if (this.artilleryTimer !== null) {
      window.clearTimeout(this.artilleryTimer);
      this.artilleryTimer = null;
    }
    if (this.windSource) {
      try {
        this.windSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.windSource = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.noiseBuffer = null;
    this.windGain = null;
  }
}
