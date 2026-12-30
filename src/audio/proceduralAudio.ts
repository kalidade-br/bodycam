import { resolvePublicAssetUrl } from '../types/bodycam';

export type FootstepSurface = 'mud' | 'wood';

export interface AudioVec3 {
  x: number;
  y: number;
  z: number;
}

export interface AcousticProfile {
  roofCover: number;
  wallEnclosure: number;
  trenchDepth: number;
  tunnelAmount: number;
  tightness: number;
  nearestWallDist: number;
  avgWallDist: number;
  openness: number;
  enclosedness: number;
  trenchEcho: number;
  overhang: number;
  roofDist: number;
}

export interface BulletPassByOptions {
  weapon: 'ak' | 'glock' | 'sniper' | 'shotgun';
  missDist: number;
  shotDist: number;
  cpaPos: AudioVec3;
  dir: AudioVec3;
  occluded?: boolean;
  isRicochet?: boolean;
  speedMs?: number;
  shotOrigin?: AudioVec3;
  shotOccluded?: boolean;
  shotAcoustic?: AcousticProfile;
  ensureGunshotReport?: boolean;
}

export interface NpcAgonyBreathVoiceInput {
  id: number;
  distanceM: number;
  pan: number;
  intensity: number;
  rate: number;
  pos?: AudioVec3;
}

export interface NpcFootstepOptions {
  worldPos: AudioVec3;
  distanceM: number;
  speedMs: number;
  isLeft: boolean;
  surface?: FootstepSurface;
  occluded?: boolean;
  crouching?: boolean;
}

interface BulletFlybyClip {
  buffer: AudioBuffer;
  peakOffsetSec: number;
  kind: 'snap' | 'whiz' | 'whistle';
}

interface WeaponSampleSlot {
  url: string;
  rawBytes: ArrayBuffer | null;
  buffer: AudioBuffer | null;
  trimStart: number;
  fetchStarted: boolean;
  decoding: boolean;
}

type SampleSlotKey =
  | 'glock'
  | 'ak'
  | 'akBolt'
  | 'rifleBase'
  | 'shotgun'
  | 'akReload'
  | 'glockReload'
  | 'sniperReload'
  | 'shotgunPumpBack'
  | 'shotgunPumpFwd'
  | 'shotgunShellIn'
  | 'shotgunShellFumble'
  | 'shotgunShellPick'
  | 'headshot'
  | 'npcAgonyBreath'
  | 'bulletFlybyA'
  | 'bulletFlybyB'
  | 'footsteps'
  | 'grenadeExplosion'
  | 'grenadeCallout'
  | 'metalTargetImpact'
  | 'realShot1'
  | 'realShot2'
  | 'realShot3'
  | 'realShot4'
  | 'realShot5'
  | 'realShot6'
  | 'realFlyby1'
  | 'realFlyby2'
  | 'realFlyby3'
  | 'realFlyby4'
  | 'realBurst1'
  | 'realBurst2'
  | 'realBurst3'
  | 'realBurst4';

export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private samples: Record<SampleSlotKey, WeaponSampleSlot> = {
    glock: {
      url: resolvePublicAssetUrl('/assets/audio/glock_shot.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    ak: {
      url: resolvePublicAssetUrl('/assets/audio/ak_shot_new.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    akBolt: {
      url: resolvePublicAssetUrl('/assets/audio/ak_bolt_pull.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    rifleBase: {
      url: resolvePublicAssetUrl('/assets/audio/ak_shot.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    shotgun: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_shot.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    akReload: {
      url: resolvePublicAssetUrl('/assets/aistudio/Sound_Effect_-_AK-47_Reload__L_QKiIab_qg__f79312ad.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 1.24,
      fetchStarted: false,
      decoding: false,
    },
    glockReload: {
      url: resolvePublicAssetUrl('/assets/aistudio/AudioTranscriberAI_Csgo_Glock_Reload_sound_effect_3b3a9a35.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0.464,
      fetchStarted: false,
      decoding: false,
    },
    sniperReload: {
      url: resolvePublicAssetUrl('/assets/aistudio/AudioTranscriberAI_Blender_Sniper_Reload_Animation_Sound_Design_cdb86fb9.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0.02,
      fetchStarted: false,
      decoding: false,
    },
    shotgunPumpBack: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_pump_back.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    shotgunPumpFwd: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_pump_fwd.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    shotgunShellIn: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_shell_in.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    shotgunShellFumble: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_shell_fumble.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    shotgunShellPick: {
      url: resolvePublicAssetUrl('/assets/audio/shotgun_shell_pick.mp3'),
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
    npcAgonyBreath: {
      url: resolvePublicAssetUrl('/assets/aistudio/01KHVBRQJKX87V2SC8PZFKYH9D_c0187b4f.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    bulletFlybyA: {
      url: resolvePublicAssetUrl('/assets/aistudio/01KJ32F1B66RJYRDDE3M38A4P5_201069fe.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    bulletFlybyB: {
      url: resolvePublicAssetUrl('/assets/aistudio/01KJ32F1FTF3MKGACEQNM8QD3J_21205a23.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    footsteps: {
      url: resolvePublicAssetUrl('/assets/aistudio/audio_52b784e8d5_bc4c7751.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    grenadeExplosion: {
      url: resolvePublicAssetUrl('/assets/aistudio/24f36a0b852c63e97e34e7a2dde0bcee_c8252043.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    grenadeCallout: {
      url: resolvePublicAssetUrl('/assets/aistudio/call_of_duty_grenada_a410df80.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 0,
      fetchStarted: false,
      decoding: false,
    },
    metalTargetImpact: {
      url: resolvePublicAssetUrl('/assets/aistudio/Big_Metal_Impact_Sound_Effects_-_Celestial_SFX__mp3cut.net__dbbe0fcc.mp3'),
      rawBytes: null,
      buffer: null,
      trimStart: 1.0505,
      fetchStarted: false,
      decoding: false,
    },
    realShot1: { url: resolvePublicAssetUrl('/assets/audio/real_shot_1.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realShot2: { url: resolvePublicAssetUrl('/assets/audio/real_shot_2.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realShot3: { url: resolvePublicAssetUrl('/assets/audio/real_shot_3.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realShot4: { url: resolvePublicAssetUrl('/assets/audio/real_shot_4.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realShot5: { url: resolvePublicAssetUrl('/assets/audio/real_shot_5.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realShot6: { url: resolvePublicAssetUrl('/assets/audio/real_shot_6.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realFlyby1: { url: resolvePublicAssetUrl('/assets/audio/real_flyby_1.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realFlyby2: { url: resolvePublicAssetUrl('/assets/audio/real_flyby_2.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realFlyby3: { url: resolvePublicAssetUrl('/assets/audio/real_flyby_3.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realFlyby4: { url: resolvePublicAssetUrl('/assets/audio/real_flyby_4.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realBurst1: { url: resolvePublicAssetUrl('/assets/audio/real_burst_1.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realBurst2: { url: resolvePublicAssetUrl('/assets/audio/real_burst_2.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realBurst3: { url: resolvePublicAssetUrl('/assets/audio/real_burst_3.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
    realBurst4: { url: resolvePublicAssetUrl('/assets/audio/real_burst_4.mp3'), rawBytes: null, buffer: null, trimStart: 0, fetchStarted: false, decoding: false },
  };

  private readonly realShotKeys: ReadonlyArray<SampleSlotKey> = [
    'realShot1',
    'realShot2',
    'realShot3',
    'realShot4',
    'realShot5',
    'realShot6',
  ];
  private readonly realFlybyKeys: ReadonlyArray<SampleSlotKey> = [
    'realFlyby1',
    'realFlyby2',
    'realFlyby3',
    'realFlyby4',
  ];
  private readonly realBurstKeys: ReadonlyArray<SampleSlotKey> = [
    'realBurst1',
    'realBurst2',
    'realBurst3',
    'realBurst4',
  ];
  private lastRealShotKey: SampleSlotKey | null = null;
  private lastRealBurstKey: SampleSlotKey | null = null;
  private activeAmbienceVoices = 0;

  private flybyClips: BulletFlybyClip[] = [];
  private flybyVariantCursor = 0;
  private activeFlybyCount = 0;
  private lastFlybyMs = 0;
  private footstepClips: AudioBuffer[] = [];
  private footstepLeftCursor = 0;
  private footstepRightCursor = 1;
  private activeNpcFootsteps = 0;
  private activeRemoteShots = 0;
  private lastRemoteShotMs = 0;
  private activeImpacts = 0;
  private lastImpactMs = 0;
  private lastMatImpactMs = 0;
  private lastGrenadeBounceMs = 0;
  private lastGrenadeCalloutMs = 0;
  private pendingDisconnects: Array<{ expireAt: number; cleanups: Array<() => void> }> = [];
  private cleanupIntervalId: number | null = null;
  private concussionFilter: BiquadFilterNode | null = null;
  private concussionRestoreTimer: number | null = null;
  private warAmbienceTimer: number | null = null;
  private activeCalloutVoice: {
    src: AudioBufferSourceNode;
    lp: BiquadFilterNode;
    shelf: BiquadFilterNode;
    gain: GainNode;
    dryGain: GainNode;
    wetGain: GainNode;
    binaural: {
      input: AudioNode;
      output: AudioNode;
      update: (worldPos: AudioVec3, now: number, timeConst: number) => void;
      disconnect: () => void;
    } | null;
    worldPos: AudioVec3;
    distanceM: number;
    occluded: boolean;
  } | null = null;

  // 3D Binaural / 8D HRTF Listener basis (stored in Babylon LH coordinates: +X right, +Y up, +Z fwd)
  private listenerPos: AudioVec3 = { x: 0, y: 0, z: 0 };
  private listenerFwd: AudioVec3 = { x: 0, y: 0, z: 1 };
  private listenerUp: AudioVec3 = { x: 0, y: 1, z: 0 };
  private listenerRight: AudioVec3 = { x: 1, y: 0, z: 0 };
  private hasListenerPose = false;

  // Master dynamics & organic dual-space convolution reverb graph
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private intimateDryBus: GainNode | null = null;
  private sfxDryBus: GainNode | null = null;
  private reverbSendBus: GainNode | null = null;
  private openFieldReturn: GainNode | null = null;
  private trenchReturn: GainNode | null = null;
  private bunkerReturn: GainNode | null = null;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private akReloadSource: AudioBufferSourceNode | null = null;
  private akReloadGain: GainNode | null = null;
  private akReloadStartedAt = -1;
  private sniperReloadSource: AudioBufferSourceNode | null = null;
  private sniperReloadGain: GainNode | null = null;
  private sniperReloadStartedAt = -1;
  private sniperBoltSource: AudioBufferSourceNode | null = null;
  private sniperBoltGain: GainNode | null = null;
  private sniperBoltStartedAt = -1;
  private glockStageSources = new Set<AudioBufferSourceNode>();
  private npcAgonyVoices = new Map<
    number,
    {
      src: AudioBufferSourceNode;
      hp: BiquadFilterNode;
      lp: BiquadFilterNode;
      binaural: {
        input: AudioNode;
        output: AudioNode;
        update: (worldPos: AudioVec3, now: number, timeConst: number) => void;
        disconnect: () => void;
      } | null;
      panner: StereoPannerNode | null;
      dryGain: GainNode;
      wetGain: GainNode;
      stopping: boolean;
      cleanupTimer: number | null;
    }
  >();

  private enabled = true;
  private zombieAudioMode = false;
  private lastZombieGroanMs = 0;
  private artilleryTimer: number | null = null;
  private lastShellSoundMs = 0;
  private lastTunnelAmount = -1;
  private lastTrenchDepth = -1;
  private lastEnclosedness = -1;
  private lastTrenchEcho = -1;
  private lastOverhang = -1;
  private activeEchoLayers = 0;
  private currentAcoustic: AcousticProfile = {
    roofCover: 0,
    wallEnclosure: 0,
    trenchDepth: 0,
    tunnelAmount: 0,
    tightness: 0,
    nearestWallDist: 11.5,
    avgWallDist: 11.5,
    openness: 1,
    enclosedness: 0,
    trenchEcho: 0,
    overhang: 0,
    roofDist: 6.8,
  };

  private prefetchPromises: Promise<void>[] = [];

  constructor() {
    this.prefetchPromises = [
      this.prefetchSample('glock'),
      this.prefetchSample('ak'),
      this.prefetchSample('akBolt'),
      this.prefetchSample('rifleBase'),
      this.prefetchSample('shotgun'),
      this.prefetchSample('akReload'),
      this.prefetchSample('glockReload'),
      this.prefetchSample('sniperReload'),
      this.prefetchSample('shotgunPumpBack'),
      this.prefetchSample('shotgunPumpFwd'),
      this.prefetchSample('shotgunShellIn'),
      this.prefetchSample('shotgunShellFumble'),
      this.prefetchSample('shotgunShellPick'),
      this.prefetchSample('headshot'),
      this.prefetchSample('npcAgonyBreath'),
      this.prefetchSample('bulletFlybyA'),
      this.prefetchSample('bulletFlybyB'),
      this.prefetchSample('footsteps'),
      this.prefetchSample('grenadeExplosion'),
      this.prefetchSample('grenadeCallout'),
      this.prefetchSample('metalTargetImpact'),
      ...this.realShotKeys.map((k) => this.prefetchSample(k)),
      ...this.realFlybyKeys.map((k) => this.prefetchSample(k)),
      ...this.realBurstKeys.map((k) => this.prefetchSample(k)),
    ];
  }

  public whenSamplesPrefetched(): Promise<void> {
    if (this.prefetchPromises.length === 0) return Promise.resolve();
    const allSamples = Promise.all(this.prefetchPromises).then(() => undefined);
    const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, 10000));
    return Promise.race([allSamples, timeout]);
  }

  private prefetchSample(key: SampleSlotKey): Promise<void> {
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

  private decodeSampleIfReady(key: SampleSlotKey): void {
    const slot = this.samples[key];
    if (!this.ctx || !slot.rawBytes || slot.buffer || slot.decoding) return;
    slot.decoding = true;
    const copy = slot.rawBytes.slice(0);
    void this.ctx
      .decodeAudioData(copy)
      .then((decoded) => {
        // Downmix weapon shots & headshot recordings to pure mono so baked-in stereo panning
        // never fights our real-ear 8D binaural spatializer.
        const isMonoSpatialKey =
          key === 'ak' ||
          key === 'akBolt' ||
          key === 'akReload' ||
          key === 'rifleBase' ||
          key === 'glock' ||
          key === 'shotgun' ||
          key === 'headshot' ||
          key === 'grenadeExplosion' ||
          key === 'grenadeCallout' ||
          key === 'metalTargetImpact' ||
          key.startsWith('realShot') ||
          key.startsWith('realBurst');
        const finalBuf =
          isMonoSpatialKey && this.ctx && decoded.numberOfChannels > 1
            ? this.downmixToMono(this.ctx, decoded)
            : decoded;
        slot.buffer = finalBuf;
        if (key === 'metalTargetImpact') {
          const ch = finalBuf.getChannelData(0);
          let onsetIdx = -1;
          for (let i = 0; i < ch.length; i++) {
            if (Math.abs(ch[i]) >= 0.02) {
              onsetIdx = i;
              break;
            }
          }
          if (onsetIdx >= 0) {
            const preRoll = Math.round(finalBuf.sampleRate * 0.0015);
            slot.trimStart = Math.max(0, (onsetIdx - preRoll) / finalBuf.sampleRate);
          } else {
            slot.trimStart = 1.0505;
          }
          return;
        }
        if (
          key === 'ak' ||
          key === 'akBolt' ||
          key === 'headshot' ||
          key === 'npcAgonyBreath' ||
          key === 'shotgun' ||
          key === 'shotgunPumpBack' ||
          key === 'shotgunPumpFwd' ||
          key === 'shotgunShellIn' ||
          key === 'shotgunShellFumble' ||
          key === 'shotgunShellPick' ||
          key === 'grenadeExplosion' ||
          key === 'grenadeCallout' ||
          key.startsWith('realShot') ||
          key.startsWith('realBurst')
        ) {
          slot.trimStart = 0;
          return;
        }
        if (key.startsWith('realFlyby') && this.ctx) {
          const monoClip = finalBuf.numberOfChannels > 1 ? this.downmixToMono(this.ctx, finalBuf) : finalBuf;
          const ch = monoClip.getChannelData(0);
          let peakIdx = 0;
          let peakVal = 0;
          for (let i = 0; i < ch.length; i++) {
            const av = Math.abs(ch[i]);
            if (av > peakVal) {
              peakVal = av;
              peakIdx = i;
            }
          }
          // Prepend real EXCLUSIVO bullet cracks ahead of/alongside existing whiz/whistle pool
          this.flybyClips.unshift({
            buffer: monoClip,
            peakOffsetSec: Math.max(0.012, peakIdx / monoClip.sampleRate),
            kind: 'snap',
          });
          slot.buffer = monoClip;
          slot.trimStart = 0;
          return;
        }
        if (key === 'bulletFlybyA' && this.ctx) {
          this.extractMonoFlybyClips(this.ctx, decoded, [
            { startSec: 0.04, endSec: 1.00, kind: 'snap' },
            { startSec: 3.48, endSec: 4.46, kind: 'snap' },
            { startSec: 6.60, endSec: 7.46, kind: 'snap' },
          ]);
          slot.trimStart = 0;
          return;
        }
        if (key === 'bulletFlybyB' && this.ctx) {
          this.extractMonoFlybyClips(this.ctx, decoded, [
            { startSec: 0.08, endSec: 1.02, kind: 'whiz' },
            { startSec: 3.72, endSec: 4.78, kind: 'whistle' },
            { startSec: 7.40, endSec: 8.30, kind: 'whiz' },
          ]);
          slot.trimStart = 0;
          return;
        }
        if (key === 'footsteps' && this.ctx) {
          this.extractMonoFootstepClips(this.ctx, decoded, [
            { startSec: 0.33, endSec: 0.79 },
            { startSec: 0.97, endSec: 1.37 },
            { startSec: 1.56, endSec: 1.97 },
            { startSec: 2.16, endSec: 2.60 },
            { startSec: 2.84, endSec: 3.31 },
            { startSec: 3.40, endSec: 3.89 },
          ]);
          slot.trimStart = 0;
          return;
        }
        if (key === 'akReload') {
          // Detect first mechanical mag-catch transient (>0.05) and keep a 0.265s hand-reach lead-in
          const ch = decoded.getChannelData(0);
          let firstClickIdx = -1;
          for (let i = 0; i < ch.length; i++) {
            if (Math.abs(ch[i]) > 0.05) {
              firstClickIdx = i;
              break;
            }
          }
          if (firstClickIdx >= 0) {
            const firstClickSec = firstClickIdx / decoded.sampleRate;
            slot.trimStart = Math.max(0, firstClickSec - 0.265);
          } else {
            slot.trimStart = decoded.duration > 4.8 ? 1.24 : 0;
          }
          return;
        }
        if (key === 'sniperReload') {
          // Anchor 0.058s before first mechanical mag-release transient (~0.078s -> trimStart ~0.020s)
          const ch = decoded.getChannelData(0);
          let firstClickIdx = -1;
          for (let i = 0; i < ch.length; i++) {
            if (Math.abs(ch[i]) > 0.045) {
              firstClickIdx = i;
              break;
            }
          }
          if (firstClickIdx >= 0) {
            const firstClickSec = firstClickIdx / decoded.sampleRate;
            slot.trimStart = Math.max(0, firstClickSec - 0.058);
          } else {
            slot.trimStart = 0.02;
          }
          return;
        }
        if (key === 'glockReload') {
          // Anchor at first mechanical transient (~0.464s) so each cut slice (magOut, magIn, magTap, boltPull, boltRack) aligns cleanly
          const ch = decoded.getChannelData(0);
          let firstClickIdx = -1;
          for (let i = 0; i < ch.length; i++) {
            if (Math.abs(ch[i]) > 0.03) {
              firstClickIdx = i;
              break;
            }
          }
          if (firstClickIdx >= 0) {
            slot.trimStart = firstClickIdx / decoded.sampleRate;
          } else {
            slot.trimStart = decoded.duration > 1.9 ? 0.464 : 0;
          }
          return;
        }
        const ch = finalBuf.getChannelData(0);
        let firstActive = 0;
        for (let i = 0; i < Math.min(ch.length, Math.floor(finalBuf.sampleRate * 0.18)); i++) {
          if (Math.abs(ch[i]) > 0.035) {
            firstActive = Math.max(0, i - 24);
            break;
          }
        }
        slot.trimStart = firstActive / finalBuf.sampleRate;
      })
      .catch(() => {
        // Keep procedural fallback
      })
      .finally(() => {
        slot.decoding = false;
      });
  }

  /** Downmixes a multi-channel AudioBuffer to clean mono preserving exact transient timing and energy. */
  private downmixToMono(ctx: AudioContext, src: AudioBuffer): AudioBuffer {
    const channels = src.numberOfChannels;
    if (channels <= 1) return src;
    const len = src.length;
    const mono = ctx.createBuffer(1, len, src.sampleRate);
    const out = mono.getChannelData(0);
    const inv = 1 / channels;
    for (let c = 0; c < channels; c++) {
      const data = src.getChannelData(c);
      for (let i = 0; i < len; i++) {
        out[i] += data[i] * inv;
      }
    }
    return mono;
  }

  /**
   * Extracts clean mono-downmixed bullet pass-by AudioBuffers from raw stereo recordings
   * (stripping baked-in L->R pans so Web Audio HRTF PannerNode controls 360-degree 3D azimuth & elevation).
   */
  private extractMonoFlybyClips(
    ctx: AudioContext,
    decoded: AudioBuffer,
    ranges: ReadonlyArray<{ startSec: number; endSec: number; kind: 'snap' | 'whiz' | 'whistle' }>
  ): void {
    const sr = decoded.sampleRate;
    const chL = decoded.getChannelData(0);
    const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;
    const maxLen = decoded.length;

    for (let r = 0; r < ranges.length; r++) {
      const range = ranges[r];
      const wStart = Math.max(0, Math.floor(range.startSec * sr));
      const wEnd = Math.min(maxLen, Math.floor(range.endSec * sr));
      if (wEnd - wStart < Math.floor(sr * 0.12)) continue;

      let firstActive = wEnd;
      let lastActive = wStart;
      let peakAbs = 0;
      let peakIdx = Math.floor((wStart + wEnd) * 0.5);

      for (let i = wStart; i < wEnd; i++) {
        const m = 0.5 * (chL[i] + chR[i]);
        const am = Math.abs(m);
        if (am > 0.0035) {
          if (i < firstActive) firstActive = i;
          lastActive = i;
        }
        if (am > peakAbs) {
          peakAbs = am;
          peakIdx = i;
        }
      }

      if (peakAbs < 0.02 || lastActive <= firstActive) continue;

      const s0 = Math.max(wStart, firstActive - Math.floor(sr * 0.012));
      const s1 = Math.min(wEnd, lastActive + Math.floor(sr * 0.028));
      const sliceLen = Math.max(64, s1 - s0);
      const monoBuf = ctx.createBuffer(1, sliceLen, sr);
      const out = monoBuf.getChannelData(0);

      // Gentle consistency normalization across the 6 variations without crushing dynamics
      const normGain = Math.max(0.85, Math.min(1.42, 0.68 / Math.max(0.24, peakAbs)));
      const fadeInSamples = Math.max(1, Math.min(Math.floor(sr * 0.004), Math.floor(sliceLen * 0.1)));
      const fadeOutSamples = Math.max(1, Math.min(Math.floor(sr * 0.014), Math.floor(sliceLen * 0.15)));

      for (let i = 0; i < sliceLen; i++) {
        let sample = 0.5 * (chL[s0 + i] + chR[s0 + i]) * normGain;
        if (i < fadeInSamples) {
          sample *= i / fadeInSamples;
        } else if (i >= sliceLen - fadeOutSamples) {
          sample *= (sliceLen - 1 - i) / fadeOutSamples;
        }
        out[i] = Math.max(-0.98, Math.min(0.98, sample));
      }

      this.flybyClips.push({
        buffer: monoBuf,
        peakOffsetSec: Math.max(0.02, (peakIdx - s0) / sr),
        kind: range.kind,
      });
    }
  }

  /**
   * Extracts clean, normalized mono footstep clips from the multi-step recording
   * so each player & 3D NPC footfall stays tightly synchronized to stride cadence and speed.
   */
  private extractMonoFootstepClips(
    ctx: AudioContext,
    decoded: AudioBuffer,
    ranges: ReadonlyArray<{ startSec: number; endSec: number }>
  ): void {
    const sr = decoded.sampleRate;
    const chL = decoded.getChannelData(0);
    const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;
    const maxLen = decoded.length;
    const extracted: AudioBuffer[] = [];

    for (let r = 0; r < ranges.length; r++) {
      const range = ranges[r];
      const wStart = Math.max(0, Math.floor(range.startSec * sr));
      const wEnd = Math.min(maxLen, Math.floor(range.endSec * sr));
      if (wEnd - wStart < Math.floor(sr * 0.12)) continue;

      let firstActive = wEnd;
      let lastActive = wStart;
      let peakAbs = 0;

      for (let i = wStart; i < wEnd; i++) {
        const m = 0.5 * (chL[i] + chR[i]);
        const am = Math.abs(m);
        if (am > 0.008 && i < firstActive) {
          firstActive = i;
        }
        if (am > 0.003) {
          lastActive = i;
        }
        if (am > peakAbs) {
          peakAbs = am;
        }
      }

      if (peakAbs < 0.02 || lastActive <= firstActive) continue;

      const s0 = Math.max(wStart, firstActive - Math.floor(sr * 0.012));
      const s1 = Math.min(wEnd, lastActive + Math.floor(sr * 0.028));
      const sliceLen = Math.max(64, s1 - s0);
      const monoBuf = ctx.createBuffer(1, sliceLen, sr);
      const out = monoBuf.getChannelData(0);

      // Gentle consistency normalization across all 6 steps while preserving natural grit dynamics
      const normGain = Math.max(0.95, Math.min(4.8, 0.48 / Math.max(0.08, peakAbs)));
      const fadeInSamples = Math.max(1, Math.min(Math.floor(sr * 0.003), Math.floor(sliceLen * 0.08)));
      const fadeOutSamples = Math.max(1, Math.min(Math.floor(sr * 0.022), Math.floor(sliceLen * 0.22)));

      for (let i = 0; i < sliceLen; i++) {
        let sample = 0.5 * (chL[s0 + i] + chR[s0 + i]) * normGain;
        if (i < fadeInSamples) {
          sample *= i / fadeInSamples;
        } else if (i >= sliceLen - fadeOutSamples) {
          sample *= (sliceLen - 1 - i) / fadeOutSamples;
        }
        out[i] = Math.max(-0.96, Math.min(0.96, sample));
      }

      extracted.push(monoBuf);
    }

    if (extracted.length > 0) {
      this.footstepClips = extracted;
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? 0.94 : 0.0, this.ctx.currentTime, 0.08);
    }
    if (!enabled) {
      this.stopAllNpcAgonyBreathing();
    }
    if (this.windGain && this.ctx) {
      const tun = Math.max(0, this.lastTunnelAmount);
      const targetWind = enabled ? 0.036 * (1 - tun * 0.65) : 0.0;
      this.windGain.gain.setTargetAtTime(targetWind, this.ctx.currentTime, 0.2);
    }
  }

  /**
   * Synchronizes the Web Audio 3D AudioListener pose with the player's bodycam/head
   * every render frame so HRTF binaural spatial audio accurately tracks head yaw, pitch, and lean.
   * Converts Babylon left-handed (+X right, +Y up, +Z fwd) to Web Audio right-handed (Z negated).
   */
  public updateListener(pos: AudioVec3, fwd: AudioVec3, up: AudioVec3): void {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;

    const fLen = Math.hypot(fwd.x, fwd.y, fwd.z) || 1;
    const fnx = fwd.x / fLen;
    const fny = fwd.y / fLen;
    const fnz = fwd.z / fLen;
    this.listenerFwd.x = fnx;
    this.listenerFwd.y = fny;
    this.listenerFwd.z = fnz;

    const uLen = Math.hypot(up.x, up.y, up.z) || 1;
    const unx = up.x / uLen;
    const uny = up.y / uLen;
    const unz = up.z / uLen;
    this.listenerUp.x = unx;
    this.listenerUp.y = uny;
    this.listenerUp.z = unz;

    // Babylon LH coordinate basis: right = up x forward (+X right when facing +Z with +Y up)
    const rx = uny * fnz - unz * fny;
    const ry = unz * fnx - unx * fnz;
    const rz = unx * fny - uny * fnx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    this.listenerRight.x = rx / rLen;
    this.listenerRight.y = ry / rLen;
    this.listenerRight.z = rz / rLen;

    this.hasListenerPose = true;

    if (!this.ctx || this.ctx.state !== 'running') return;
    const listener = this.ctx.listener;
    if (!listener) return;

    const fx = fnx;
    const fy = fny;
    const fz = -fnz;
    const ux = unx;
    const uy = uny;
    const uz = -unz;

    try {
      if (listener.positionX && listener.forwardX && listener.upX) {
        const now = this.ctx.currentTime;
        listener.positionX.setValueAtTime(pos.x, now);
        listener.positionY.setValueAtTime(pos.y, now);
        listener.positionZ.setValueAtTime(-pos.z, now);
        listener.forwardX.setValueAtTime(fx, now);
        listener.forwardY.setValueAtTime(fy, now);
        listener.forwardZ.setValueAtTime(fz, now);
        listener.upX.setValueAtTime(ux, now);
        listener.upY.setValueAtTime(uy, now);
        listener.upZ.setValueAtTime(uz, now);
      } else {
        listener.setPosition?.(pos.x, pos.y, -pos.z);
        listener.setOrientation?.(fx, fy, fz, ux, uy, uz);
      }
    } catch {
      // Ignore transient audio param errors
    }
  }

  /**
   * Smoothly adapts the organic 3-space convolution reverb mix & wind muffling to the player's
   * real-time acoustic environment (open field vs open-sky trench/alley vs semi-covered bay vs sealed tunnel/bunker).
   */
  public setEnvironment(tunnelAmount: number, trenchDepth = 0, profile?: AcousticProfile): void {
    if (!this.ctx || !this.openFieldReturn || !this.bunkerReturn) return;
    const tun = Math.max(0, Math.min(1, tunnelAmount));
    const dep = Math.max(0, Math.min(1, trenchDepth));
    const enclosed = profile ? Math.max(0, Math.min(1, profile.enclosedness)) : tun;
    const trenchEcho = profile
      ? Math.max(0, Math.min(1, profile.trenchEcho))
      : dep * (1 - tun * 0.7);
    const overhang = profile ? Math.max(0, Math.min(1, profile.overhang)) : 0;

    if (profile) {
      this.currentAcoustic = { ...profile };
    } else {
      this.currentAcoustic.tunnelAmount = tun;
      this.currentAcoustic.trenchDepth = dep;
      this.currentAcoustic.enclosedness = enclosed;
      this.currentAcoustic.trenchEcho = trenchEcho;
      this.currentAcoustic.overhang = overhang;
      this.currentAcoustic.openness = Math.max(0, 1 - enclosed * 0.9);
      this.currentAcoustic.roofCover = tun;
      this.currentAcoustic.wallEnclosure = Math.max(tun, dep * 0.52);
    }

    if (
      Math.abs(tun - this.lastTunnelAmount) < 0.015 &&
      Math.abs(dep - this.lastTrenchDepth) < 0.02 &&
      Math.abs(enclosed - this.lastEnclosedness) < 0.02 &&
      Math.abs(trenchEcho - this.lastTrenchEcho) < 0.02 &&
      Math.abs(overhang - this.lastOverhang) < 0.02
    ) {
      return;
    }
    this.lastTunnelAmount = tun;
    this.lastTrenchDepth = dep;
    this.lastEnclosedness = enclosed;
    this.lastTrenchEcho = trenchEcho;
    this.lastOverhang = overhang;

    const now = this.ctx.currentTime;
    // Open field has a generous rolling sky echo; trenches boost wall slap while keeping sky roll;
    // enclosed rooms/tunnels suppress the outdoor tail and ramp tight chamber resonance.
    const openGain = Math.max(
      0.06,
      (0.72 + overhang * 0.08 + trenchEcho * 0.04) * (1 - enclosed * 0.88)
    );
    const trenchGain =
      (0.08 + trenchEcho * 0.84 + overhang * 0.34) * (1 - enclosed * 0.72);
    const bunkerGain = Math.max(
      0.02,
      enclosed * 0.94 + overhang * 0.32 + trenchEcho * 0.10 * (1 - enclosed)
    );

    this.openFieldReturn.gain.setTargetAtTime(openGain, now, 0.09);
    if (this.trenchReturn) {
      this.trenchReturn.gain.setTargetAtTime(trenchGain, now, 0.09);
    }
    this.bunkerReturn.gain.setTargetAtTime(bunkerGain, now, 0.09);

    const roofMute = profile ? profile.roofCover : tun;
    const wallMute = profile ? profile.wallEnclosure : Math.max(tun, dep * 0.4);
    if (this.windGain) {
      const targetWind = this.enabled
        ? 0.036 * (1 - Math.max(tun, roofMute * 0.65) * 0.72) * (1 - wallMute * 0.28)
        : 0.0;
      this.windGain.gain.setTargetAtTime(targetWind, now, 0.18);
    }
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(
        Math.max(105, 290 - roofMute * 135 - wallMute * 55),
        now,
        0.18
      );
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
      this.buildAcousticGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.prefetchSample('glock');
    this.prefetchSample('ak');
    this.prefetchSample('akBolt');
    this.prefetchSample('rifleBase');
    this.prefetchSample('shotgun');
    this.prefetchSample('akReload');
    this.prefetchSample('glockReload');
    this.prefetchSample('sniperReload');
    this.prefetchSample('shotgunPumpBack');
    this.prefetchSample('shotgunPumpFwd');
    this.prefetchSample('shotgunShellIn');
    this.prefetchSample('shotgunShellFumble');
    this.prefetchSample('shotgunShellPick');
    this.prefetchSample('headshot');
    this.prefetchSample('npcAgonyBreath');
    this.prefetchSample('bulletFlybyA');
    this.prefetchSample('bulletFlybyB');
    this.prefetchSample('footsteps');
    this.prefetchSample('grenadeExplosion');
    this.prefetchSample('grenadeCallout');
    for (const k of this.realShotKeys) this.prefetchSample(k);
    for (const k of this.realFlybyKeys) this.prefetchSample(k);
    for (const k of this.realBurstKeys) this.prefetchSample(k);
    this.decodeSampleIfReady('glock');
    this.decodeSampleIfReady('ak');
    this.decodeSampleIfReady('akBolt');
    this.decodeSampleIfReady('rifleBase');
    this.decodeSampleIfReady('shotgun');
    this.decodeSampleIfReady('akReload');
    this.decodeSampleIfReady('glockReload');
    this.decodeSampleIfReady('sniperReload');
    this.decodeSampleIfReady('shotgunPumpBack');
    this.decodeSampleIfReady('shotgunPumpFwd');
    this.decodeSampleIfReady('shotgunShellIn');
    this.decodeSampleIfReady('shotgunShellFumble');
    this.decodeSampleIfReady('shotgunShellPick');
    this.decodeSampleIfReady('headshot');
    this.decodeSampleIfReady('npcAgonyBreath');
    this.decodeSampleIfReady('bulletFlybyA');
    this.decodeSampleIfReady('bulletFlybyB');
    this.decodeSampleIfReady('footsteps');
    this.decodeSampleIfReady('grenadeExplosion');
    this.decodeSampleIfReady('grenadeCallout');
    for (const k of this.realShotKeys) this.decodeSampleIfReady(k);
    for (const k of this.realFlybyKeys) this.decodeSampleIfReady(k);
    for (const k of this.realBurstKeys) this.decodeSampleIfReady(k);
    this.startCleanupLoop();
    this.startAmbientWind();
    this.scheduleDistantArtillery();
    this.scheduleWarAmbience();
  }

  private buildAcousticGraph(ctx: AudioContext): void {
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.enabled ? 0.94 : 0.0;
    masterGain.connect(ctx.destination);

    // Soft-knee dynamics control prevents clipping during dense firefights while keeping transients punchy
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 4.0;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.15;
    compressor.connect(masterGain);

    // Master ear-concussion low-pass filter (transparent at 20kHz, drops briefly after nearby blasts)
    const concussionFilter = ctx.createBiquadFilter();
    concussionFilter.type = 'lowpass';
    concussionFilter.frequency.value = 20000;
    concussionFilter.Q.value = 0.55;
    concussionFilter.connect(compressor);

    const intimateDryBus = ctx.createGain();
    intimateDryBus.gain.value = 1.0;
    intimateDryBus.connect(concussionFilter);

    const sfxDryBus = ctx.createGain();
    sfxDryBus.gain.value = 1.0;
    sfxDryBus.connect(concussionFilter);

    // Pre-reverb acoustic conditioning: strips mud (<165Hz), tames harsh sibilance (>5.2kHz), and keeps low-mids clean
    const reverbSendBus = ctx.createGain();
    reverbSendBus.gain.value = 1.0;

    const sendHp = ctx.createBiquadFilter();
    sendHp.type = 'highpass';
    sendHp.frequency.value = 165;
    sendHp.Q.value = 0.65;

    const sendWarmCut = ctx.createBiquadFilter();
    sendWarmCut.type = 'peaking';
    sendWarmCut.frequency.value = 290;
    sendWarmCut.Q.value = 0.9;
    sendWarmCut.gain.value = -2.4;

    const sendLp = ctx.createBiquadFilter();
    sendLp.type = 'lowpass';
    sendLp.frequency.value = 5100;
    sendLp.Q.value = 0.58;

    reverbSendBus.connect(sendHp);
    sendHp.connect(sendWarmCut);
    sendWarmCut.connect(sendLp);

    const openConvolver = ctx.createConvolver();
    openConvolver.normalize = false;
    openConvolver.buffer = this.createOrganicImpulseResponse(ctx, 'open');

    const openReturn = ctx.createGain();
    openReturn.gain.value = 0.72;
    sendLp.connect(openConvolver);
    openConvolver.connect(openReturn);
    openReturn.connect(compressor);

    const trenchConvolver = ctx.createConvolver();
    trenchConvolver.normalize = false;
    trenchConvolver.buffer = this.createOrganicImpulseResponse(ctx, 'trench');

    const trenchReturn = ctx.createGain();
    trenchReturn.gain.value = 0.10;
    sendLp.connect(trenchConvolver);
    trenchConvolver.connect(trenchReturn);
    trenchReturn.connect(compressor);

    const bunkerConvolver = ctx.createConvolver();
    bunkerConvolver.normalize = false;
    bunkerConvolver.buffer = this.createOrganicImpulseResponse(ctx, 'tunnel');

    const bunkerReturn = ctx.createGain();
    bunkerReturn.gain.value = 0.03;
    sendLp.connect(bunkerConvolver);
    bunkerConvolver.connect(bunkerReturn);
    bunkerReturn.connect(compressor);

    this.masterGain = masterGain;
    this.masterCompressor = compressor;
    this.concussionFilter = concussionFilter;
    this.intimateDryBus = intimateDryBus;
    this.sfxDryBus = sfxDryBus;
    this.reverbSendBus = reverbSendBus;
    this.openFieldReturn = openReturn;
    this.trenchReturn = trenchReturn;
    this.bunkerReturn = bunkerReturn;
  }

  /**
   * Generates a decorrelated stereo organic impulse response with discrete early reflections,
   * velvet-smooth pre-delay bloom, time-varying air/earth high-frequency absorption, and L2 normalization.
   */
  private createOrganicImpulseResponse(
    ctx: AudioContext,
    kind: 'open' | 'trench' | 'tunnel'
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const isTunnel = kind === 'tunnel';
    const isTrench = kind === 'trench';
    const durSec = isTunnel ? 0.68 : isTrench ? 1.58 : 2.25;
    const length = Math.max(1, Math.floor(sr * durSec));
    const buffer = ctx.createBuffer(2, length, sr);

    const tauFast = isTunnel ? 0.095 : isTrench ? 0.21 : 0.34;
    const tauSlow = isTunnel ? 0.21 : isTrench ? 0.48 : 0.78;
    const preDelayEnd = isTunnel ? 0.012 : isTrench ? 0.028 : 0.078;
    const preDelayStart = isTunnel ? 0.0025 : isTrench ? 0.006 : 0.022;
    const startCutoff = isTunnel ? 3600 : isTrench ? 4800 : 5200;
    const endCutoff = isTunnel ? 420 : isTrench ? 600 : 620;
    const hpCutoff = isTunnel ? 95 : isTrench ? 125 : 145;
    const hpAlpha = (2 * Math.PI * hpCutoff) / (sr + 2 * Math.PI * hpCutoff);
    const targetNorm = isTunnel ? 0.56 : isTrench ? 0.52 : 0.50;

    // Asymmetric early reflection taps modeling sealed chamber walls vs trench banks vs distant terrain
    const tapCount = isTunnel ? 28 : isTrench ? 26 : 22;
    const earlyTaps: Array<{ sample: number; l: number; r: number }> = [];
    for (let k = 0; k < tapCount; k++) {
      const frac = k / Math.max(1, tapCount - 1);
      const tapSec = isTunnel
        ? 0.0025 + Math.pow(frac, 1.25) * 0.036 + Math.random() * 0.002
        : isTrench
          ? 0.006 + Math.pow(frac, 1.3) * 0.068 + Math.random() * 0.004
          : 0.024 + Math.pow(frac, 1.35) * 0.165 + Math.random() * 0.009;
      const tapSample = Math.min(length - 1, Math.floor(tapSec * sr));
      const amp =
        (isTunnel ? 0.74 : isTrench ? 0.68 : 0.56) *
        Math.exp(-tapSec * (isTunnel ? 24 : isTrench ? 14 : 9.5)) *
        (k % 2 === 0 ? 1 : -1);
      const pan = (k % 2 === 0 ? -1 : 1) * (0.28 + Math.random() * 0.58);
      const panAngle = ((pan + 1) * Math.PI) * 0.25;
      earlyTaps.push({
        sample: tapSample,
        l: amp * Math.cos(panAngle),
        r: amp * Math.sin(panAngle),
      });
    }

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      let hp = 0;

      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const tNorm = Math.min(1, t / durSec);

        // Soft velvet onset prevents metallic comb-filter buzz right after the dry transient
        let onset = 0;
        if (t > preDelayStart) {
          const u = Math.min(1, (t - preDelayStart) / Math.max(0.001, preDelayEnd - preDelayStart));
          onset = u * u * (3 - 2 * u);
        }

        // Gaussian-approximated white noise (3 uniform draws) for silky natural diffusion
        const gNoise = (Math.random() + Math.random() + Math.random() - 1.5) * 0.66;
        const env = (0.64 * Math.exp(-t / tauFast) + 0.36 * Math.exp(-t / tauSlow)) * onset;

        // Progressive air & soil absorption: highs decay faster than warm midrange
        const fc = endCutoff + (startCutoff - endCutoff) * Math.pow(1 - tNorm, 1.65);
        const lpAlpha = Math.min(0.92, (2 * Math.PI * fc) / (sr + 2 * Math.PI * fc));
        lp += lpAlpha * (gNoise * env - lp);
        hp += hpAlpha * (lp - hp);
        data[i] = lp - hp;
      }

      // Inject smoothed early reflections
      for (let k = 0; k < earlyTaps.length; k++) {
        const tap = earlyTaps[k];
        const g = ch === 0 ? tap.l : tap.r;
        const sIdx = tap.sample;
        if (sIdx >= 1 && sIdx < length - 2) {
          data[sIdx - 1] += g * 0.25;
          data[sIdx] += g * 0.65;
          data[sIdx + 1] += g * 0.30;
        }
      }

      // Sample-rate independent L2 energy normalization so wet reverb stays crystal clear
      let energy = 0;
      for (let i = 0; i < length; i++) {
        energy += data[i] * data[i];
      }
      const norm = Math.sqrt(Math.max(1e-8, energy));
      const scale = targetNorm / norm;
      for (let i = 0; i < length; i++) {
        data[i] *= scale;
      }
    }

    return buffer;
  }

  /**
   * Computes physically modeled real-ear binaural (8D) spatial cues from a Babylon world position:
   * - Woodworth ITD (0 to ~0.66ms arrival delay between near & far ear)
   * - Enhanced natural ILD (dominant near ear, naturally audible far ear)
   * - Skull head-shadow low-pass cutoff (far ear loses sharp highs while near ear stays crisp)
   * - Rear-pinna spectral dimming (front vs back discrimination)
   */
  private computeBinaural8DParams(worldPos: AudioVec3): {
    delayL: number;
    delayR: number;
    gainL: number;
    gainR: number;
    lpL: number;
    lpR: number;
    rearLp: number;
    elevGainDb: number;
    sinAz: number;
  } {
    const dx = worldPos.x - this.listenerPos.x;
    const dy = worldPos.y - this.listenerPos.y;
    const dz = worldPos.z - this.listenerPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.001) {
      return {
        delayL: 0,
        delayR: 0,
        gainL: 1,
        gainR: 1,
        lpL: 19500,
        lpR: 19500,
        rearLp: 19500,
        elevGainDb: 0,
        sinAz: 0,
      };
    }

    const localRight = dx * this.listenerRight.x + dy * this.listenerRight.y + dz * this.listenerRight.z;
    const localUp = dx * this.listenerUp.x + dy * this.listenerUp.y + dz * this.listenerUp.z;
    const localFwd = dx * this.listenerFwd.x + dy * this.listenerFwd.y + dz * this.listenerFwd.z;

    // Smooth near-field blend inside 0.45m prevents abrupt ear jumps right through the head center
    const nearBlend = Math.min(1, dist / 0.45);
    const sinAz = Math.max(-1, Math.min(1, (localRight / dist) * nearBlend));
    const side = Math.abs(sinAz);
    const horiz = Math.hypot(localRight, localFwd) || 0.0001;
    const cosAz = (localFwd / horiz) * nearBlend;
    const sinEl = Math.max(-1, Math.min(1, (localUp / dist) * nearBlend));

    // Woodworth's formula: head radius a = 0.088m, speed of sound c = 343 m/s (~0.66ms max ITD)
    const theta = Math.asin(side);
    const itdSec = Math.min(0.00072, (0.088 / 343) * (theta + side));
    const delayL = sinAz > 0 ? itdSec : 0; // source on right -> left ear hears later
    const delayR = sinAz < 0 ? itdSec : 0; // source on left -> right ear hears later

    // Real-world ILD: facing ear is noticeably stronger (+1.4 dB), far ear stays naturally audible (~0.36x)
    const rearMul = cosAz < 0 ? 1.0 - 0.14 * (-cosAz) : 1.0;
    const nearGain = (1.0 + 0.18 * side) * rearMul;
    const farGain = Math.max(0.28, 1.0 - 0.64 * Math.pow(side, 0.82)) * rearMul;
    const gainL = sinAz > 0 ? farGain : nearGain;
    const gainR = sinAz < 0 ? farGain : nearGain;

    // Skull shadow low-pass: facing ear stays crisp (~19.5kHz), opposite ear warms to ~2.1kHz at 90 deg
    const farShadowFreq = Math.max(2050, 19500 * Math.exp(-side * 2.25));
    const lpL = sinAz > 0 ? farShadowFreq : 19500;
    const lpR = sinAz < 0 ? farShadowFreq : 19500;

    // Pinna front-to-back cue: sounds behind head lose upper air presence (>6.8kHz)
    const rearAmount = Math.max(0, -cosAz);
    const rearLp = Math.max(6600, 19500 * Math.exp(-rearAmount * 1.08));

    // Subtle elevation presence cue (overhead slightly brighter, underfoot slightly warmer)
    const elevGainDb = sinEl * 2.2;

    return { delayL, delayR, gainL, gainR, lpL, lpR, rearLp, elevGainDb, sinAz };
  }

  /**
   * Batched node cleanup prevents hundreds of orphaned DelayNode/BiquadFilterNode graphs
   * from piling up on the Web Audio rendering thread during sustained firefights.
   */
  private startCleanupLoop(): void {
    if (this.cleanupIntervalId !== null) return;
    this.cleanupIntervalId = window.setInterval(() => {
      if (this.pendingDisconnects.length === 0) return;
      const nowMs = performance.now();
      let writeIdx = 0;
      for (let i = 0; i < this.pendingDisconnects.length; i++) {
        const entry = this.pendingDisconnects[i];
        if (nowMs >= entry.expireAt) {
          for (let k = 0; k < entry.cleanups.length; k++) {
            try {
              entry.cleanups[k]();
            } catch {
              // Ignore already disconnected node errors
            }
          }
        } else {
          this.pendingDisconnects[writeIdx++] = entry;
        }
      }
      this.pendingDisconnects.length = writeIdx;
    }, 250);
  }

  private scheduleDisconnect(lifeSec: number, ...cleanups: Array<() => void>): void {
    this.pendingDisconnects.push({
      expireAt: performance.now() + Math.max(120, Math.round(lifeSec * 1000)),
      cleanups,
    });
  }

  /**
   * Creates a lightweight real-ear 8D binaural stereo processing graph (ITD + ILD + head shadow + rear pinna).
   * Static one-shots omit unused filters/delays on the near ear, cutting per-voice CPU cost in half.
   */
  private createBinaural8DNode(
    worldPos: AudioVec3,
    dynamic = false
  ): {
    input: AudioNode;
    output: AudioNode;
    update: (pos: AudioVec3, now: number, timeConst: number) => void;
    disconnect: () => void;
  } | null {
    if (!this.ctx || typeof this.ctx.createChannelMerger !== 'function') return null;
    try {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const p = this.computeBinaural8DParams(worldPos);
      const nodesToDisconnect: AudioNode[] = [];

      const merger = ctx.createChannelMerger(2);
      nodesToDisconnect.push(merger);

      if (!dynamic) {
        // Ultra-fast static 8D graph: only allocate pinna/elev/delay/shadow nodes that are actually audible
        let headNode: AudioNode | null = null;
        let feedNode: AudioNode | null = null;
        const appendFilter = (node: BiquadFilterNode) => {
          nodesToDisconnect.push(node);
          if (!headNode) {
            headNode = node;
            feedNode = node;
          } else {
            feedNode!.connect(node);
            feedNode = node;
          }
        };

        if (p.rearLp < 16500) {
          const pinnaFilter = ctx.createBiquadFilter();
          pinnaFilter.type = 'lowpass';
          pinnaFilter.frequency.setValueAtTime(p.rearLp, now);
          pinnaFilter.Q.setValueAtTime(0.55, now);
          appendFilter(pinnaFilter);
        }
        if (Math.abs(p.elevGainDb) > 0.35) {
          const elevShelf = ctx.createBiquadFilter();
          elevShelf.type = 'peaking';
          elevShelf.frequency.setValueAtTime(6800, now);
          elevShelf.Q.setValueAtTime(0.85, now);
          elevShelf.gain.setValueAtTime(p.elevGainDb, now);
          appendFilter(elevShelf);
        }

        const gainL = ctx.createGain();
        const gainR = ctx.createGain();
        gainL.gain.setValueAtTime(p.gainL, now);
        gainR.gain.setValueAtTime(p.gainR, now);
        nodesToDisconnect.push(gainL, gainR);

        let leftTail: AudioNode = gainL;
        if (p.delayL > 0.00004 || p.lpL < 16500) {
          let chain: AudioNode = gainL;
          if (p.delayL > 0.00004) {
            const dL = ctx.createDelay(0.002);
            dL.delayTime.setValueAtTime(p.delayL, now);
            nodesToDisconnect.push(dL);
            chain.connect(dL);
            chain = dL;
          }
          if (p.lpL < 16500) {
            const fL = ctx.createBiquadFilter();
            fL.type = 'lowpass';
            fL.frequency.setValueAtTime(p.lpL, now);
            fL.Q.setValueAtTime(0.55, now);
            nodesToDisconnect.push(fL);
            chain.connect(fL);
            chain = fL;
          }
          leftTail = chain;
        }
        leftTail.connect(merger, 0, 0);

        let rightTail: AudioNode = gainR;
        if (p.delayR > 0.00004 || p.lpR < 16500) {
          let chain: AudioNode = gainR;
          if (p.delayR > 0.00004) {
            const dR = ctx.createDelay(0.002);
            dR.delayTime.setValueAtTime(p.delayR, now);
            nodesToDisconnect.push(dR);
            chain.connect(dR);
            chain = dR;
          }
          if (p.lpR < 16500) {
            const fR = ctx.createBiquadFilter();
            fR.type = 'lowpass';
            fR.frequency.setValueAtTime(p.lpR, now);
            fR.Q.setValueAtTime(0.55, now);
            nodesToDisconnect.push(fR);
            chain.connect(fR);
            chain = fR;
          }
          rightTail = chain;
        }
        rightTail.connect(merger, 0, 1);

        let input: AudioNode;
        if (headNode && feedNode) {
          input = headNode;
          (feedNode as AudioNode).connect(gainL);
          (feedNode as AudioNode).connect(gainR);
        } else {
          const split = ctx.createGain();
          split.gain.value = 1.0;
          nodesToDisconnect.push(split);
          split.connect(gainL);
          split.connect(gainR);
          input = split;
        }

        const disconnect = () => {
          for (let i = 0; i < nodesToDisconnect.length; i++) {
            try {
              nodesToDisconnect[i].disconnect();
            } catch {
              // Ignore disconnect errors
            }
          }
        };
        return { input, output: merger, update: () => {}, disconnect };
      }

      const input = ctx.createGain();
      input.gain.value = 1.0;

      const pinnaFilter = ctx.createBiquadFilter();
      pinnaFilter.type = 'lowpass';
      pinnaFilter.frequency.setValueAtTime(p.rearLp, now);
      pinnaFilter.Q.setValueAtTime(0.55, now);

      const elevShelf = ctx.createBiquadFilter();
      elevShelf.type = 'peaking';
      elevShelf.frequency.setValueAtTime(6800, now);
      elevShelf.Q.setValueAtTime(0.85, now);
      elevShelf.gain.setValueAtTime(p.elevGainDb, now);

      const delayL = ctx.createDelay(0.004);
      const delayR = ctx.createDelay(0.004);
      delayL.delayTime.setValueAtTime(p.delayL, now);
      delayR.delayTime.setValueAtTime(p.delayR, now);

      const lpL = ctx.createBiquadFilter();
      lpL.type = 'lowpass';
      lpL.frequency.setValueAtTime(p.lpL, now);
      lpL.Q.setValueAtTime(0.55, now);

      const lpR = ctx.createBiquadFilter();
      lpR.type = 'lowpass';
      lpR.frequency.setValueAtTime(p.lpR, now);
      lpR.Q.setValueAtTime(0.55, now);

      const gainL = ctx.createGain();
      const gainR = ctx.createGain();
      gainL.gain.setValueAtTime(p.gainL, now);
      gainR.gain.setValueAtTime(p.gainR, now);

      input.connect(pinnaFilter);
      pinnaFilter.connect(elevShelf);

      elevShelf.connect(delayL);
      delayL.connect(lpL);
      lpL.connect(gainL);
      gainL.connect(merger, 0, 0);

      elevShelf.connect(delayR);
      delayR.connect(lpR);
      lpR.connect(gainR);
      gainR.connect(merger, 0, 1);

      const update = (pos: AudioVec3, t: number, timeConst: number) => {
        const np = this.computeBinaural8DParams(pos);
        try {
          pinnaFilter.frequency.setTargetAtTime(np.rearLp, t, timeConst);
          elevShelf.gain.setTargetAtTime(np.elevGainDb, t, timeConst);
          delayL.delayTime.setTargetAtTime(np.delayL, t, timeConst);
          delayR.delayTime.setTargetAtTime(np.delayR, t, timeConst);
          lpL.frequency.setTargetAtTime(np.lpL, t, timeConst);
          lpR.frequency.setTargetAtTime(np.lpR, t, timeConst);
          gainL.gain.setTargetAtTime(np.gainL, t, timeConst);
          gainR.gain.setTargetAtTime(np.gainR, t, timeConst);
        } catch {
          // Ignore transient audio param scheduling errors
        }
      };

      const disconnect = () => {
        try {
          input.disconnect();
          pinnaFilter.disconnect();
          elevShelf.disconnect();
          delayL.disconnect();
          delayR.disconnect();
          lpL.disconnect();
          lpR.disconnect();
          gainL.disconnect();
          gainR.disconnect();
          merger.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      return { input, output: merger, update, disconnect };
    } catch {
      return null;
    }
  }

  private createSpatialPanner(pos: AudioVec3): PannerNode | null {
    if (!this.ctx || typeof this.ctx.createPanner !== 'function') return null;
    try {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'linear';
      panner.refDistance = 1;
      panner.maxDistance = 1000;
      panner.rolloffFactor = 0;
      panner.coneInnerAngle = 360;
      panner.coneOuterAngle = 360;
      panner.coneOuterGain = 1;
      const now = this.ctx.currentTime;
      if (panner.positionX) {
        panner.positionX.setValueAtTime(pos.x, now);
        panner.positionY.setValueAtTime(pos.y, now);
        panner.positionZ.setValueAtTime(-pos.z, now);
      } else {
        panner.setPosition?.(pos.x, pos.y, -pos.z);
      }
      return panner;
    } catch {
      return null;
    }
  }

  /**
   * Routes an audio source through the calibrated dry + organic stereo reverb bus,
   * placing any world-positioned source in vivid real-ear 8D binaural headphone space,
   * and guarantees full node disconnection after playback so gunfire never leaks audio nodes.
   */
  private routeToAcousticBus(
    source: AudioNode,
    dryLevel: number,
    reverbSendLevel: number,
    worldPos?: AudioVec3,
    autoCleanupSec = 1.9
  ): void {
    if (!this.ctx) return;
    const cleanups: Array<() => void> = [
      () => {
        try {
          source.disconnect();
        } catch {
          // Ignore
        }
      },
    ];
    let outNode: AudioNode = source;
    if (worldPos && this.hasListenerPose) {
      const binaural = this.createBinaural8DNode(worldPos, false);
      if (binaural) {
        source.connect(binaural.input);
        outNode = binaural.output;
        cleanups.push(() => binaural.disconnect());
      } else {
        const panner = this.createSpatialPanner(worldPos);
        if (panner) {
          source.connect(panner);
          outNode = panner;
          cleanups.push(() => {
            try {
              panner.disconnect();
            } catch {
              // Ignore
            }
          });
        }
      }
    }
    if (!this.sfxDryBus || !this.reverbSendBus) {
      outNode.connect(this.ctx.destination);
      this.scheduleDisconnect(autoCleanupSec, ...cleanups);
      return;
    }
    if (dryLevel > 0.001) {
      if (Math.abs(dryLevel - 1.0) < 0.025) {
        outNode.connect(this.sfxDryBus);
      } else {
        const dg = this.ctx.createGain();
        dg.gain.value = dryLevel;
        outNode.connect(dg);
        dg.connect(this.sfxDryBus);
        cleanups.push(() => {
          try {
            dg.disconnect();
          } catch {
            // Ignore
          }
        });
      }
    }
    if (reverbSendLevel > 0.001) {
      const wg = this.ctx.createGain();
      wg.gain.value = reverbSendLevel;
      outNode.connect(wg);
      wg.connect(this.reverbSendBus);
      cleanups.push(() => {
        try {
          wg.disconnect();
        } catch {
          // Ignore
        }
      });
    }
    this.scheduleDisconnect(autoCleanupSec, ...cleanups);
  }

  private routeIntimate(source: AudioNode): void {
    if (!this.ctx) return;
    if (this.intimateDryBus) {
      source.connect(this.intimateDryBus);
    } else {
      source.connect(this.ctx.destination);
    }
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
    filter.frequency.value = 285;
    filter.Q.value = 1.35;

    // Slow organic wind gust modulation
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.11;
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    const gain = this.ctx.createGain();
    gain.gain.value = this.enabled ? 0.036 : 0.0;

    src.connect(filter);
    filter.connect(gain);
    this.routeIntimate(gain);
    src.start();

    this.windSource = src;
    this.windFilter = filter;
    this.windGain = gain;
    this.windLfo = lfo;
  }

  public setZombieAudioMode(enabled: boolean): void {
    this.zombieAudioMode = enabled;
    if (enabled && this.artilleryTimer !== null) {
      window.clearTimeout(this.artilleryTimer);
      this.artilleryTimer = null;
    } else if (!enabled && this.ctx && this.artilleryTimer === null) {
      this.scheduleDistantArtillery();
    }
    if (enabled && this.warAmbienceTimer !== null) {
      window.clearTimeout(this.warAmbienceTimer);
      this.warAmbienceTimer = null;
    } else if (!enabled && this.ctx && this.warAmbienceTimer === null) {
      this.scheduleWarAmbience();
    }
    if (this.windFilter && this.ctx) {
      this.windFilter.frequency.setValueAtTime(enabled ? 195 : 285, this.ctx.currentTime);
    }
  }

  private scheduleDistantArtillery(): void {
    if (this.zombieAudioMode || this.artilleryTimer !== null) return;
    const triggerNext = () => {
      const delayMs = 11000 + Math.random() * 17000;
      this.artilleryTimer = window.setTimeout(() => {
        this.artilleryTimer = null;
        if (!this.zombieAudioMode) {
          this.playDistantArtillery();
          triggerNext();
        }
      }, delayMs);
    };
    triggerNext();
  }

  private playDistantArtillery(): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Place distant artillery booms in a real random 3D horizon direction around the player (8D immersion)
    const ang = Math.random() * Math.PI * 2;
    const horizonDist = 95 + Math.random() * 55;
    const boomPos: AudioVec3 = {
      x: this.listenerPos.x + Math.cos(ang) * horizonDist,
      y: this.listenerPos.y + 1.5 + Math.random() * 3.0,
      z: this.listenerPos.z + Math.sin(ang) * horizonDist,
    };

    // Muffled sub-bass horizon thud + organic directional valley tail
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(52 + Math.random() * 12, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + 0.55);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.095, now + 0.05);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(oscGain);
    this.routeToAcousticBus(oscGain, 0.92, 0.28, boomPos);
    osc.start(now);
    osc.stop(now + 0.75);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(260, now);
    lp.frequency.exponentialRampToValueAtTime(75, now + 1.45);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.092, now + 0.08);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.6);

    noise.connect(lp);
    lp.connect(nGain);
    this.routeToAcousticBus(nGain, 0.78, 0.54, boomPos, 1.9);
    noise.start(now, Math.random(), 1.65);
  }

  /**
   * Continuous realistic battlefield soundscape: layered distant bursts, rapid pipocos,
   * isolated single rifle shots, and distant pistol fire placed in 8D around the horizon
   * so the battlefield feels alive like a real firefight without altering weapon audio.
   */
  private scheduleWarAmbience(): void {
    if (this.zombieAudioMode || this.warAmbienceTimer !== null) return;
    const triggerNext = () => {
      // Dynamic pacing: active war rhythm (1.4s - 3.9s between distant events, brief occasional lulls)
      const isLull = Math.random() < 0.14;
      const delayMs = isLull ? 3600 + Math.random() * 2400 : 1200 + Math.random() * 2600;
      this.warAmbienceTimer = window.setTimeout(() => {
        this.warAmbienceTimer = null;
        if (!this.zombieAudioMode) {
          const r = Math.random();
          if (r < 0.05) {
            this.playDistantRadioCrackle();
          } else {
            const baseAng = Math.random() * Math.PI * 2;
            this.playWarAmbienceEvent(baseAng);
            // Crossfire overlap: distant reply from another direction on the horizon
            if (Math.random() < 0.42 && this.activeAmbienceVoices < 6) {
              const replyOffset = (Math.random() < 0.5 ? 1 : -1) * (1.1 + Math.random() * 1.9);
              const replyDelay = 280 + Math.random() * 980;
              window.setTimeout(() => {
                if (!this.zombieAudioMode && this.enabled && this.ctx?.state === 'running') {
                  this.playWarAmbienceEvent(baseAng + replyOffset, true);
                }
              }, replyDelay);
            }
          }
          triggerNext();
        }
      }, delayMs);
    };
    triggerNext();
  }

  private pickRandomDecodedSlot(keys: ReadonlyArray<SampleSlotKey>, lastKey?: SampleSlotKey | null): SampleSlotKey | null {
    const ready: SampleSlotKey[] = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!this.samples[k].buffer) {
        this.decodeSampleIfReady(k);
      }
      if (this.samples[k].buffer) {
        ready.push(k);
      }
    }
    if (ready.length === 0) return null;
    if (ready.length === 1) return ready[0];
    const filtered = lastKey ? ready.filter((k) => k !== lastKey) : ready;
    const pool = filtered.length > 0 ? filtered : ready;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private trackAmbienceVoice(lifeSec: number): void {
    this.activeAmbienceVoices++;
    window.setTimeout(() => {
      this.activeAmbienceVoices = Math.max(0, this.activeAmbienceVoices - 1);
    }, Math.max(180, Math.round(lifeSec * 1000)));
  }

  private playWarAmbienceEvent(angleRad?: number, preferLight = false): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    if (this.activeAmbienceVoices >= 8 || this.activeRemoteShots >= 8) return;

    const ang = angleRad ?? Math.random() * Math.PI * 2;
    const roll = Math.random();
    if (preferLight) {
      if (roll < 0.42) {
        this.playDistantSingleRifleShot(ang);
      } else if (roll < 0.78) {
        this.playDistantPistolExchange(ang);
      } else {
        this.playDistantPipocoBurst(ang);
      }
      return;
    }

    if (roll < 0.30) {
      this.playDistantSkirmishBurst(ang);
    } else if (roll < 0.56) {
      this.playDistantPipocoBurst(ang);
    } else if (roll < 0.79) {
      this.playDistantSingleRifleShot(ang);
    } else {
      this.playDistantPistolExchange(ang);
    }
  }

  /** Heavy real-operation automatic burst echoing across the distant hills in 8D. */
  private playDistantSkirmishBurst(angleRad?: number): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    if (this.activeAmbienceVoices >= 8) return;
    const now = this.ctx.currentTime;
    const ang = angleRad ?? Math.random() * Math.PI * 2;
    const dist = 70 + Math.random() * 88;
    const pos: AudioVec3 = {
      x: this.listenerPos.x + Math.cos(ang) * dist,
      y: this.listenerPos.y + 1.4 + Math.random() * 3.0,
      z: this.listenerPos.z + Math.sin(ang) * dist,
    };

    // Authentic voice-free real-operation firefight burst placed in 8D around the horizon
    const burstKey = this.pickRandomDecodedSlot(this.realBurstKeys, this.lastRealBurstKey);
    if (burstKey && this.samples[burstKey].buffer) {
      this.lastRealBurstKey = burstKey;
      const buf = this.samples[burstKey].buffer!;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.90 + Math.random() * 0.16;

      const airLp = this.ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const distNorm = (dist - 70) / 88;
      airLp.frequency.setValueAtTime(2100 - distNorm * 950 + Math.random() * 380, now);
      airLp.Q.setValueAtTime(0.55, now);

      const g = this.ctx.createGain();
      const targetVol = (0.095 + Math.random() * 0.055) * (1.0 - distNorm * 0.28);
      const maxStart = Math.max(0, buf.duration - 2.2);
      const startOff = Math.random() < 0.45 ? 0 : Math.random() * maxStart * 0.5;
      const playDur = Math.min(buf.duration - startOff, 2.0 + Math.random() * 2.2);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(targetVol, now + 0.07);
      g.gain.setValueAtTime(targetVol * 0.92, Math.max(now + 0.12, now + playDur - 0.45));
      g.gain.exponentialRampToValueAtTime(0.0005, now + playDur);

      src.connect(airLp);
      airLp.connect(g);
      this.routeToAcousticBus(g, 0.72, 0.58, pos, playDur + 0.35);
      this.trackAmbienceVoice(playDur + 0.1);
      src.start(now, startOff, playDur);
      return;
    }

    const shots = 2 + Math.floor(Math.random() * 4);
    const cadence = 0.095 + Math.random() * 0.04;
    for (let i = 0; i < shots; i++) {
      const t = now + i * cadence + Math.random() * 0.025;
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(620 + Math.random() * 480, t);
      bp.Q.setValueAtTime(1.1, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.028 + Math.random() * 0.022, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
      n.connect(bp);
      bp.connect(g);
      this.routeToAcousticBus(g, 0.72, 0.52, pos, (t - now) + 0.35);
      n.start(t, Math.random() * 0.6, 0.17);
    }
    this.trackAmbienceVoice(shots * cadence + 0.25);
  }

  /** Rapid staccato "pipocos" (3-6 irregular crack-pop shots) from real recordings in 8D. */
  private playDistantPipocoBurst(angleRad?: number): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    if (this.activeAmbienceVoices >= 8) return;
    const now = this.ctx.currentTime;
    const baseAng = angleRad ?? Math.random() * Math.PI * 2;
    const baseDist = 52 + Math.random() * 72;
    const count = 3 + Math.floor(Math.random() * 4);
    let offset = 0;

    for (let i = 0; i < count; i++) {
      const shotKey = this.pickRandomDecodedSlot(this.realShotKeys, this.lastRealShotKey);
      if (!shotKey || !this.samples[shotKey].buffer) continue;
      this.lastRealShotKey = shotKey;
      const buf = this.samples[shotKey].buffer!;

      const jitterAng = baseAng + (Math.random() - 0.5) * 0.18;
      const dist = Math.max(40, baseDist + (Math.random() - 0.5) * 14);
      const pos: AudioVec3 = {
        x: this.listenerPos.x + Math.cos(jitterAng) * dist,
        y: this.listenerPos.y + 1.0 + Math.random() * 2.2,
        z: this.listenerPos.z + Math.sin(jitterAng) * dist,
      };
      const t = now + offset;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.88 + Math.random() * 0.24;

      const airLp = this.ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const distNorm = Math.min(1, (dist - 40) / 90);
      airLp.frequency.setValueAtTime(2800 - distNorm * 1450 + Math.random() * 400, t);

      const g = this.ctx.createGain();
      const amp = (0.075 + Math.random() * 0.045) * (1.0 - distNorm * 0.35);
      const playDur = Math.min(buf.duration, 0.58);
      g.gain.setValueAtTime(amp, t);

      src.connect(airLp);
      airLp.connect(g);
      this.routeToAcousticBus(g, 0.78, 0.54, pos, offset + playDur + 0.28);
      src.start(t, 0, playDur);

      // Irregular human semi/burst spacing for authentic "pipoco" feel
      offset += 0.085 + Math.random() * 0.17;
    }
    this.trackAmbienceVoice(offset + 0.5);
  }

  /** Single isolated distant rifle shot ("1 tiro por vez") with occasional echoing follow-up shot. */
  private playDistantSingleRifleShot(angleRad?: number): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    if (this.activeAmbienceVoices >= 8) return;
    const shotKey = this.pickRandomDecodedSlot(this.realShotKeys, this.lastRealShotKey);
    if (!shotKey || !this.samples[shotKey].buffer) {
      this.playDistantPistolExchange(angleRad);
      return;
    }
    this.lastRealShotKey = shotKey;

    const now = this.ctx.currentTime;
    const ang = angleRad ?? Math.random() * Math.PI * 2;
    const dist = 48 + Math.random() * 90;
    const distNorm = Math.min(1, (dist - 48) / 90);
    const pos: AudioVec3 = {
      x: this.listenerPos.x + Math.cos(ang) * dist,
      y: this.listenerPos.y + 1.2 + Math.random() * 2.6,
      z: this.listenerPos.z + Math.sin(ang) * dist,
    };

    const buf = this.samples[shotKey].buffer!;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.84 + Math.random() * 0.22;

    const airLp = this.ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(3000 - distNorm * 1650 + Math.random() * 350, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime((0.095 + Math.random() * 0.045) * (1.0 - distNorm * 0.32), now);

    const playDur = Math.min(buf.duration, 0.72);
    src.connect(airLp);
    airLp.connect(g);
    this.routeToAcousticBus(g, 0.78, 0.62, pos, playDur + 0.35);
    this.trackAmbienceVoice(playDur + 0.2);
    src.start(now, 0, playDur);

    // 45% chance of a second slow, spaced shot (~0.55 - 1.25s later)
    if (Math.random() < 0.45 && this.activeAmbienceVoices < 7) {
      const followDelay = 0.55 + Math.random() * 0.7;
      const fKey = this.pickRandomDecodedSlot(this.realShotKeys, shotKey) ?? shotKey;
      const fBuf = this.samples[fKey].buffer;
      if (fBuf) {
        const fAng = ang + (Math.random() - 0.5) * 0.14;
        const fPos: AudioVec3 = {
          x: this.listenerPos.x + Math.cos(fAng) * dist,
          y: pos.y,
          z: this.listenerPos.z + Math.sin(fAng) * dist,
        };
        const t2 = now + followDelay;
        const s2 = this.ctx.createBufferSource();
        s2.buffer = fBuf;
        s2.playbackRate.value = 0.86 + Math.random() * 0.20;
        const lp2 = this.ctx.createBiquadFilter();
        lp2.type = 'lowpass';
        lp2.frequency.setValueAtTime(2800 - distNorm * 1550, t2);
        const g2 = this.ctx.createGain();
        g2.gain.setValueAtTime((0.08 + Math.random() * 0.04) * (1.0 - distNorm * 0.32), t2);
        s2.connect(lp2);
        lp2.connect(g2);
        this.routeToAcousticBus(g2, 0.76, 0.60, fPos, followDelay + Math.min(fBuf.duration, 0.7) + 0.35);
        this.trackAmbienceVoice(followDelay + 0.75);
        s2.start(t2, 0, Math.min(fBuf.duration, 0.7));
      }
    }
  }

  /** Distant pistol fire (1-4 quick crisp pops) using the mono glock recording filtered for distance in 8D. */
  private playDistantPistolExchange(angleRad?: number): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    if (this.activeAmbienceVoices >= 8) return;
    const glockSlot = this.samples.glock;
    if (!glockSlot.buffer) {
      this.decodeSampleIfReady('glock');
      return;
    }

    const now = this.ctx.currentTime;
    const baseAng = angleRad ?? Math.random() * Math.PI * 2;
    const dist = 42 + Math.random() * 68;
    const distNorm = Math.min(1, (dist - 42) / 68);
    const pos: AudioVec3 = {
      x: this.listenerPos.x + Math.cos(baseAng) * dist,
      y: this.listenerPos.y + 0.9 + Math.random() * 1.8,
      z: this.listenerPos.z + Math.sin(baseAng) * dist,
    };

    const shots = Math.random() < 0.32 ? 1 : 2 + Math.floor(Math.random() * 3);
    let offset = 0;
    for (let i = 0; i < shots; i++) {
      const t = now + offset;
      const src = this.ctx.createBufferSource();
      src.buffer = glockSlot.buffer;
      src.playbackRate.value = 0.92 + Math.random() * 0.16;

      const airLp = this.ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      airLp.frequency.setValueAtTime(2450 - distNorm * 1150 + Math.random() * 350, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime((0.088 + Math.random() * 0.042) * (1.0 - distNorm * 0.34), t);

      const playDur = Math.min(glockSlot.buffer.duration - glockSlot.trimStart, 0.55);
      src.connect(airLp);
      airLp.connect(g);
      this.routeToAcousticBus(g, 0.80, 0.50, pos, offset + playDur + 0.25);
      src.start(t, glockSlot.trimStart, playDur);

      offset += 0.14 + Math.random() * 0.22;
    }
    this.trackAmbienceVoice(offset + 0.45);
  }

  private playDistantRadioCrackle(): void {
    if (this.zombieAudioMode || !this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // Faint helmet/chest-rig radio static squelch (no voice words, authentic tactical ambience)
    const dur = 0.32 + Math.random() * 0.35;
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1750 + Math.random() * 550, now);
    bp.Q.setValueAtTime(2.6, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(0.018, now + 0.018);
    g.gain.setValueAtTime(0.014, now + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    n.connect(bp);
    bp.connect(g);
    this.routeIntimate(g);
    this.scheduleDisconnect(dur + 0.12, () => {
      try {
        n.disconnect();
        bp.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    });
    n.start(now, Math.random() * 0.6, dur + 0.04);

    // Quick squelch beep chirp
    const beep = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    beep.type = 'sine';
    beep.frequency.setValueAtTime(1880, now);
    bg.gain.setValueAtTime(0.0005, now);
    bg.gain.linearRampToValueAtTime(0.012, now + 0.006);
    bg.gain.exponentialRampToValueAtTime(0.0005, now + 0.048);
    beep.connect(bg);
    this.routeIntimate(bg);
    this.scheduleDisconnect(0.14, () => {
      try {
        beep.disconnect();
        bg.disconnect();
      } catch {
        // Ignore
      }
    });
    beep.start(now);
    beep.stop(now + 0.055);
  }

  private pickFootstepClip(isLeft: boolean): AudioBuffer | null {
    const count = this.footstepClips.length;
    if (count === 0) return null;
    if (count >= 2) {
      const stepPool = count >= 4 ? 2 : 1;
      if (isLeft) {
        const idx = this.footstepLeftCursor % count;
        this.footstepLeftCursor = (this.footstepLeftCursor + stepPool) % count;
        if (this.footstepLeftCursor % 2 === 1 && count % 2 === 0) {
          this.footstepLeftCursor = (this.footstepLeftCursor + 1) % count;
        }
        return this.footstepClips[idx];
      } else {
        const idx = this.footstepRightCursor % count;
        this.footstepRightCursor = (this.footstepRightCursor + stepPool) % count;
        if (this.footstepRightCursor % 2 === 0 && count % 2 === 0) {
          this.footstepRightCursor = (this.footstepRightCursor + 1) % count;
        }
        return this.footstepClips[idx];
      }
    }
    return this.footstepClips[0];
  }

  public playFootstep(
    intensity: number,
    isLeft: boolean,
    surface: FootstepSurface = 'mud',
    speedMs = 4.05
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.min(1.25, Math.max(0.18, intensity));
    const speedNorm = Math.max(0.35, Math.min(1.75, speedMs / 4.05));

    const clip = this.pickFootstepClip(isLeft);
    if (clip) {
      const src = this.ctx.createBufferSource();
      src.buffer = clip;
      // Sync step playback speed smoothly to walk/crouch/sprint velocity + subtle left/right foot variation
      const footPitchBias = isLeft ? 0.985 : 1.015;
      const rate = Math.max(
        0.84,
        Math.min(1.34, (0.86 + speedNorm * 0.16) * footPitchBias + (Math.random() - 0.5) * 0.04)
      );
      src.playbackRate.value = rate;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(
        surface === 'wood' ? 5600 + speedNorm * 2200 : 4800 + speedNorm * 2400,
        now
      );
      lp.Q.setValueAtTime(0.65, now);

      const gain = this.ctx.createGain();
      const targetVol = (0.28 + clamped * 0.24) * (surface === 'wood' ? 0.92 : 1.0);
      const maxDur = Math.min(clip.duration / rate, speedNorm > 1.25 ? 0.30 : 0.42);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(targetVol, now + 0.008);
      if (maxDur > 0.08) {
        gain.gain.setValueAtTime(targetVol, now + maxDur - 0.045);
        gain.gain.linearRampToValueAtTime(0.0005, now + maxDur);
      }

      src.connect(lp);
      lp.connect(gain);

      let outNode: AudioNode = gain;
      if (typeof this.ctx.createStereoPanner === 'function') {
        const pan = this.ctx.createStereoPanner();
        pan.pan.value = isLeft ? -0.16 : 0.16;
        gain.connect(pan);
        outNode = pan;
      }

      this.routeToAcousticBus(outNode, 0.94, surface === 'wood' ? 0.22 : 0.14);
      src.start(now, 0, maxDur + 0.01);

      if (surface === 'wood') {
        // Subtle hollow timber duckboard resonance underneath the real boot step
        const osc = this.ctx.createOscillator();
        const oscGain = this.ctx.createGain();
        osc.type = 'triangle';
        const baseFreq = isLeft ? 122 : 132;
        osc.frequency.setValueAtTime(baseFreq + Math.random() * 10, now);
        osc.frequency.exponentialRampToValueAtTime(52, now + 0.068);
        oscGain.gain.setValueAtTime(0.001, now);
        oscGain.gain.linearRampToValueAtTime(0.095 * clamped, now + 0.005);
        oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        osc.connect(oscGain);
        this.routeToAcousticBus(oscGain, 0.92, 0.22);
        osc.start(now);
        osc.stop(now + 0.082);
      }
      return;
    }

    if (surface === 'wood') {
      // Hollow wooden duckboard plank resonance + crisp boot tap (fallback before decode)
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = isLeft ? 124 : 134;
      osc.frequency.setValueAtTime(baseFreq + Math.random() * 12, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.075);

      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.18 * clamped, now + 0.006);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      osc.connect(oscGain);
      this.routeToAcousticBus(oscGain, 0.95, 0.22);
      osc.start(now);
      osc.stop(now + 0.09);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(720 + Math.random() * 110, now);
      filter.Q.setValueAtTime(1.45, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.095 * clamped, now + 0.007);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);

      noise.connect(filter);
      filter.connect(nGain);
      this.routeToAcousticBus(nGain, 0.92, 0.24);
      noise.start(now, Math.random() * 1.2, 0.07);
    } else {
      // Wet mud & soil grit boot impact (fallback before decode)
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
      this.routeToAcousticBus(oscGain, 0.95, 0.12);
      osc.start(now);
      osc.stop(now + 0.11);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((isLeft ? 880 : 1010) + Math.random() * 120, now);
      filter.Q.setValueAtTime(0.95, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.115 * clamped, now + 0.012);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.088);

      noise.connect(filter);
      filter.connect(nGain);
      this.routeToAcousticBus(nGain, 0.92, 0.16);
      noise.start(now, Math.random() * 1.4, 0.1);
    }
  }

  /**
   * 3D HRTF spatialized footstep for nearby & distant NPC soldiers.
   * Smoothly attenuates and muffles over distance (audible softly from afar up to 28m)
   * and through trench walls/bunkers, synchronized to each soldier's stride speed.
   */
  public playNpcFootstep(opts: NpcFootstepOptions): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const dist = Math.max(0, opts.distanceM);
    if (dist > 28 || this.activeNpcFootsteps >= 10) return;

    const now = this.ctx.currentTime;
    // Distance rolloff + smooth tail fade between 20m and 28m so distant steps whisper softly
    const rawAtten = 1.0 / (1.0 + Math.pow(dist / 3.4, 1.38));
    const edgeFade = dist <= 20 ? 1.0 : Math.max(0, 1.0 - (dist - 20) / 8.0);
    const tailSmooth = edgeFade * edgeFade * (3.0 - 2.0 * edgeFade);
    const crouchMul = opts.crouching ? 0.58 : 1.0;
    const speedNorm = Math.max(0.3, Math.min(1.65, opts.speedMs / 4.05));
    const speedMul = 0.62 + Math.min(0.60, speedNorm * 0.42);
    const occlGainMul = opts.occluded ? 0.46 : 1.0;
    const gainLevel = Math.min(0.44, 0.36 * rawAtten * tailSmooth * crouchMul * speedMul * occlGainMul);
    if (gainLevel < 0.0035) return;

    const clip = this.pickFootstepClip(opts.isLeft);
    // Air + terrain wall high-frequency absorption makes far steps sound warm & low ("baixinho de longe")
    const airCutoff = Math.max(720, 8800 * Math.exp(-dist * 0.115));
    const finalCutoff = Math.max(420, airCutoff * (opts.occluded ? 0.44 : 1.0));
    const drySend = Math.max(0.45, 0.94 - dist * 0.014) * (opts.occluded ? 0.72 : 1.0);
    const wetSend = Math.min(0.54, 0.15 + dist * 0.015 + (opts.occluded ? 0.12 : 0));

    if (clip) {
      this.activeNpcFootsteps += 1;
      const src = this.ctx.createBufferSource();
      src.buffer = clip;
      const footPitchBias = opts.isLeft ? 0.98 : 1.02;
      const rate = Math.max(
        0.82,
        Math.min(1.28, (0.85 + speedNorm * 0.17) * footPitchBias + (Math.random() - 0.5) * 0.05)
      );
      src.playbackRate.value = rate;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(finalCutoff, now);
      lp.Q.setValueAtTime(0.62, now);

      const gain = this.ctx.createGain();
      const maxDur = Math.min(clip.duration / rate, speedNorm > 1.15 ? 0.32 : 0.42);
      gain.gain.setValueAtTime(0.0006, now);
      gain.gain.linearRampToValueAtTime(gainLevel, now + 0.008);
      if (maxDur > 0.08) {
        gain.gain.setValueAtTime(gainLevel, now + maxDur - 0.045);
        gain.gain.linearRampToValueAtTime(0.0004, now + maxDur);
      }

      src.connect(lp);
      lp.connect(gain);
      this.routeToAcousticBus(gain, drySend, wetSend, opts.worldPos);

      src.onended = () => {
        this.activeNpcFootsteps = Math.max(0, this.activeNpcFootsteps - 1);
      };
      src.start(now, 0, maxDur + 0.01);

      if (opts.surface === 'wood' && dist < 14) {
        const osc = this.ctx.createOscillator();
        const oGain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime((opts.isLeft ? 120 : 130) + Math.random() * 10, now);
        osc.frequency.exponentialRampToValueAtTime(52, now + 0.065);
        oGain.gain.setValueAtTime(0.0005, now);
        oGain.gain.linearRampToValueAtTime(gainLevel * 0.32, now + 0.005);
        oGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.072);
        osc.connect(oGain);
        this.routeToAcousticBus(oGain, drySend, wetSend, opts.worldPos);
        osc.start(now);
        osc.stop(now + 0.08);
      }
      return;
    }

    // Procedural fallback if sample hasn't decoded yet
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(1800, finalCutoff), now);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0005, now);
    nGain.gain.linearRampToValueAtTime(gainLevel * 0.45, now + 0.01);
    nGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.085);
    noise.connect(lp);
    lp.connect(nGain);
    this.routeToAcousticBus(nGain, drySend, wetSend, opts.worldPos);
    noise.start(now, Math.random() * 1.4, 0.095);
  }

  public playBreath(heavy: boolean, exertion?: number, isInhale = false): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const level = Math.max(0.05, Math.min(1.0, exertion ?? (heavy ? 0.78 : 0.14)));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    // Primary airway / throat formant (chest-mic intimate, bypasses environmental reverb)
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
    this.routeIntimate(mainGain);

    noise.connect(mouthAir);
    mouthAir.connect(mouthGain);
    this.routeIntimate(mouthGain);

    noise.start(now, Math.random() * 1.6, dur + 0.04);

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
      this.routeIntimate(oGain);
      osc.start(now);
      osc.stop(now + dur * 0.9);
    }
  }

  public playLanding(impactSpeed: number, worldPos?: AudioVec3): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const isRemote = Boolean(worldPos && this.hasListenerPose);
    const dist = worldPos && this.hasListenerPose
      ? Math.hypot(worldPos.x - this.listenerPos.x, worldPos.y - this.listenerPos.y, worldPos.z - this.listenerPos.z)
      : 0;
    if (isRemote && dist > 26) return;
    const distAtten = isRemote ? 1.0 / (1.0 + dist * 0.14) : 1.0;
    const strength = Math.min(1.35, Math.max(0.25, impactSpeed / 8.5)) * distAtten;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(25, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24 * strength, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    this.routeToAcousticBus(gain, 0.94, 0.18, worldPos);
    osc.start(now);
    osc.stop(now + 0.18);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(280, 860 - dist * 22), now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.14 * strength, now + 0.014);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    noise.connect(filter);
    filter.connect(nGain);
    this.routeToAcousticBus(nGain, 0.92, 0.22, worldPos);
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
    gain.gain.linearRampToValueAtTime(0.055, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    noise.connect(filter);
    filter.connect(gain);
    this.routeIntimate(gain);
    noise.start(now, Math.random() * 0.6, 0.13);
  }

  public playProneToggle(goingProne: boolean): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;

    // Tactical rig cloth + mud/gear thud when dropping elbows & chest to the floor
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(goingProne ? 460 : 640, now);
    filter.frequency.exponentialRampToValueAtTime(goingProne ? 260 : 410, now + 0.22);
    filter.Q.setValueAtTime(1.15, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(goingProne ? 0.095 : 0.072, now + 0.03);
    nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
    noise.connect(filter);
    filter.connect(nGain);
    this.routeIntimate(nGain);
    noise.start(now, Math.random() * 0.8, 0.26);

    if (goingProne) {
      const thud = this.ctx.createOscillator();
      const tGain = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(78, now + 0.035);
      thud.frequency.exponentialRampToValueAtTime(28, now + 0.17);
      tGain.gain.setValueAtTime(0.001, now);
      tGain.gain.setValueAtTime(0.001, now + 0.035);
      tGain.gain.linearRampToValueAtTime(0.145, now + 0.055);
      tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);
      thud.connect(tGain);
      this.routeToAcousticBus(tGain, 0.94, 0.16);
      thud.start(now);
      thud.stop(now + 0.2);
    }
  }

  public playProneCrawl(
    intensity = 0.7,
    isLeft = true,
    surface: FootstepSurface = 'mud'
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.25, Math.min(1.1, intensity));

    // Forearm & knee drag across wet mud or wooden duckboard
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    const baseHz = surface === 'wood' ? (isLeft ? 540 : 610) : (isLeft ? 430 : 490);
    bp.frequency.setValueAtTime(baseHz + Math.random() * 55, now);
    bp.frequency.exponentialRampToValueAtTime(baseHz * 0.68, now + 0.19);
    bp.Q.setValueAtTime(surface === 'wood' ? 1.35 : 0.95, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0008, now);
    nGain.gain.linearRampToValueAtTime(0.072 * clamped, now + 0.025);
    nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

    noise.connect(bp);
    bp.connect(nGain);
    this.routeToAcousticBus(nGain, 0.92, 0.14);
    noise.start(now, Math.random() * 1.1, 0.23);

    // Subtle elbow / plate-carrier thump
    const thump = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    thump.type = surface === 'wood' ? 'triangle' : 'sine';
    thump.frequency.setValueAtTime(surface === 'wood' ? (isLeft ? 102 : 112) : (isLeft ? 64 : 70), now);
    thump.frequency.exponentialRampToValueAtTime(28, now + 0.085);
    oGain.gain.setValueAtTime(0.0008, now);
    oGain.gain.linearRampToValueAtTime((surface === 'wood' ? 0.075 : 0.088) * clamped, now + 0.012);
    oGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);
    thump.connect(oGain);
    this.routeToAcousticBus(oGain, 0.94, 0.12);
    thump.start(now);
    thump.stop(now + 0.1);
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
    gain.gain.linearRampToValueAtTime(0.15, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    noise.connect(filter);
    filter.connect(gain);
    this.routeToAcousticBus(gain, 0.92, 0.24);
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

    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

    osc.connect(gain);
    this.routeToAcousticBus(gain, 0.95, 0.10);
    osc.start(now);
    osc.stop(now + 0.025);
  }

  public playTabletTap(isAction = false): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;

    // Subtle capacitive glass tap + damped chassis thud
    const glassOsc = this.ctx.createOscillator();
    const glassGain = this.ctx.createGain();
    glassOsc.type = 'triangle';
    const startHz = isAction ? 1480 + Math.random() * 140 : 1180 + Math.random() * 120;
    glassOsc.frequency.setValueAtTime(startHz, now);
    glassOsc.frequency.exponentialRampToValueAtTime(340, now + 0.016);

    glassGain.gain.setValueAtTime(0.001, now);
    glassGain.gain.linearRampToValueAtTime(isAction ? 0.048 : 0.032, now + 0.002);
    glassGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.022);
    glassOsc.connect(glassGain);
    this.routeIntimate(glassGain);
    glassOsc.start(now);
    glassOsc.stop(now + 0.025);

    const chassisOsc = this.ctx.createOscillator();
    const chassisGain = this.ctx.createGain();
    chassisOsc.type = 'sine';
    chassisOsc.frequency.setValueAtTime(isAction ? 210 : 175, now);
    chassisOsc.frequency.exponentialRampToValueAtTime(72, now + 0.026);
    chassisGain.gain.setValueAtTime(0.001, now);
    chassisGain.gain.linearRampToValueAtTime(isAction ? 0.052 : 0.034, now + 0.003);
    chassisGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.03);
    chassisOsc.connect(chassisGain);
    this.routeIntimate(chassisGain);
    chassisOsc.start(now);
    chassisOsc.stop(now + 0.034);
  }

  public playTabletRaise(raising: boolean): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(raising ? 480 : 620, now);
    bp.frequency.exponentialRampToValueAtTime(raising ? 820 : 380, now + 0.14);
    bp.Q.setValueAtTime(1.4, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.028);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    noise.connect(bp);
    bp.connect(gain);
    this.routeIntimate(gain);
    noise.start(now, Math.random() * 0.6, 0.18);
  }

  public stopAkReload(): void {
    const src = this.akReloadSource;
    const gain = this.akReloadGain;
    this.akReloadSource = null;
    this.akReloadGain = null;
    this.akReloadStartedAt = -1;
    if (gain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.025);
      } catch {
        // Ignore gain scheduling errors
      }
    }
    if (src) {
      try {
        src.stop(this.ctx ? this.ctx.currentTime + 0.03 : 0);
      } catch {
        // Ignore already stopped
      }
    }
  }

  public playAkBoltPull(
    volume = 0.78,
    worldPos?: AudioVec3,
    part: 'full' | 'pull' | 'release' = 'full'
  ): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const slot = this.samples.akBolt;
    if (!slot.buffer) {
      this.decodeSampleIfReady('akBolt');
      this.playReloadStage(part === 'release' ? 'boltRack' : 'boltPull');
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 0.98 + Math.random() * 0.04;

    const total = Math.max(0.05, slot.buffer.duration);
    const half = total * 0.5;
    const startOff = part === 'release' ? half : 0;
    const dur = part === 'full' ? total : Math.max(0.04, half);

    const gain = this.ctx.createGain();
    const fadeIn = Math.min(0.005, dur * 0.16);
    const fadeOut = Math.min(0.025, dur * 0.22);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + fadeIn);
    gain.gain.setValueAtTime(volume * 0.92, Math.max(now + fadeIn, now + dur - fadeOut));
    gain.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.98, 0.20, worldPos, dur + 0.25);
    src.start(now, startOff, dur);
  }

  public getAkReloadElapsedSec(): number | null {
    if (!this.ctx || !this.akReloadSource || this.akReloadStartedAt < 0) return null;
    const elapsed = this.ctx.currentTime - this.akReloadStartedAt;
    return elapsed >= 0 ? elapsed : null;
  }

  public playAkReload(): { played: boolean; durationSec: number } {
    const AK_RELOAD_ACTIVE_SEC = 3.92;
    this.stopAkReload();
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return { played: false, durationSec: AK_RELOAD_ACTIVE_SEC };
    }
    const slot = this.samples.akReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('akReload');
      return { played: false, durationSec: AK_RELOAD_ACTIVE_SEC };
    }
    const now = this.ctx.currentTime;
    const startOffset = Math.max(0, Math.min(slot.trimStart, slot.buffer.duration - 0.5));
    const availableDur = Math.max(0.2, slot.buffer.duration - startOffset);
    const playDur = Math.min(availableDur, AK_RELOAD_ACTIVE_SEC + 0.14);

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.58, now + 0.008);
    if (playDur > 0.25) {
      gain.gain.setValueAtTime(0.58, now + playDur - 0.16);
      gain.gain.linearRampToValueAtTime(0.0005, now + playDur);
    }

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.16);

    src.onended = () => {
      if (this.akReloadSource === src) {
        this.akReloadSource = null;
        this.akReloadGain = null;
        this.akReloadStartedAt = -1;
      }
    };

    this.akReloadSource = src;
    this.akReloadGain = gain;
    this.akReloadStartedAt = now;
    src.start(now, startOffset, playDur);
    return { played: true, durationSec: AK_RELOAD_ACTIVE_SEC };
  }

  public stopSniperReload(): void {
    const src = this.sniperReloadSource;
    const gain = this.sniperReloadGain;
    this.sniperReloadSource = null;
    this.sniperReloadGain = null;
    this.sniperReloadStartedAt = -1;
    if (gain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.025);
      } catch {
        // Ignore gain scheduling errors
      }
    }
    if (src) {
      try {
        src.stop(this.ctx ? this.ctx.currentTime + 0.03 : 0);
      } catch {
        // Ignore already stopped
      }
    }
  }

  public getSniperReloadElapsedSec(): number | null {
    if (!this.ctx || !this.sniperReloadSource || this.sniperReloadStartedAt < 0) return null;
    const elapsed = this.ctx.currentTime - this.sniperReloadStartedAt;
    return elapsed >= 0 ? elapsed : null;
  }

  public stopSniperBoltSlice(): void {
    const src = this.sniperBoltSource;
    const gain = this.sniperBoltGain;
    this.sniperBoltSource = null;
    this.sniperBoltGain = null;
    this.sniperBoltStartedAt = -1;
    if (gain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.02);
      } catch {
        // Ignore gain scheduling errors
      }
    }
    if (src) {
      try {
        src.stop(this.ctx ? this.ctx.currentTime + 0.025 : 0);
      } catch {
        // Ignore already stopped
      }
    }
  }

  public getSniperBoltSliceElapsedSec(): number | null {
    if (!this.ctx || !this.sniperBoltSource || this.sniperBoltStartedAt < 0) return null;
    const elapsed = this.ctx.currentTime - this.sniperBoltStartedAt;
    return elapsed >= 0 ? elapsed : null;
  }

  public playSniperBoltSlice(): { played: boolean; durationSec: number } {
    const SNIPER_BOLT_SLICE_SEC = 0.85;
    this.stopSniperBoltSlice();
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return { played: false, durationSec: SNIPER_BOLT_SLICE_SEC };
    }
    const slot = this.samples.sniperReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('sniperReload');
      return { played: false, durationSec: SNIPER_BOLT_SLICE_SEC };
    }
    const now = this.ctx.currentTime;
    // Exact mechanical bolt-action cycle inside the sniper reload MP3 (3.260s..4.110s -> lift, pull, push, lock)
    const startOffset = Math.max(0, Math.min(slot.buffer.duration - 0.15, slot.trimStart + 3.24));
    const availableDur = Math.max(0.12, slot.buffer.duration - startOffset);
    const playDur = Math.min(availableDur, SNIPER_BOLT_SLICE_SEC + 0.04);

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.62, now + 0.008);
    if (playDur > 0.14) {
      gain.gain.setValueAtTime(0.62, now + playDur - 0.08);
      gain.gain.linearRampToValueAtTime(0.0005, now + playDur);
    }

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.18);

    src.onended = () => {
      if (this.sniperBoltSource === src) {
        this.sniperBoltSource = null;
        this.sniperBoltGain = null;
        this.sniperBoltStartedAt = -1;
      }
    };

    this.sniperBoltSource = src;
    this.sniperBoltGain = gain;
    this.sniperBoltStartedAt = now;
    src.start(now, startOffset, playDur);
    return { played: true, durationSec: SNIPER_BOLT_SLICE_SEC };
  }

  public playSniperReload(): { played: boolean; durationSec: number } {
    const SNIPER_RELOAD_ACTIVE_SEC = 4.46;
    this.stopSniperReload();
    this.stopSniperBoltSlice();
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return { played: false, durationSec: SNIPER_RELOAD_ACTIVE_SEC };
    }
    const slot = this.samples.sniperReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('sniperReload');
      return { played: false, durationSec: SNIPER_RELOAD_ACTIVE_SEC };
    }
    const now = this.ctx.currentTime;
    const startOffset = Math.max(0, Math.min(slot.trimStart, slot.buffer.duration - 0.5));
    const availableDur = Math.max(0.2, slot.buffer.duration - startOffset);
    const playDur = Math.min(availableDur, SNIPER_RELOAD_ACTIVE_SEC + 0.18);

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.62, now + 0.008);
    if (playDur > 0.25) {
      gain.gain.setValueAtTime(0.62, now + playDur - 0.18);
      gain.gain.linearRampToValueAtTime(0.0005, now + playDur);
    }

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.16);

    src.onended = () => {
      if (this.sniperReloadSource === src) {
        this.sniperReloadSource = null;
        this.sniperReloadGain = null;
        this.sniperReloadStartedAt = -1;
      }
    };

    this.sniperReloadSource = src;
    this.sniperReloadGain = gain;
    this.sniperReloadStartedAt = now;
    src.start(now, startOffset, playDur);
    return { played: true, durationSec: SNIPER_RELOAD_ACTIVE_SEC };
  }

  public stopGlockReload(): void {
    this.glockStageSources.forEach((src) => {
      try {
        src.stop(this.ctx ? this.ctx.currentTime + 0.015 : 0);
      } catch {
        // Ignore already stopped
      }
    });
    this.glockStageSources.clear();
  }

  public playGlockReloadStage(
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
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (stage === 'magDrop' || stage === 'magFumble') {
      this.playReloadStage(stage);
      return;
    }
    const slot = this.samples.glockReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('glockReload');
      this.playReloadStage(stage);
      return;
    }

    // Exact cut slices anchored to firstClickSec (~0.467s in AudioTranscriberAI_Csgo_Glock_Reload_sound_effect_3b3a9a35.mp3):
    // - magCatch: 0.459s..0.491s (thumb hits mag release)
    // - magOut:   0.499s..0.629s (empty mag slides down out of grip)
    // - magIn:    0.917s..0.961s (fresh mag slides up into magwell)
    // - magTap:   0.965s..1.017s (palm tap & magazine lock click)
    // - boltPull: 1.580s..1.695s (left hand grips & pulls slide back cleanly)
    // - boltRack: 1.765s..1.860s (slide slams forward into battery)
    const sliceMap: Record<
      'magCatch' | 'magOut' | 'magIn' | 'magTap' | 'boltPull' | 'boltRack',
      { offset: number; dur: number; gain: number }
    > = {
      magCatch: { offset: -0.008, dur: 0.032, gain: 1.45 },
      magOut: { offset: 0.032, dur: 0.130, gain: 1.55 },
      magIn: { offset: 0.450, dur: 0.044, gain: 1.65 },
      magTap: { offset: 0.498, dur: 0.052, gain: 1.75 },
      boltPull: { offset: 1.113, dur: 0.115, gain: 2.65 },
      boltRack: { offset: 1.298, dur: 0.095, gain: 2.85 },
    };

    const slice = sliceMap[stage];
    const startOffset = Math.max(0, Math.min(slot.buffer.duration - 0.04, slot.trimStart + slice.offset));
    const playDur = Math.max(0.015, Math.min(slice.dur, slot.buffer.duration - startOffset));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    const fadeIn = Math.min(0.004, playDur * 0.2);
    const fadeOut = Math.min(0.010, playDur * 0.25);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(slice.gain, now + fadeIn);
    gain.gain.setValueAtTime(slice.gain, now + Math.max(fadeIn, playDur - fadeOut));
    gain.gain.linearRampToValueAtTime(0.0005, now + playDur);

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.16);

    this.glockStageSources.add(src);
    src.onended = () => {
      this.glockStageSources.delete(src);
    };
    src.start(now, startOffset, playDur);
  }

  public playAkReloadStage(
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
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (stage === 'magDrop' || stage === 'magFumble') {
      this.playReloadStage(stage);
      return;
    }
    if (stage === 'boltPull' || stage === 'boltRack') {
      this.playReloadStage(stage);
      return;
    }
    const slot = this.samples.akReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('akReload');
      this.playReloadStage(stage);
      return;
    }

    // Verified cut slices anchored to trimStart (firstClickSec - 0.265s in AK-47 reload MP3):
    // - magCatch: 1.495s..1.585s (mag release click)
    // - magOut:   1.630s..1.855s (rock mag forward & pull clear)
    // - magIn:    3.090s..3.270s (seat mag back into receiver)
    // - magTap:   3.435s..3.540s (lock mag catch)
    // - boltPull: 4.505s..4.685s (pull charging handle fully rearward)
    // - boltRack: 4.685s..4.865s (release bolt carrier slam forward)
    const sliceMap: Record<
      'magCatch' | 'magOut' | 'magIn' | 'magTap' | 'boltPull' | 'boltRack',
      { offset: number; dur: number; gain: number }
    > = {
      magCatch: { offset: 0.252, dur: 0.090, gain: 0.78 },
      magOut: { offset: 0.387, dur: 0.225, gain: 0.68 },
      magIn: { offset: 1.847, dur: 0.180, gain: 0.62 },
      magTap: { offset: 2.192, dur: 0.105, gain: 0.62 },
      boltPull: { offset: 3.262, dur: 0.180, gain: 0.72 },
      boltRack: { offset: 3.442, dur: 0.180, gain: 0.78 },
    };

    const slice = sliceMap[stage];
    const startOffset = Math.max(0, Math.min(slot.buffer.duration - 0.05, slot.trimStart + slice.offset));
    const playDur = Math.max(0.02, Math.min(slice.dur, slot.buffer.duration - startOffset));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    const fadeIn = Math.min(0.005, playDur * 0.18);
    const fadeOut = Math.min(0.014, playDur * 0.24);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(slice.gain, now + fadeIn);
    gain.gain.setValueAtTime(slice.gain, now + Math.max(fadeIn, playDur - fadeOut));
    gain.gain.linearRampToValueAtTime(0.0005, now + playDur);

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.18);

    this.glockStageSources.add(src);
    src.onended = () => {
      this.glockStageSources.delete(src);
    };
    src.start(now, startOffset, playDur);
  }

  public playSniperReloadStage(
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
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (stage === 'magDrop' || stage === 'magFumble') {
      this.playReloadStage(stage);
      return;
    }
    const slot = this.samples.sniperReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady('sniperReload');
      this.playReloadStage(stage);
      return;
    }

    // Verified cut slices anchored to trimStart (firstClickSec - 0.058s in M24 sniper reload MP3):
    // - magCatch: 0.068s..0.180s (detent click)
    // - magOut:   0.235s..0.360s (.308 box mag slides out)
    // - magIn:    1.990s..2.175s (.308 mag seats into chassis)
    // - magTap:   2.645s..2.890s (firm palm slap to lock)
    // - boltPull: 3.310s..3.760s (bolt handle lift + sharp rearward bolt drag)
    // - boltRack: 3.760s..4.080s (bolt push forward & lock closed)
    const sliceMap: Record<
      'magCatch' | 'magOut' | 'magIn' | 'magTap' | 'boltPull' | 'boltRack',
      { offset: number; dur: number; gain: number }
    > = {
      magCatch: { offset: 0.046, dur: 0.112, gain: 0.76 },
      magOut: { offset: 0.213, dur: 0.125, gain: 0.72 },
      magIn: { offset: 1.968, dur: 0.185, gain: 0.70 },
      magTap: { offset: 2.623, dur: 0.245, gain: 0.68 },
      boltPull: { offset: 3.288, dur: 0.450, gain: 0.78 },
      boltRack: { offset: 3.738, dur: 0.320, gain: 0.82 },
    };

    const slice = sliceMap[stage];
    const startOffset = Math.max(0, Math.min(slot.buffer.duration - 0.05, slot.trimStart + slice.offset));
    const playDur = Math.max(0.02, Math.min(slice.dur, slot.buffer.duration - startOffset));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 1.0;

    const gain = this.ctx.createGain();
    const fadeIn = Math.min(0.005, playDur * 0.15);
    const fadeOut = Math.min(0.016, playDur * 0.22);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(slice.gain, now + fadeIn);
    gain.gain.setValueAtTime(slice.gain, now + Math.max(fadeIn, playDur - fadeOut));
    gain.gain.linearRampToValueAtTime(0.0005, now + playDur);

    src.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.18);

    this.glockStageSources.add(src);
    src.onended = () => {
      this.glockStageSources.delete(src);
    };
    src.start(now, startOffset, playDur);
  }

  public playShotgunPumpStage(
    stage: 'shellIn' | 'pumpBack' | 'pumpForward' | 'shellFumble' | 'shellPick'
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;

    const slotMap: Record<
      'shellIn' | 'pumpBack' | 'pumpForward' | 'shellFumble' | 'shellPick',
      { key: SampleSlotKey; gain: number; jitter: number; wet: number }
    > = {
      shellPick: { key: 'shotgunShellPick', gain: 0.72, jitter: 0.05, wet: 0.10 },
      shellFumble: { key: 'shotgunShellFumble', gain: 1.15, jitter: 0.04, wet: 0.14 },
      shellIn: { key: 'shotgunShellIn', gain: 1.45, jitter: 0.035, wet: 0.16 },
      pumpBack: { key: 'shotgunPumpBack', gain: 1.18, jitter: 0.025, wet: 0.18 },
      pumpForward: { key: 'shotgunPumpFwd', gain: 1.24, jitter: 0.025, wet: 0.18 },
    };
    const cfg = slotMap[stage];
    const slot = this.samples[cfg.key];
    if (!slot.buffer) {
      this.decodeSampleIfReady(cfg.key);
    } else {
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.playbackRate.value = 1.0 + (Math.random() - 0.5) * cfg.jitter * 2;
      const g = this.ctx.createGain();
      const dur = slot.buffer.duration;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(cfg.gain, now + 0.004);
      if (dur > 0.025) {
        g.gain.setValueAtTime(cfg.gain, now + dur - 0.014);
        g.gain.linearRampToValueAtTime(0.0005, now + dur);
      }
      src.connect(g);
      this.routeToAcousticBus(g, 0.96, cfg.wet);
      this.glockStageSources.add(src);
      src.onended = () => {
        this.glockStageSources.delete(src);
      };
      src.start(now, 0, dur);
      return;
    }

    if (stage === 'shellPick') {
      const pick = this.ctx.createBufferSource();
      pick.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200 + Math.random() * 260, now);
      bp.Q.setValueAtTime(1.8, now);
      const pGain = this.ctx.createGain();
      pGain.gain.setValueAtTime(0.001, now);
      pGain.gain.linearRampToValueAtTime(0.08, now + 0.005);
      pGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.042);
      pick.connect(bp);
      bp.connect(pGain);
      this.routeToAcousticBus(pGain, 0.95, 0.10);
      pick.start(now, Math.random() * 0.4, 0.05);
      return;
    }

    if (stage === 'shellFumble') {
      // Brass shell rim clacking against receiver loading-port edge + frantic glove-on-hull spin
      const jitter = 0.90 + Math.random() * 0.22;
      const tapOsc = this.ctx.createOscillator();
      const tapGain = this.ctx.createGain();
      tapOsc.type = 'triangle';
      tapOsc.frequency.setValueAtTime(1640 * jitter, now);
      tapOsc.frequency.exponentialRampToValueAtTime(520 * jitter, now + 0.032);
      tapGain.gain.setValueAtTime(0.001, now);
      tapGain.gain.linearRampToValueAtTime(0.16, now + 0.003);
      tapGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.038);
      tapOsc.connect(tapGain);
      this.routeToAcousticBus(tapGain, 0.96, 0.14);
      tapOsc.start(now);
      tapOsc.stop(now + 0.044);

      const spinNoise = this.ctx.createBufferSource();
      spinNoise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600 * jitter, now + 0.045);
      bp.Q.setValueAtTime(2.3, now + 0.045);
      const sGain = this.ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now + 0.042);
      sGain.gain.linearRampToValueAtTime(0.11, now + 0.056);
      sGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.125);
      spinNoise.connect(bp);
      bp.connect(sGain);
      this.routeToAcousticBus(sGain, 0.95, 0.14);
      spinNoise.start(now + 0.042, Math.random() * 0.4, 0.09);
      return;
    }

    if (stage === 'shellIn') {
      // Brass & polymer 12ga hull sliding past tube shell-stop detent
      const detentOsc = this.ctx.createOscillator();
      const detentGain = this.ctx.createGain();
      detentOsc.type = 'triangle';
      detentOsc.frequency.setValueAtTime(1080 + Math.random() * 110, now + 0.025);
      detentOsc.frequency.exponentialRampToValueAtTime(420, now + 0.068);
      detentGain.gain.setValueAtTime(0.001, now + 0.024);
      detentGain.gain.linearRampToValueAtTime(0.24, now + 0.029);
      detentGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);
      detentOsc.connect(detentGain);
      this.routeToAcousticBus(detentGain, 0.96, 0.14);
      detentOsc.start(now + 0.024);
      detentOsc.stop(now + 0.08);

      const brushNoise = this.ctx.createBufferSource();
      brushNoise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.setValueAtTime(2.0, now);
      const bGain = this.ctx.createGain();
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.16, now + 0.01);
      bGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);
      brushNoise.connect(bp);
      bp.connect(bGain);
      this.routeToAcousticBus(bGain, 0.95, 0.12);
      brushNoise.start(now, Math.random() * 0.4, 0.085);
      return;
    }

    const isBack = stage === 'pumpBack';
    // Dual steel action-bar rack + receiver bolt clack (Remington 870 pump stroke)
    const slideNoise = this.ctx.createBufferSource();
    slideNoise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isBack ? 1580 : 1860, now);
    bp.frequency.exponentialRampToValueAtTime(isBack ? 1080 : 1320, now + 0.105);
    bp.Q.setValueAtTime(2.4, now);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(isBack ? 0.30 : 0.34, now + 0.012);
    sGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
    slideNoise.connect(bp);
    bp.connect(sGain);
    this.routeToAcousticBus(sGain, 0.96, 0.18);
    slideNoise.start(now, Math.random() * 0.4, 0.13);

    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'triangle';
    const clackT = now + (isBack ? 0.068 : 0.056);
    clack.frequency.setValueAtTime(isBack ? 1340 : 1120, clackT);
    clack.frequency.exponentialRampToValueAtTime(isBack ? 310 : 250, clackT + 0.052);
    clackGain.gain.setValueAtTime(0.001, clackT);
    clackGain.gain.linearRampToValueAtTime(isBack ? 0.28 : 0.33, clackT + 0.004);
    clackGain.gain.exponentialRampToValueAtTime(0.0005, clackT + 0.062);
    clack.connect(clackGain);
    this.routeToAcousticBus(clackGain, 0.96, 0.18);
    clack.start(clackT);
    clack.stop(clackT + 0.07);
  }

  public playNpcReload(
    weapon: 'ak' | 'glock',
    worldPos: AudioVec3,
    distanceM: number,
    occluded: boolean
  ): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    const dist = Math.max(0, distanceM);
    if (dist > 22) return;

    const now = this.ctx.currentTime;
    const rawAtten = 1.0 / (1.0 + Math.pow(dist / 3.8, 1.42));
    const edgeFade = dist <= 15 ? 1.0 : Math.max(0, 1.0 - (dist - 15) / 7.0);
    const tailSmooth = edgeFade * edgeFade * (3.0 - 2.0 * edgeFade);
    const occlMul = occluded ? 0.45 : 1.0;
    const gainLevel = Math.min(0.46, 0.42 * rawAtten * tailSmooth * occlMul);
    if (gainLevel < 0.005) return;

    const airCutoff = Math.max(850, 7600 * Math.exp(-dist * 0.11));
    const finalCutoff = Math.max(480, airCutoff * (occluded ? 0.44 : 1.0));
    const drySend = Math.max(0.42, 0.92 - dist * 0.018) * (occluded ? 0.72 : 1.0);
    const wetSend = Math.min(0.56, 0.18 + dist * 0.016 + (occluded ? 0.12 : 0));

    const slot = weapon === 'ak' ? this.samples.akReload : this.samples.glockReload;
    if (!slot.buffer) {
      this.decodeSampleIfReady(weapon === 'ak' ? 'akReload' : 'glockReload');
      // Subtle procedural metallic mag-out + rack clicks at reload start & finish
      if (this.noiseBuffer) {
        [0.25, weapon === 'ak' ? 1.45 : 1.0, weapon === 'ak' ? 2.35 : 1.65].forEach((offsetSec, idx) => {
          if (!this.ctx || !this.noiseBuffer) return;
          const t = now + offsetSec;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(idx === 2 ? 1280 : 620, t);
          osc.frequency.exponentialRampToValueAtTime(240, t + 0.045);
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(gainLevel * 0.48, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);
          osc.connect(g);
          this.routeToAcousticBus(g, drySend, wetSend, worldPos);
          osc.start(t);
          osc.stop(t + 0.06);
        });
      }
      return;
    }

    const startOffset = Math.max(0, Math.min(slot.trimStart, slot.buffer.duration - 0.5));
    const availableDur = Math.max(0.25, slot.buffer.duration - startOffset);
    const rate = weapon === 'ak' ? 1.28 : 1.02;
    const targetPlaySec = weapon === 'ak' ? 2.85 : 2.05;
    const bufferSliceSec = Math.min(availableDur, targetPlaySec * rate);

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = rate;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(finalCutoff, now);
    lp.Q.setValueAtTime(0.65, now);

    const gain = this.ctx.createGain();
    const outDur = bufferSliceSec / rate;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + 0.015);
    if (outDur > 0.25) {
      gain.gain.setValueAtTime(gainLevel, now + outDur - 0.14);
      gain.gain.linearRampToValueAtTime(0.0005, now + outDur);
    }

    src.connect(lp);
    lp.connect(gain);
    this.routeToAcousticBus(gain, drySend, wetSend, worldPos);
    src.start(now, startOffset, bufferSliceSec);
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
        this.routeToAcousticBus(bodyGain, 0.94, 0.28);
        bodyOsc.start(bt);
        bodyOsc.stop(bt + 0.065);

        const ringOsc = this.ctx.createOscillator();
        const ringGain = this.ctx.createGain();
        ringOsc.type = 'sine';
        ringOsc.frequency.setValueAtTime((1240 + Math.random() * 240) * b.pitch, bt);
        ringOsc.frequency.exponentialRampToValueAtTime(680 * b.pitch, bt + 0.045);
        ringGain.gain.setValueAtTime(0.001, bt);
        ringGain.gain.linearRampToValueAtTime(0.05 * b.amp, bt + 0.002);
        ringGain.gain.exponentialRampToValueAtTime(0.0008, bt + 0.05);
        ringOsc.connect(ringGain);
        this.routeToAcousticBus(ringGain, 0.94, 0.30);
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
        ng.gain.linearRampToValueAtTime(0.08 * b.amp, bt + 0.003);
        ng.gain.exponentialRampToValueAtTime(0.0008, bt + 0.048);
        n.connect(bp);
        bp.connect(ng);
        this.routeToAcousticBus(ng, 0.94, 0.26);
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
      gain.gain.linearRampToValueAtTime(0.092, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      osc.connect(gain);
      this.routeToAcousticBus(gain, 0.96, 0.14);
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
      ng.gain.linearRampToValueAtTime(0.078, now + 0.004);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      scrape.connect(bp);
      bp.connect(ng);
      this.routeToAcousticBus(ng, 0.96, 0.14);
      scrape.start(now, Math.random() * 0.4, 0.065);
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = stage === 'boltRack' || stage === 'boltPull' ? 'sawtooth' : 'triangle';

    let noiseFreq = 1550;
    let noisePeak = 0.09;
    let noiseDur = 0.075;
    let reverbSend = 0.15;

    if (stage === 'magCatch') {
      osc.frequency.setValueAtTime(1650, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.024);
      gain.gain.setValueAtTime(0.082, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      noiseFreq = 2600;
      noisePeak = 0.062;
      noiseDur = 0.032;
      reverbSend = 0.12;
    } else if (stage === 'magOut') {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(155, now + 0.065);
      gain.gain.setValueAtTime(0.105, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
      noiseFreq = 1480;
      noisePeak = 0.095;
      noiseDur = 0.085;
      reverbSend = 0.14;
    } else if (stage === 'magIn') {
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(560, now + 0.044);
      gain.gain.setValueAtTime(0.145, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
      noiseFreq = 1750;
      noisePeak = 0.115;
      noiseDur = 0.075;
      reverbSend = 0.18;
    } else if (stage === 'magTap') {
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.045);
      gain.gain.setValueAtTime(0.095, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      noiseFreq = 1280;
      noisePeak = 0.072;
      noiseDur = 0.055;
      reverbSend = 0.15;
    } else if (stage === 'boltPull') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.12);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      noiseFreq = 2350;
      noisePeak = 0.20;
      noiseDur = 0.13;
      reverbSend = 0.18;
    } else {
      osc.frequency.setValueAtTime(840, now);
      osc.frequency.exponentialRampToValueAtTime(260, now + 0.095);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      noiseFreq = 2600;
      noisePeak = 0.24;
      noiseDur = 0.105;
      reverbSend = 0.22;
    }

    osc.connect(gain);
    this.routeToAcousticBus(gain, 0.95, reverbSend);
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
    this.routeToAcousticBus(nGain, 0.95, reverbSend);
    noise.start(now, Math.random() * 0.4, noiseDur + 0.015);
  }

  /**
   * Fires a lightweight location-specific reflection/echo tail for every gunshot:
   * - Open field: smooth distant valley echo rolling across the horizon
   * - Trench / walled alley: punchy left/right wall slapback + louder open-sky roll
   * - Semi-covered overhang/bay: crisp overhead roof slap + escaping downrange echo
   * - Enclosed room / tunnel: NO long outdoor echo — loud tight boxy chamber slap & boom
   */
  private playGunshotLocationEcho(
    weapon: 'ak' | 'glock' | 'sniper' | 'shotgun',
    startTime: number,
    atten: number,
    isPlayerShot: boolean,
    worldPos: AudioVec3 | undefined,
    occluded: boolean,
    profile: AcousticProfile
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    if (!isPlayerShot && this.activeEchoLayers >= 12) return;
    if (isPlayerShot && this.activeEchoLayers >= 18) return;

    const ctx = this.ctx;
    const isSniper = weapon === 'sniper';
    const isShotgun = weapon === 'shotgun';
    const isAk = weapon === 'ak';
    const calPower = isSniper ? 1.28 : isShotgun ? 1.22 : isAk ? 1.0 : 0.72;
    const occlMul = occluded ? 0.68 : 1.0;

    const enclosed = profile.enclosedness;
    const trench = profile.trenchEcho;
    const overhang = profile.overhang;
    const openness = profile.openness;
    const nearWall = Math.max(0.5, Math.min(11.5, profile.nearestWallDist));

    const spawnBurst = (
      delaySec: number,
      durSec: number,
      filterType: BiquadFilterType,
      freqStart: number,
      freqEnd: number,
      q: number,
      peakGain: number,
      reverbSend: number
    ) => {
      if (peakGain < 0.008 || !this.noiseBuffer) return;
      this.activeEchoLayers++;
      const t0 = startTime + delaySec;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(Math.max(110, freqStart), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(85, freqEnd), t0 + durSec);
      filter.Q.setValueAtTime(q, t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0005, t0);
      g.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.022, durSec * 0.14));
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + durSec);

      src.connect(filter);
      filter.connect(g);
      this.routeToAcousticBus(
        g,
        isPlayerShot ? 0.76 : 0.66,
        reverbSend,
        worldPos,
        delaySec + durSec + 0.35
      );
      src.start(t0, Math.random() * 0.6, durSec + 0.04);

      const releaseMs = Math.ceil((delaySec + durSec + 0.08) * 1000);
      window.setTimeout(() => {
        this.activeEchoLayers = Math.max(0, this.activeEchoLayers - 1);
      }, releaseMs);
    };

    if (enclosed > 0.58) {
      // Enclosed bunker/tunnel/room: loud trapped wall/ceiling slap + tight heavy chamber boom (NO outdoor sky tail)
      const roomRoundTrip = Math.max(0.011, Math.min(0.045, (nearWall * 2) / 343));
      spawnBurst(
        roomRoundTrip,
        (isSniper ? 0.24 : isShotgun ? 0.26 : 0.19) * (0.85 + (1 - profile.tightness) * 0.35),
        'bandpass',
        (isShotgun ? 540 : 680) * occlMul,
        150,
        1.15,
        0.24 * enclosed * calPower * atten,
        0.52
      );
      // Secondary opposing-wall tight metallic/concrete slap
      spawnBurst(
        roomRoundTrip * 2.15 + 0.012,
        0.14,
        'lowpass',
        1250 * occlMul,
        240,
        0.75,
        0.13 * enclosed * calPower * atten,
        0.34
      );
      return;
    }

    // Close lateral wall / overhead roof slapback (strong in trenches, alleys, and covered firing bays)
    if (trench > 0.22 || overhang > 0.22) {
      const slapBase = overhang > trench
        ? Math.max(0.014, Math.min(0.042, (profile.roofDist * 2) / 343))
        : Math.max(0.026, Math.min(0.095, (nearWall * 2.1) / 343 + 0.012));
      const slapStrength = Math.max(trench * 0.92, overhang * 0.82);
      spawnBurst(
        slapBase,
        0.22 + (isSniper || isShotgun ? 0.12 : 0.04),
        'bandpass',
        (overhang > trench ? 1320 : 1080) * occlMul,
        230,
        0.85,
        0.16 * slapStrength * calPower * atten,
        0.48
      );
    }

    // Outdoor rolling echo tail (all weapons echo gently in open places, and even more loudly out of trenches!)
    if (openness > 0.25) {
      const echoDelay = (trench > 0.35 ? 0.145 : 0.19) + Math.random() * 0.055;
      const echoDur = (isSniper ? 0.86 : isShotgun ? 0.72 : isAk ? 0.62 : 0.44) * (0.85 + openness * 0.35);
      const trenchEchoBoost = 1.0 + trench * 0.58 + overhang * 0.22;
      spawnBurst(
        echoDelay,
        echoDur,
        'lowpass',
        (isSniper ? 1480 : isShotgun ? 1320 : isAk ? 1580 : 1380) * occlMul,
        195,
        0.65,
        0.14 * openness * trenchEchoBoost * calPower * atten * (isPlayerShot ? 1.0 : 0.78),
        0.62
      );
    }
  }

  public playGunshot(
    weapon: 'ak' | 'glock' | 'sniper' | 'shotgun',
    distanceM = 0,
    worldPos?: AudioVec3,
    occluded = false,
    acoustic?: AcousticProfile,
    priority = false
  ): boolean {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') {
      return false;
    }
    const baseNow = this.ctx.currentTime;
    const isPlayerShot = distanceM <= 0.5 && !worldPos;
    const isSniper = weapon === 'sniper';
    const isShotgun = weapon === 'shotgun';
    const isAk = weapon === 'ak';
    const env = acoustic ?? this.currentAcoustic;
    const envEnclosed = env.enclosedness;
    const envTrench = env.trenchEcho;
    const envOverhang = env.overhang;

    // Voice cap & micro-coalescing keeps dense multi-bot firefights clean, while priority shots
    // (bullets passing right by the player) are never silently dropped
    if (!isPlayerShot) {
      const nowMs = performance.now();
      const maxRemote = priority ? 14 : 10;
      if (this.activeRemoteShots >= maxRemote) return false;
      if (!priority) {
        if (distanceM > 14 && nowMs - this.lastRemoteShotMs < 28) return false;
        if (distanceM > 5 && nowMs - this.lastRemoteShotMs < 14) return false;
      }
      this.lastRemoteShotMs = nowMs;
      this.activeRemoteShots++;
      window.setTimeout(() => {
        this.activeRemoteShots = Math.max(0, this.activeRemoteShots - 1);
      }, 320);
    }
    // Realistic speed-of-sound propagation delay (~343 m/s), capped slightly tighter so
    // the distant muzzle report always punches cleanly right behind the bullet crack/whiz
    const speedDelay = isPlayerShot ? 0 : Math.min(0.11, Math.max(0, (distanceM - 2.5) / 343));
    const now = baseNow + speedDelay;

    const occlGainMul = occluded ? 0.78 : 1.0;
    const occlCutoffMul = occluded ? 0.50 : 1.0;
    // Acoustic volume character: open field is baseline, trenches & overhangs amplify reflections,
    // and sealed enclosed rooms/tunnels trap blast energy so shots sound heavier & louder.
    const envLoudnessMul =
      1.0 + envEnclosed * 0.28 + envTrench * 0.16 * (1 - envEnclosed * 0.6) + envOverhang * 0.15;
    // Balanced battlefield carry so gunshots stay unmistakable alongside close bullet flybys
    const distAtten = isPlayerShot ? 1.0 : Math.max(0.14, 1.0 / (1.0 + distanceM * 0.058));
    const atten = distAtten * occlGainMul * envLoudnessMul;
    // Enclosed spaces darken very high fizz slightly and reinforce boxed low-mid punch
    const envCutoffMul = 1.0 - envEnclosed * 0.26 - envOverhang * 0.08;

    // Keep dry directional transient dominant on remote shots so the exact ear/side pops clearly in 8D,
    // while our 3-space reverb bus feeds the matching open/trench/chamber echo tail.
    const baseWeaponWet = isSniper ? 0.62 : isShotgun ? 0.54 : isAk ? 0.44 : 0.30;
    const envWetBoost = envTrench * 0.20 + envEnclosed * 0.18 + envOverhang * 0.14;
    const wetSend = isPlayerShot
      ? Math.min(0.92, baseWeaponWet + envWetBoost)
      : Math.min(
          0.90,
          baseWeaponWet * 0.90 +
            envWetBoost * 0.85 +
            Math.min(0.24, distanceM * 0.008) +
            (occluded ? 0.12 : 0)
        );
    const dryScale = isPlayerShot
      ? 1.0
      : Math.max(0.62, 1.06 - Math.min(0.28, distanceM * 0.006)) * (occluded ? 0.84 : 1.0);

    // Subtle chest-rig sub-pressure transient on own rifle/sniper/shotgun shots (stronger in enclosed spaces)
    if (isPlayerShot && (isSniper || isShotgun || isAk || envEnclosed > 0.35)) {
      const punch = this.ctx.createOscillator();
      const punchGain = this.ctx.createGain();
      punch.type = 'sine';
      punch.frequency.setValueAtTime(
        isShotgun ? 76 : isSniper ? 82 : isAk ? 96 : 112,
        now
      );
      punch.frequency.exponentialRampToValueAtTime(
        isShotgun ? 24 : isSniper ? 26 : 34,
        now + (isShotgun ? 0.115 : isSniper ? 0.095 : 0.06) + envEnclosed * 0.045
      );
      const basePunch = isShotgun ? 0.28 : isSniper ? 0.22 : isAk ? 0.14 : 0.09;
      punchGain.gain.setValueAtTime(0.001, now);
      punchGain.gain.linearRampToValueAtTime(
        basePunch * (1 + envEnclosed * 0.45 + envTrench * 0.15),
        now + 0.002
      );
      punchGain.gain.exponentialRampToValueAtTime(
        0.001,
        now + (isShotgun ? 0.125 : isSniper ? 0.105 : 0.068) + envEnclosed * 0.055
      );
      punch.connect(punchGain);
      this.routeIntimate(punchGain);
      punch.start(now);
      punch.stop(now + 0.20);
    }

    // Dedicated location-aware echo / slapback tail for ALL weapons
    this.playGunshotLocationEcho(
      weapon,
      now,
      isPlayerShot ? 1.0 : distAtten * occlGainMul,
      isPlayerShot,
      worldPos,
      occluded,
      env
    );

    if (isShotgun) {
      // Heavy 12-gauge Remington 870 blast: cleaned real shotgun shot sample + subtle trench boom tail
      const sgSlot = this.samples.shotgun;
      if (!sgSlot.buffer) {
        this.decodeSampleIfReady('shotgun');
      }
      if (sgSlot.buffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = sgSlot.buffer;
        src.playbackRate.value = 0.985 + Math.random() * 0.03;

        const airLp = this.ctx.createBiquadFilter();
        airLp.type = 'lowpass';
        const sgCutoff = isPlayerShot
          ? 16500 * envCutoffMul
          : Math.max(380, 11800 * Math.exp(-distanceM * 0.04) * occlCutoffMul * envCutoffMul);
        airLp.frequency.setValueAtTime(sgCutoff, now);

        const mainGain = this.ctx.createGain();
        mainGain.gain.setValueAtTime((isPlayerShot ? 0.98 : 0.88) * atten, now);

        src.connect(airLp);
        airLp.connect(mainGain);
        this.routeToAcousticBus(mainGain, dryScale, wetSend, worldPos);
        src.start(now, 0, sgSlot.buffer.duration);

        const tailNoise = this.ctx.createBufferSource();
        tailNoise.buffer = this.noiseBuffer;
        const tailLp = this.ctx.createBiquadFilter();
        tailLp.type = 'lowpass';
        tailLp.frequency.setValueAtTime(980 * (occluded ? 0.52 : 1.0) * envCutoffMul, now + 0.08);
        tailLp.frequency.exponentialRampToValueAtTime(140, now + 0.52);
        const tailGain = this.ctx.createGain();
        tailGain.gain.setValueAtTime(0.0005, now);
        tailGain.gain.linearRampToValueAtTime(0.22 * atten, now + 0.09);
        tailGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.54);
        tailNoise.connect(tailLp);
        tailLp.connect(tailGain);
        this.routeToAcousticBus(tailGain, dryScale * 0.65, wetSend, worldPos);
        tailNoise.start(now + 0.02, Math.random() * 0.4, 0.56);
        return true;
      }

      const akSlot = this.samples.rifleBase;
      if (akSlot.buffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = akSlot.buffer;
        src.playbackRate.value = 0.56 + Math.random() * 0.03;

        const airLp = this.ctx.createBiquadFilter();
        airLp.type = 'lowpass';
        const sgCutoff = isPlayerShot
          ? 11200 * envCutoffMul
          : Math.max(320, 9600 * Math.exp(-distanceM * 0.04) * occlCutoffMul * envCutoffMul);
        airLp.frequency.setValueAtTime(sgCutoff, now);

        const mainGain = this.ctx.createGain();
        mainGain.gain.setValueAtTime((isPlayerShot ? 0.84 : 0.78) * atten, now);

        src.connect(airLp);
        airLp.connect(mainGain);
        this.routeToAcousticBus(mainGain, dryScale, wetSend, worldPos);
        const playDur = Math.min(1.55, Math.max(0.25, akSlot.buffer.duration - akSlot.trimStart));
        src.start(now, akSlot.trimStart, playDur);
      }

      const crackNoise = this.ctx.createBufferSource();
      crackNoise.buffer = this.noiseBuffer;
      const crackBp = this.ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime(
        (isPlayerShot ? 2450 : Math.max(760, 2450 - distanceM * 38)) *
          (occluded ? 0.55 : 1.0) *
          envCutoffMul,
        now
      );
      crackBp.Q.setValueAtTime(0.72, now);
      const crackGain = this.ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.linearRampToValueAtTime(0.36 * atten, now + 0.002);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      crackNoise.connect(crackBp);
      crackBp.connect(crackGain);
      this.routeToAcousticBus(crackGain, dryScale, wetSend * 0.8, worldPos);
      crackNoise.start(now, Math.random() * 0.5, 0.18);

      const boomNoise = this.ctx.createBufferSource();
      boomNoise.buffer = this.noiseBuffer;
      const boomLp = this.ctx.createBiquadFilter();
      boomLp.type = 'lowpass';
      boomLp.frequency.setValueAtTime(1650 * (occluded ? 0.52 : 1.0) * envCutoffMul, now);
      boomLp.frequency.exponentialRampToValueAtTime(125, now + 0.54);
      const boomGain = this.ctx.createGain();
      boomGain.gain.setValueAtTime(0.001, now);
      boomGain.gain.linearRampToValueAtTime(0.46 * atten, now + 0.003);
      boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      boomNoise.connect(boomLp);
      boomLp.connect(boomGain);
      this.routeToAcousticBus(boomGain, dryScale, wetSend, worldPos);
      boomNoise.start(now, Math.random() * 0.4, 0.6);
      return true;
    }

    if (isSniper) {
      // High-caliber .308 Winchester bolt-action crack + concussive shockwave + layered rifle sample
      const akSlot = this.samples.rifleBase;
      if (akSlot.buffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = akSlot.buffer;
        src.playbackRate.value = 0.68 + Math.random() * 0.03;

        const airLp = this.ctx.createBiquadFilter();
        airLp.type = 'lowpass';
        const sniperCutoff = isPlayerShot
          ? 14500 * envCutoffMul
          : Math.max(360, 12200 * Math.exp(-distanceM * 0.038) * occlCutoffMul * envCutoffMul);
        airLp.frequency.setValueAtTime(sniperCutoff, now);

        const mainGain = this.ctx.createGain();
        mainGain.gain.setValueAtTime((isPlayerShot ? 0.88 : 0.82) * atten, now);

        src.connect(airLp);
        airLp.connect(mainGain);
        this.routeToAcousticBus(mainGain, dryScale, wetSend, worldPos);
        const playDur = Math.min(1.85, Math.max(0.25, akSlot.buffer.duration - akSlot.trimStart));
        src.start(now, akSlot.trimStart, playDur);
      }

      // Sharp supersonic whip crack
      const crackNoise = this.ctx.createBufferSource();
      crackNoise.buffer = this.noiseBuffer;
      const crackBp = this.ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime(
        (isPlayerShot ? 2900 : Math.max(850, 2900 - distanceM * 42)) *
          (occluded ? 0.55 : 1.0) *
          envCutoffMul,
        now
      );
      crackBp.Q.setValueAtTime(0.85, now);
      const crackGain = this.ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.linearRampToValueAtTime(0.34 * atten, now + 0.002);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      crackNoise.connect(crackBp);
      crackBp.connect(crackGain);
      this.routeToAcousticBus(crackGain, dryScale, wetSend * 0.85, worldPos);
      crackNoise.start(now, Math.random() * 0.5, 0.2);

      // Deep booming tail
      const boomNoise = this.ctx.createBufferSource();
      boomNoise.buffer = this.noiseBuffer;
      const boomLp = this.ctx.createBiquadFilter();
      boomLp.type = 'lowpass';
      boomLp.frequency.setValueAtTime(1400 * (occluded ? 0.52 : 1.0) * envCutoffMul, now);
      boomLp.frequency.exponentialRampToValueAtTime(145, now + 0.62);
      const boomGain = this.ctx.createGain();
      boomGain.gain.setValueAtTime(0.001, now);
      boomGain.gain.linearRampToValueAtTime(0.36 * atten, now + 0.004);
      boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      boomNoise.connect(boomLp);
      boomLp.connect(boomGain);
      this.routeToAcousticBus(boomGain, dryScale, wetSend, worldPos);
      boomNoise.start(now, Math.random() * 0.4, 0.7);
      return true;
    }

    // Real MP3 weapon gunshot processed in real time with distance absorption, occlusion, location acoustics & 8D binaural HRTF space
    const slot = this.samples[weapon];
    if (!slot.buffer) {
      this.decodeSampleIfReady(weapon);
    }
    if (slot.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.playbackRate.value = isAk
        ? 0.965 + Math.random() * 0.07
        : 0.97 + Math.random() * 0.06;

      const airLp = this.ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const cutoff = isPlayerShot
        ? (isAk ? 18500 : 16800) * envCutoffMul
        : Math.max(
            520,
            (isAk ? 15600 : 14800) * Math.exp(-distanceM * 0.032) * occlCutoffMul * envCutoffMul
          );
      airLp.frequency.setValueAtTime(cutoff, now);

      const mainGain = this.ctx.createGain();
      const baseVol = isAk
        ? isPlayerShot
          ? 1.02
          : 0.98
        : isPlayerShot
          ? 1.10
          : 0.94;
      mainGain.gain.setValueAtTime(baseVol * atten, now);

      src.connect(airLp);
      airLp.connect(mainGain);
      const akWetSend = isAk ? Math.min(0.90, wetSend + 0.08) : wetSend;
      this.routeToAcousticBus(mainGain, dryScale, akWetSend, worldPos, 1.45);

      const maxClip = isAk ? 1.08 : 1.62;
      const playDur = Math.min(maxClip, Math.max(0.2, slot.buffer.duration - slot.trimStart));
      src.start(now, slot.trimStart, playDur);
      return true;
    }

    // Procedural fallback: supersonic muzzle crack + concussive blast routed through organic reverb & 3D HRTF
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = isAk ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isAk ? 195 + Math.random() * 22 : 240 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + (isAk ? 0.11 : 0.075));

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime((isAk ? 0.34 : 0.24) * atten, now + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (isAk ? 0.13 : 0.09));
    osc.connect(oscGain);
    this.routeToAcousticBus(oscGain, dryScale, wetSend * 0.65, worldPos);
    osc.start(now);
    osc.stop(now + 0.15);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff = Math.max(
      520,
      ((isAk ? 4800 : 3800) - distanceM * 55) * occlCutoffMul * envCutoffMul
    );
    filter.frequency.setValueAtTime(startCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + (isAk ? 0.42 : 0.26));

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime((isAk ? 0.40 : 0.28) * atten, now + 0.004);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + (isAk ? 0.44 : 0.28));

    noise.connect(filter);
    filter.connect(nGain);
    this.routeToAcousticBus(nGain, dryScale, wetSend, worldPos);
    noise.start(now, Math.random() * 0.6, 0.48);
    return true;
  }

  public playEmptyClick(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.014);
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    osc.connect(gain);
    this.routeToAcousticBus(gain, 0.96, 0.12);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  public playShellCasingBounce(
    _surface: 'mud' | 'wood' | 'tree' | 'metal' | 'brick' | 'concrete' | 'sandbag' | 'puddle',
    _impactSpeed: number,
    _distanceM = 0,
    _worldPos?: AudioVec3
  ): void {
    // Shell casing falling/bouncing audio disabled per user request; visual casings remain active.
  }

  /**
   * True 3D spatialized & trajectory-synchronized bullet pass-by (supersonic crack + whiz/whistle).
   * Moves an HRTF PannerNode along the real 3D projectile path past the player's head (entry -> CPA -> exit)
   * using mono-downmixed slices from both uploaded MP3 recordings, plus a close ballistic crack transient.
   */
  public playBulletPassBy(opts: BulletPassByOptions): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    if (opts.missDist > 4.6) return;

    const nowMs = performance.now();
    if (this.activeFlybyCount >= 5) return;
    if (nowMs - this.lastFlybyMs < (opts.missDist < 0.9 ? 18 : 34)) return;
    this.lastFlybyMs = nowMs;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const missDist = Math.max(0.16, opts.missDist);
    const occluded = Boolean(opts.occluded);
    const isSniper = opts.weapon === 'sniper';
    const isShotgun = opts.weapon === 'shotgun';
    const isAk = opts.weapon === 'ak';
    const isSupersonic = isSniper || isAk || isShotgun;

    // Ensure every close bullet pass-by is accompanied by an audible muzzle gunshot report
    if (opts.ensureGunshotReport && opts.shotOrigin) {
      this.playGunshot(
        opts.weapon,
        Math.max(0.5, opts.shotDist),
        opts.shotOrigin,
        Boolean(opts.shotOccluded),
        opts.shotAcoustic,
        true
      );
    }

    // Closeness curve: crisp when passing <0.7m by your ear, balanced so the gunshot stays loud & clear
    const closeness = 1.0 / (1.0 + Math.pow(missDist * 0.60, 1.35));
    const calMul = isSniper ? 1.14 : isAk ? 1.0 : 0.84;
    const occlGain = occluded ? 0.62 : 1.0;
    const masterAmp = Math.min(0.66, 0.58 * closeness * calMul * occlGain);

    // Direction unit vector
    const dLen = Math.hypot(opts.dir.x, opts.dir.y, opts.dir.z) || 1;
    const dx = opts.dir.x / dLen;
    const dy = opts.dir.y / dLen;
    const dz = opts.dir.z / dLen;

    // Synchronize peak with tracer crossing Closest Point of Approach
    const approxBoltSpeed = Math.max(125, Math.min(820, opts.speedMs ?? Math.max(180, opts.shotDist / 0.12)));
    const tracerCpaDelay = Math.min(0.068, Math.max(0.008, opts.shotDist / approxBoltSpeed));

    // Create a single moving HRTF PannerNode along entry -> CPA -> exit
    const panner = this.createSpatialPanner(opts.cpaPos);
    const sweepLead = missDist < 1.35 ? Math.max(0.045, tracerCpaDelay + 0.025) : Math.max(0.075, tracerCpaDelay + 0.045);
    const sweepExit = missDist < 1.35 ? 0.34 : 0.44;
    const tPeak = now + sweepLead;

    if (panner) {
      const entryX = opts.cpaPos.x - dx * 9.0;
      const entryY = opts.cpaPos.y - dy * 9.0;
      const entryZ = -(opts.cpaPos.z - dz * 9.0);
      const cpaX = opts.cpaPos.x;
      const cpaY = opts.cpaPos.y;
      const cpaZ = -opts.cpaPos.z;
      const exitX = opts.cpaPos.x + dx * 13.5;
      const exitY = opts.cpaPos.y + dy * 13.5;
      const exitZ = -(opts.cpaPos.z + dz * 13.5);

      if (panner.positionX && panner.positionY && panner.positionZ) {
        panner.positionX.setValueAtTime(entryX, now);
        panner.positionX.linearRampToValueAtTime(cpaX, tPeak);
        panner.positionX.linearRampToValueAtTime(exitX, tPeak + sweepExit);

        panner.positionY.setValueAtTime(entryY, now);
        panner.positionY.linearRampToValueAtTime(cpaY, tPeak);
        panner.positionY.linearRampToValueAtTime(exitY, tPeak + sweepExit);

        panner.positionZ.setValueAtTime(entryZ, now);
        panner.positionZ.linearRampToValueAtTime(cpaZ, tPeak);
        panner.positionZ.linearRampToValueAtTime(exitZ, tPeak + sweepExit);
      } else {
        panner.setPosition?.(cpaX, cpaY, cpaZ);
      }
    }

    const dryBus = this.sfxDryBus ?? ctx.destination;
    const wetBus = this.reverbSendBus ?? ctx.destination;
    const dryGain = ctx.createGain();
    dryGain.gain.value = occluded ? 0.68 : 0.88;
    const wetGain = ctx.createGain();
    wetGain.gain.value = Math.min(0.36, 0.12 + missDist * 0.048 + (occluded ? 0.08 : 0));

    // Additional subtle dynamic ear-separation StereoPanner tracking entry -> CPA -> exit along head axis
    let flybyStereo: StereoPannerNode | null = null;
    if (this.hasListenerPose && typeof ctx.createStereoPanner === 'function') {
      flybyStereo = ctx.createStereoPanner();
      const projPan = (wx: number, wy: number, wz: number): number => {
        const px = wx - this.listenerPos.x;
        const py = wy - this.listenerPos.y;
        const pz = wz - this.listenerPos.z;
        const d = Math.hypot(px, py, pz) || 1;
        const lr = px * this.listenerRight.x + py * this.listenerRight.y + pz * this.listenerRight.z;
        return Math.max(-0.62, Math.min(0.62, (lr / d) * 0.68));
      };
      const pEntry = projPan(opts.cpaPos.x - dx * 9.0, opts.cpaPos.y - dy * 9.0, opts.cpaPos.z - dz * 9.0);
      const pCpa = projPan(opts.cpaPos.x, opts.cpaPos.y, opts.cpaPos.z);
      const pExit = projPan(opts.cpaPos.x + dx * 13.5, opts.cpaPos.y + dy * 13.5, opts.cpaPos.z + dz * 13.5);
      flybyStereo.pan.setValueAtTime(pEntry, now);
      flybyStereo.pan.linearRampToValueAtTime(pCpa, tPeak);
      flybyStereo.pan.linearRampToValueAtTime(pExit, tPeak + sweepExit);
    }

    if (panner && flybyStereo) {
      panner.connect(flybyStereo);
      flybyStereo.connect(dryGain);
      flybyStereo.connect(wetGain);
      dryGain.connect(dryBus);
      wetGain.connect(wetBus);
    } else if (panner) {
      panner.connect(dryGain);
      panner.connect(wetGain);
      dryGain.connect(dryBus);
      wetGain.connect(wetBus);
    } else if (flybyStereo) {
      flybyStereo.connect(dryGain);
      flybyStereo.connect(wetGain);
      dryGain.connect(dryBus);
      wetGain.connect(wetBus);
    } else {
      dryGain.connect(dryBus);
      wetGain.connect(wetBus);
    }

    const routeFlybyNode = (node: AudioNode) => {
      if (panner) {
        node.connect(panner);
      } else {
        node.connect(dryGain);
        node.connect(wetGain);
      }
    };

    // Trigger recorded mono flyby variation if decoded
    if (this.flybyClips.length > 0) {
      const preferSnap = !opts.isRicochet && isSupersonic && missDist < 1.9;
      const matching = this.flybyClips.filter((c) =>
        preferSnap ? c.kind === 'snap' || c.kind === 'whiz' : c.kind === 'whiz' || c.kind === 'whistle'
      );
      const pool = matching.length > 0 ? matching : this.flybyClips;
      this.flybyVariantCursor = (this.flybyVariantCursor + 1) % pool.length;
      const clip = pool[this.flybyVariantCursor];

      // Align recorded peak with tPeak = now + sweepLead
      const leadInClip = Math.min(clip.peakOffsetSec, sweepLead);
      const startOffset = Math.max(0, clip.peakOffsetSec - leadInClip);
      const startAt = now + Math.max(0, sweepLead - leadInClip);
      const playDur = Math.max(0.18, clip.buffer.duration - startOffset);

      const src = ctx.createBufferSource();
      src.buffer = clip.buffer;
      // Subtle physical pitch/caliber shift (heavy sniper rounds whiz deeper, close pistol/ricochet tighter)
      const baseRate = isSniper ? 0.90 : isAk ? 1.0 : 1.07;
      src.playbackRate.value = baseRate * (0.96 + Math.random() * 0.08);

      const airLp = ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const cutoff = occluded
        ? 1750
        : Math.max(2400, 15200 * Math.exp(-missDist * 0.28));
      airLp.frequency.setValueAtTime(cutoff, startAt);

      const ampGain = ctx.createGain();
      ampGain.gain.setValueAtTime(0.001, startAt);
      ampGain.gain.linearRampToValueAtTime(masterAmp, startAt + 0.012);
      ampGain.gain.setValueAtTime(masterAmp, Math.max(startAt + 0.02, startAt + playDur - 0.04));
      ampGain.gain.exponentialRampToValueAtTime(0.0005, startAt + playDur);

      src.connect(airLp);
      airLp.connect(ampGain);
      routeFlybyNode(ampGain);

      this.activeFlybyCount += 1;
      src.onended = () => {
        this.activeFlybyCount = Math.max(0, this.activeFlybyCount - 1);
        try {
          src.disconnect();
          airLp.disconnect();
          ampGain.disconnect();
          panner?.disconnect();
          flybyStereo?.disconnect();
          dryGain.disconnect();
          wetGain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };
      src.start(startAt, startOffset, playDur);
    } else {
      // Procedural Doppler fallback before MP3 decode completes
      const dur = 0.26;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isSniper ? 2600 : 3200, now);
      bp.frequency.exponentialRampToValueAtTime(640, now + dur);
      bp.Q.setValueAtTime(2.2, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.28 * masterAmp, tPeak);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      noise.connect(bp);
      bp.connect(g);
      routeFlybyNode(g);
      this.activeFlybyCount += 1;
      noise.onended = () => {
        this.activeFlybyCount = Math.max(0, this.activeFlybyCount - 1);
      };
      noise.start(now, Math.random() * 0.4, dur + 0.02);
    }

    // Crisp supersonic N-wave crack layered right at CPA when round grazes close (<1.9m)
    if (!occluded && ((isSupersonic && missDist < 1.95) || missDist < 0.90)) {
      const crackT = now + Math.max(0.004, sweepLead * 0.85);
      const crackNoise = ctx.createBufferSource();
      crackNoise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime((isSniper ? 2950 : 3550) + Math.random() * 650, crackT);
      hp.Q.setValueAtTime(1.25, crackT);
      const cGain = ctx.createGain();
      const crackAmp = Math.min(0.34, 0.30 * closeness * (isSniper ? 1.15 : 1.0));
      cGain.gain.setValueAtTime(0.001, crackT);
      cGain.gain.linearRampToValueAtTime(crackAmp, crackT + 0.002);
      cGain.gain.exponentialRampToValueAtTime(0.0008, crackT + 0.055);
      crackNoise.connect(hp);
      hp.connect(cGain);
      routeFlybyNode(cGain);
      crackNoise.start(crackT, Math.random() * 0.5, 0.07);
    }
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
    gain.gain.linearRampToValueAtTime(0.28, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    noise.connect(hp);
    hp.connect(gain);
    this.routeToAcousticBus(gain, 0.92, 0.36);
    noise.start(now, Math.random() * 0.5, 0.08);
  }

  public playBulletImpact(
    isFlesh: boolean,
    isHeadshot: boolean,
    distanceM: number,
    worldPos?: AudioVec3
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (!isHeadshot && (this.activeImpacts >= 6 || nowMs - this.lastImpactMs < 26)) return;
    this.lastImpactMs = nowMs;
    this.activeImpacts++;
    window.setTimeout(() => {
      this.activeImpacts = Math.max(0, this.activeImpacts - 1);
    }, 160);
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
    const wetSend = isFlesh ? 0.18 : Math.min(0.45, 0.22 + distanceM * 0.01);
    this.routeToAcousticBus(gain, 0.92, wetSend, worldPos);
    noise.start(now, Math.random() * 0.4, 0.1);
  }

  public playMaterialImpact(
    surface: 'mud' | 'wood' | 'tree' | 'metal' | 'brick' | 'concrete' | 'sandbag' | 'puddle',
    distanceM: number,
    worldPos?: AudioVec3
  ): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (this.activeImpacts >= 6 || (distanceM > 6 && nowMs - this.lastMatImpactMs < 32)) return;
    this.lastMatImpactMs = nowMs;
    this.activeImpacts++;
    window.setTimeout(() => {
      this.activeImpacts = Math.max(0, this.activeImpacts - 1);
    }, 200);
    const now = this.ctx.currentTime;
    const atten = Math.max(0.06, 1.0 / (1.0 + distanceM * 0.085));
    const wetSend = Math.min(0.48, 0.22 + distanceM * 0.012);

    if (surface === 'metal') {
      // Sharp steel puncture / ricochet twang + spark hiss
      const ping = this.ctx.createOscillator();
      const pGain = this.ctx.createGain();
      ping.type = 'triangle';
      const f0 = 2150 + Math.random() * 950;
      ping.frequency.setValueAtTime(f0, now);
      ping.frequency.exponentialRampToValueAtTime(f0 * 0.62, now + 0.16);
      pGain.gain.setValueAtTime(0.001, now);
      pGain.gain.linearRampToValueAtTime(0.18 * atten, now + 0.002);
      pGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.17);
      ping.connect(pGain);
      this.routeToAcousticBus(pGain, 0.9, wetSend + 0.14, worldPos);
      ping.start(now);
      ping.stop(now + 0.19);

      const hiss = this.ctx.createBufferSource();
      hiss.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3800 + Math.random() * 900, now);
      hp.Q.setValueAtTime(1.6, now);
      const hGain = this.ctx.createGain();
      hGain.gain.setValueAtTime(0.001, now);
      hGain.gain.linearRampToValueAtTime(0.20 * atten, now + 0.002);
      hGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
      hiss.connect(hp);
      hp.connect(hGain);
      this.routeToAcousticBus(hGain, 0.92, wetSend, worldPos);
      hiss.start(now, Math.random() * 0.4, 0.08);
      return;
    }

    if (surface === 'wood' || surface === 'tree') {
      // Fibrous timber crack + dry hollow knock
      const knock = this.ctx.createOscillator();
      const kGain = this.ctx.createGain();
      knock.type = 'triangle';
      knock.frequency.setValueAtTime((surface === 'tree' ? 235 : 310) + Math.random() * 65, now);
      knock.frequency.exponentialRampToValueAtTime(78, now + 0.065);
      kGain.gain.setValueAtTime(0.001, now);
      kGain.gain.linearRampToValueAtTime(0.21 * atten, now + 0.003);
      kGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
      knock.connect(kGain);
      this.routeToAcousticBus(kGain, 0.93, wetSend, worldPos);
      knock.start(now);
      knock.stop(now + 0.085);

      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1750 + Math.random() * 480, now);
      bp.Q.setValueAtTime(1.9, now);
      const cGain = this.ctx.createGain();
      cGain.gain.setValueAtTime(0.001, now);
      cGain.gain.linearRampToValueAtTime(0.19 * atten, now + 0.002);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.092);
      crack.connect(bp);
      bp.connect(cGain);
      this.routeToAcousticBus(cGain, 0.93, wetSend, worldPos);
      crack.start(now, Math.random() * 0.5, 0.11);
      return;
    }

    if (surface === 'concrete' || surface === 'brick') {
      // Hard masonry snap + falling stone chip grit
      const snap = this.ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(surface === 'concrete' ? 2600 + Math.random() * 650 : 2100 + Math.random() * 550, now);
      bp.Q.setValueAtTime(1.7, now);
      const sGain = this.ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(0.24 * atten, now + 0.002);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
      snap.connect(bp);
      bp.connect(sGain);
      this.routeToAcousticBus(sGain, 0.92, wetSend + 0.08, worldPos);
      snap.start(now, Math.random() * 0.4, 0.1);

      const grit = this.ctx.createBufferSource();
      grit.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3400, now + 0.045);
      hp.Q.setValueAtTime(1.2, now + 0.045);
      const gGain = this.ctx.createGain();
      gGain.gain.setValueAtTime(0.0005, now + 0.045);
      gGain.gain.linearRampToValueAtTime(0.075 * atten, now + 0.065);
      gGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.22);
      grit.connect(hp);
      hp.connect(gGain);
      this.routeToAcousticBus(gGain, 0.9, wetSend, worldPos);
      grit.start(now + 0.045, Math.random() * 0.5, 0.2);
      return;
    }

    // Mud / Sandbag / Puddle: earthy heavy thud + dirt/sand spray
    const thud = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(surface === 'sandbag' ? 128 : 96, now);
    thud.frequency.exponentialRampToValueAtTime(32, now + 0.075);
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.18 * atten, now + 0.004);
    tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.088);
    thud.connect(tGain);
    this.routeToAcousticBus(tGain, 0.94, wetSend * 0.7, worldPos);
    thud.start(now);
    thud.stop(now + 0.095);

    const spray = this.ctx.createBufferSource();
    spray.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(surface === 'puddle' ? 1900 : surface === 'sandbag' ? 1450 : 880, now);
    lp.Q.setValueAtTime(surface === 'puddle' ? 1.1 : 1.5, now);
    const spGain = this.ctx.createGain();
    spGain.gain.setValueAtTime(0.001, now);
    spGain.gain.linearRampToValueAtTime(0.16 * atten, now + 0.006);
    spGain.gain.exponentialRampToValueAtTime(0.0008, now + (surface === 'puddle' ? 0.17 : 0.12));
    spray.connect(lp);
    lp.connect(spGain);
    this.routeToAcousticBus(spGain, 0.92, wetSend, worldPos);
    spray.start(now, Math.random() * 0.4, 0.19);
  }

  public playTreeCreakCrack(distanceM: number, worldPos?: AudioVec3): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.08, 1.0 / (1.0 + distanceM * 0.045));

    // Splintering timber groan + sharp wood fiber snap
    const groan = this.ctx.createOscillator();
    groan.type = 'sawtooth';
    groan.frequency.setValueAtTime(148 + Math.random() * 24, now);
    groan.frequency.linearRampToValueAtTime(112, now + 0.36);
    groan.frequency.exponentialRampToValueAtTime(64, now + 0.72);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.7);
    lp.Q.setValueAtTime(3.2, now);
    const gGain = this.ctx.createGain();
    gGain.gain.setValueAtTime(0.001, now);
    gGain.gain.linearRampToValueAtTime(0.22 * atten, now + 0.08);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.76);
    groan.connect(lp);
    lp.connect(gGain);
    this.routeToAcousticBus(gGain, 0.88, 0.42, worldPos);
    groan.start(now);
    groan.stop(now + 0.8);

    // 2 rapid dry wood cracks
    [0.02, 0.19].forEach((offset, idx) => {
      if (!this.ctx || !this.noiseBuffer) return;
      const t = now + offset;
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(idx === 0 ? 1550 : 1950, t);
      bp.Q.setValueAtTime(2.4, t);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime((idx === 0 ? 0.34 : 0.28) * atten, t + 0.005);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      n.connect(bp);
      bp.connect(ng);
      this.routeToAcousticBus(ng, 0.88, 0.45, worldPos);
      n.start(t, Math.random() * 0.4, 0.18);
    });
  }

  public playTreeCrash(distanceM: number, worldPos?: AudioVec3): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.08, 1.0 / (1.0 + distanceM * 0.038));

    // Heavy earth-shaking trunk impact sub thump
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(76, now);
    thud.frequency.exponentialRampToValueAtTime(22, now + 0.38);
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.55 * atten, now + 0.015);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    thud.connect(tGain);
    this.routeToAcousticBus(tGain, 0.9, 0.44, worldPos);
    thud.start(now);
    thud.stop(now + 0.5);

    // Secondary branch-smash & mud scatter burst
    const smash = this.ctx.createBufferSource();
    smash.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.65);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.42 * atten, now + 0.018);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    smash.connect(lp);
    lp.connect(sGain);
    this.routeToAcousticBus(sGain, 0.86, 0.52, worldPos);
    smash.start(now, Math.random() * 0.5, 0.75);
  }

  public playHeadshot(worldPos?: AudioVec3): void {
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
    gain.gain.setValueAtTime(0.80, now);
    src.connect(gain);
    this.routeToAcousticBus(gain, 0.94, 0.22, worldPos);
    src.start(now, slot.trimStart);
  }

  public playMetalTargetImpact(distanceM: number, worldPos?: AudioVec3, strength = 1.0): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const dist = Math.max(0, distanceM);
    const atten = Math.max(0.06, Math.min(1.0, 1.0 / Math.pow(1.0 + dist * 0.065, 1.15)));
    const level = Math.max(0.35, Math.min(1.25, strength)) * atten;
    const now = this.ctx.currentTime;
    const slot = this.samples.metalTargetImpact;

    if (!slot.buffer) {
      this.decodeSampleIfReady('metalTargetImpact');
      // Light synthesized steel ping fallback while sample decodes
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180 + Math.random() * 140, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.55);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.32 * level, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.65);
      osc.connect(g);
      this.routeToAcousticBus(g, 0.92, Math.min(0.68, 0.25 + dist * 0.012), worldPos);
      osc.start(now);
      osc.stop(now + 0.68);
      return;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.setValueAtTime(0.96 + Math.random() * 0.08, now);

    // Distance air absorption softens harsh high transients for far steel targets
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(1600, 18000 / (1.0 + dist * 0.14)), now);
    lp.Q.setValueAtTime(0.65, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.92 * level, now);

    src.connect(lp);
    lp.connect(gain);
    this.routeToAcousticBus(gain, 0.95, Math.min(0.75, 0.24 + dist * 0.014), worldPos);

    // Start immediately at detected impact transient onset so sound hits on the exact bullet frame
    const safeOffset = Math.max(0, Math.min(slot.trimStart, Math.max(0, slot.buffer.duration - 0.1)));
    src.start(now, safeOffset);
  }

  public playHelmetRicochet(distanceM: number, worldPos?: AudioVec3): void {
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
      this.routeToAcousticBus(g, 0.90, 0.42, worldPos);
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
    this.routeToAcousticBus(nGain, 0.90, 0.36, worldPos);
    noise.start(now, Math.random() * 0.5, 0.09);
  }

  public playGoreCrunch(distanceM: number, worldPos?: AudioVec3): void {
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
    g.gain.linearRampToValueAtTime(0.24 * atten, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    noise.connect(bp);
    bp.connect(g);
    this.routeToAcousticBus(g, 0.94, 0.18, worldPos);
    noise.start(now, Math.random() * 0.4, 0.2);
  }

  public hasNpcAgonyBreathSample(): boolean {
    return Boolean(this.samples.npcAgonyBreath.buffer);
  }

  public stopAllNpcAgonyBreathing(): void {
    const now = this.ctx ? this.ctx.currentTime : 0;
    this.npcAgonyVoices.forEach((v) => {
      if (v.cleanupTimer !== null) {
        window.clearTimeout(v.cleanupTimer);
        v.cleanupTimer = null;
      }
      if (this.ctx) {
        try {
          v.dryGain.gain.cancelScheduledValues(now);
          v.dryGain.gain.setValueAtTime(v.dryGain.gain.value, now);
          v.dryGain.gain.linearRampToValueAtTime(0.0001, now + 0.04);
          v.wetGain.gain.cancelScheduledValues(now);
          v.wetGain.gain.setValueAtTime(v.wetGain.gain.value, now);
          v.wetGain.gain.linearRampToValueAtTime(0.0001, now + 0.04);
        } catch {
          // Ignore gain scheduling errors
        }
      }
      try {
        v.src.stop(this.ctx ? now + 0.05 : 0);
      } catch {
        // Ignore already stopped
      }
      try {
        v.src.disconnect();
        v.hp.disconnect();
        v.lp.disconnect();
        v.binaural?.disconnect();
        v.panner?.disconnect();
        v.dryGain.disconnect();
        v.wetGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    });
    this.npcAgonyVoices.clear();
  }

  public syncNpcAgonyBreathing(voices: readonly NpcAgonyBreathVoiceInput[]): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      if (!this.enabled && this.npcAgonyVoices.size > 0) {
        this.stopAllNpcAgonyBreathing();
      }
      return;
    }
    const slot = this.samples.npcAgonyBreath;
    if (!slot.buffer) {
      this.decodeSampleIfReady('npcAgonyBreath');
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const activeIds = new Set<number>();
    for (let i = 0; i < voices.length; i++) {
      activeIds.add(voices[i].id);
    }

    // Smoothly fade out & dispose any voices whose enemy died, recovered, or moved out of earshot
    this.npcAgonyVoices.forEach((entry, id) => {
      if (activeIds.has(id) || entry.stopping) return;
      entry.stopping = true;
      try {
        entry.dryGain.gain.cancelScheduledValues(now);
        entry.dryGain.gain.setTargetAtTime(0.0001, now, 0.065);
        entry.wetGain.gain.cancelScheduledValues(now);
        entry.wetGain.gain.setTargetAtTime(0.0001, now, 0.065);
        entry.src.stop(now + 0.28);
      } catch {
        // Ignore stop errors
      }
      entry.cleanupTimer = window.setTimeout(() => {
        const cur = this.npcAgonyVoices.get(id);
        if (cur === entry) {
          this.npcAgonyVoices.delete(id);
        }
        try {
          entry.src.disconnect();
          entry.hp.disconnect();
          entry.lp.disconnect();
          entry.binaural?.disconnect();
          entry.panner?.disconnect();
          entry.dryGain.disconnect();
          entry.wetGain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }, 300);
    });

    const breathOffsets = [0.06, 2.24, 4.52, 6.92, 9.22];
    const loopEnd = Math.max(0.5, slot.buffer.duration - 0.04);

    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      const d = Math.max(0, v.distanceM);
      const effD = Math.max(0, d - 0.55);
      const invFalloff = 1.0 / (1.0 + effD * 0.52 + effD * effD * 0.048);
      const edgeFade = d <= 11.5 ? 1.0 : Math.max(0, 1.0 - (d - 11.5) / 5.5);
      // Calibrated soft, breathless volume even up close (~0.10 effective peak at <0.6m)
      const baseVol = 0.24 * Math.max(0.45, Math.min(1.15, v.intensity));
      const totalGain = baseVol * invFalloff * edgeFade;
      if (totalGain <= 0.0008) continue;

      const dryShare = Math.max(0.38, 0.92 - d * 0.036);
      const wetShare = Math.min(0.56, 0.14 + d * 0.028);
      const dryVal = Math.max(0.0001, totalGain * dryShare);
      const wetVal = Math.max(0.0001, totalGain * wetShare);
      const lpCutoff = Math.max(540, 4200 * Math.exp(-d * 0.145));
      const panVal = Math.max(-0.92, Math.min(0.92, v.pan));

      const existing = this.npcAgonyVoices.get(v.id);
      if (existing && existing.stopping) {
        if (existing.cleanupTimer !== null) {
          window.clearTimeout(existing.cleanupTimer);
          existing.cleanupTimer = null;
        }
        try {
          existing.src.disconnect();
          existing.hp.disconnect();
          existing.lp.disconnect();
          existing.binaural?.disconnect();
          existing.panner?.disconnect();
          existing.dryGain.disconnect();
          existing.wetGain.disconnect();
        } catch {
          // Ignore cleanup errors
        }
        this.npcAgonyVoices.delete(v.id);
      }

      const active = this.npcAgonyVoices.get(v.id);
      if (active) {
        active.lp.frequency.setTargetAtTime(lpCutoff, now, 0.06);
        active.dryGain.gain.setTargetAtTime(dryVal, now, 0.055);
        active.wetGain.gain.setTargetAtTime(wetVal, now, 0.055);
        active.src.playbackRate.setTargetAtTime(v.rate, now, 0.12);
        if (active.binaural && v.pos) {
          active.binaural.update(v.pos, now, 0.038);
        } else if (active.panner) {
          active.panner.pan.setTargetAtTime(panVal, now, 0.055);
        }
        continue;
      }

      const src = ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.loop = true;
      src.loopStart = 0.02;
      src.loopEnd = loopEnd;
      src.playbackRate.value = v.rate;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 140;
      hp.Q.value = 0.65;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lpCutoff;
      lp.Q.value = 0.55;

      const binaural = v.pos && this.hasListenerPose ? this.createBinaural8DNode(v.pos, true) : null;
      const panner =
        !binaural && typeof ctx.createStereoPanner === 'function'
          ? ctx.createStereoPanner()
          : null;
      if (panner) {
        panner.pan.value = panVal;
      }

      const dryGain = ctx.createGain();
      dryGain.gain.setValueAtTime(0.0001, now);
      dryGain.gain.setTargetAtTime(dryVal, now, 0.08);

      const wetGain = ctx.createGain();
      wetGain.gain.setValueAtTime(0.0001, now);
      wetGain.gain.setTargetAtTime(wetVal, now, 0.08);

      src.connect(hp);
      hp.connect(lp);
      if (binaural) {
        lp.connect(binaural.input);
        binaural.output.connect(dryGain);
        binaural.output.connect(wetGain);
      } else if (panner) {
        lp.connect(panner);
        panner.connect(dryGain);
        panner.connect(wetGain);
      } else {
        lp.connect(dryGain);
        lp.connect(wetGain);
      }

      if (this.sfxDryBus && this.reverbSendBus) {
        dryGain.connect(this.sfxDryBus);
        wetGain.connect(this.reverbSendBus);
      } else {
        dryGain.connect(ctx.destination);
        wetGain.connect(ctx.destination);
      }

      const startOffset =
        breathOffsets[Math.abs(v.id) % breathOffsets.length] % Math.max(0.25, loopEnd - 0.1);
      src.start(now, startOffset);

      this.npcAgonyVoices.set(v.id, {
        src,
        hp,
        lp,
        binaural,
        panner,
        dryGain,
        wetGain,
        stopping: false,
        cleanupTimer: null,
      });
    }
  }

  public playNpcAgonyGasp(distanceM: number, isDeathExhale = false, worldPos?: AudioVec3): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    if (distanceM > 16) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.05, 1.0 / (1.0 + distanceM * 0.22));
    const dur = isDeathExhale ? 0.55 : 0.34 + Math.random() * 0.16;

    // Breathy vocal-tract noise formant (choked gasp / raspy groan)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isDeathExhale ? 340 : 480 + Math.random() * 140, now);
    bp.frequency.exponentialRampToValueAtTime(isDeathExhale ? 210 : 320, now + dur);
    bp.Q.setValueAtTime(2.6, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0008, now);
    nGain.gain.linearRampToValueAtTime((isDeathExhale ? 0.065 : 0.052) * atten, now + 0.06);
    nGain.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    noise.connect(bp);
    bp.connect(nGain);
    this.routeToAcousticBus(nGain, 0.85, 0.24, worldPos);
    noise.start(now, Math.random() * 0.8, dur + 0.04);

    // Subtle low muffled chest groan
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const basePitch = isDeathExhale ? 92 + Math.random() * 16 : 112 + Math.random() * 28;
    osc.frequency.setValueAtTime(basePitch, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(58, basePitch * (isDeathExhale ? 0.68 : 0.82)), now + dur);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isDeathExhale ? 290 : 380, now);
    lp.Q.setValueAtTime(1.2, now);

    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.0005, now);
    oGain.gain.linearRampToValueAtTime((isDeathExhale ? 0.022 : 0.026) * atten, now + 0.07);
    oGain.gain.exponentialRampToValueAtTime(0.0004, now + dur);

    osc.connect(lp);
    lp.connect(oGain);
    this.routeToAcousticBus(oGain, 0.84, 0.22, worldPos);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playPlayerHit(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Low chest thump + brief tinnitus ring (intimate/internal)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
    gain.gain.setValueAtTime(0.34, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    this.routeIntimate(gain);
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
    this.routeIntimate(rGain);
    ring.start(now);
    ring.stop(now + 1.45);
  }

  public playHeartbeat(intensity: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.26, Math.max(0.04, intensity * 0.22));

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
      this.routeIntimate(g);
      osc.start(now + offset);
      osc.stop(now + offset + 0.16);
    });
  }

  public playCameraAdjust(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // 1. Tactical glove / sleeve brush approaching chest-rig camera mount
    const brushSrc = this.ctx.createBufferSource();
    brushSrc.buffer = this.noiseBuffer;
    const brushBp = this.ctx.createBiquadFilter();
    brushBp.type = 'bandpass';
    brushBp.frequency.setValueAtTime(1150, now + 0.06);
    brushBp.Q.value = 1.2;
    const brushGain = this.ctx.createGain();
    brushGain.gain.setValueAtTime(0.0005, now + 0.06);
    brushGain.gain.linearRampToValueAtTime(0.095, now + 0.16);
    brushGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    brushSrc.connect(brushBp);
    brushBp.connect(brushGain);
    this.routeIntimate(brushGain);
    brushSrc.start(now + 0.06, Math.random() * 0.4, 0.30);

    // 2. Two soft damped plastic/mount taps as hand re-seats bodycam housing
    [0.24, 0.42].forEach((delay, idx) => {
      if (!this.ctx || !this.noiseBuffer) return;
      const t = now + delay;
      const thud = this.ctx.createOscillator();
      const thudG = this.ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(idx === 0 ? 155 : 132, t);
      thud.frequency.exponentialRampToValueAtTime(52, t + 0.055);
      thudG.gain.setValueAtTime(0.001, t);
      thudG.gain.linearRampToValueAtTime(idx === 0 ? 0.15 : 0.11, t + 0.004);
      thudG.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      thud.connect(thudG);
      this.routeIntimate(thudG);
      thud.start(t);
      thud.stop(t + 0.07);

      const tapNoise = this.ctx.createBufferSource();
      tapNoise.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(idx === 0 ? 1850 : 1450, t);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, t);
      nGain.gain.linearRampToValueAtTime(0.11, t + 0.003);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      tapNoise.connect(lp);
      lp.connect(nGain);
      this.routeIntimate(nGain);
      tapNoise.start(t, Math.random() * 0.5, 0.065);
    });
  }

  public playZombieGroan(
    distanceM: number,
    variant: 'walker' | 'runner' | 'brute' = 'walker',
    worldPos?: AudioVec3
  ): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastZombieGroanMs < 360) return;
    this.lastZombieGroanMs = nowMs;

    const now = this.ctx.currentTime;
    const distAtten = Math.max(0.08, Math.min(1.0, 1.0 - distanceM / 28));
    const baseFreq =
      variant === 'brute' ? 76 + Math.random() * 16 : variant === 'runner' ? 175 + Math.random() * 48 : 108 + Math.random() * 28;
    const dur = variant === 'runner' ? 0.38 : variant === 'brute' ? 0.85 : 0.62;

    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc1.frequency.exponentialRampToValueAtTime(Math.max(42, baseFreq * 0.68), now + dur);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(baseFreq * 1.48, now);
    osc2.frequency.exponentialRampToValueAtTime(Math.max(55, baseFreq * 0.92), now + dur);

    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(variant === 'brute' ? 320 : variant === 'runner' ? 820 : 510, now);
    formant.frequency.exponentialRampToValueAtTime(variant === 'brute' ? 190 : 340, now + dur);
    formant.Q.value = variant === 'runner' ? 2.4 : 3.2;

    const g = this.ctx.createGain();
    const peak = (variant === 'brute' ? 0.24 : 0.16) * distAtten;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc1.connect(formant);
    osc2.connect(formant);
    formant.connect(g);
    this.routeToAcousticBus(g, 0.72, 0.34, worldPos);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.03);
    osc2.stop(now + dur + 0.03);
  }

  public playZombieHordeAlert(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const alertAng = (Math.random() - 0.5) * Math.PI * 1.4;
    const alertPos: AudioVec3 = {
      x: this.listenerPos.x + Math.sin(alertAng) * 32,
      y: this.listenerPos.y + 2.0,
      z: this.listenerPos.z + Math.cos(alertAng) * 32,
    };
    const freqs = [92.5, 98.0, 138.6, 277.2];
    freqs.forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * (idx === 3 ? 1.04 : 0.96), now + 1.5);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(idx >= 2 ? 1200 : 420, now);
      lp.frequency.exponentialRampToValueAtTime(220, now + 1.65);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.14 : 0.075, now + 0.22);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.75);

      osc.connect(lp);
      lp.connect(g);
      this.routeToAcousticBus(g, 0.72, 0.44, alertPos);
      osc.start(now);
      osc.stop(now + 1.8);
    });
  }

  public playZombieClawHit(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.16);
    bp.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.26, now + 0.014);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    noise.connect(bp);
    bp.connect(nGain);
    this.routeIntimate(nGain);
    noise.start(now, Math.random() * 0.4, 0.2);

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.28, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    sub.connect(sGain);
    this.routeIntimate(sGain);
    sub.start(now);
    sub.stop(now + 0.17);
  }

  public playWaveClear(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    [330, 440, 554.37].forEach((freq, i) => {
      if (!this.ctx) return;
      const t = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(g);
      this.routeIntimate(g);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  public playGrenadePinPull(): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // 1. Tactical glove/ring hook rustle
    const rustle = this.ctx.createBufferSource();
    rustle.buffer = this.noiseBuffer;
    const rBp = this.ctx.createBiquadFilter();
    rBp.type = 'bandpass';
    rBp.frequency.setValueAtTime(1450, now);
    rBp.Q.value = 1.2;
    const rGain = this.ctx.createGain();
    rGain.gain.setValueAtTime(0.001, now);
    rGain.gain.linearRampToValueAtTime(0.11, now + 0.06);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    rustle.connect(rBp);
    rBp.connect(rGain);
    this.routeToAcousticBus(rGain, 0.96, 0.14, undefined, 0.45);
    rustle.start(now, Math.random() * 0.4, 0.26);

    // 2. Sharp metallic cotter-pin straighten & scrape click
    const scrape = this.ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const sBp = this.ctx.createBiquadFilter();
    sBp.type = 'bandpass';
    sBp.frequency.setValueAtTime(3800, now + 0.14);
    sBp.frequency.exponentialRampToValueAtTime(5900, now + 0.27);
    sBp.Q.value = 4.2;
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.0008, now + 0.14);
    sGain.gain.linearRampToValueAtTime(0.24, now + 0.175);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    scrape.connect(sBp);
    sBp.connect(sGain);
    this.routeToAcousticBus(sGain, 0.98, 0.16, undefined, 0.65);
    scrape.start(now + 0.14, Math.random() * 0.4, 0.19);

    // 3. Tiny steel ring "tink" free of the fuze channel
    const ping = this.ctx.createOscillator();
    const pGain = this.ctx.createGain();
    ping.type = 'triangle';
    ping.frequency.setValueAtTime(4650, now + 0.27);
    ping.frequency.exponentialRampToValueAtTime(3420, now + 0.39);
    pGain.gain.setValueAtTime(0.001, now + 0.27);
    pGain.gain.linearRampToValueAtTime(0.14, now + 0.275);
    pGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.40);
    ping.connect(pGain);
    this.routeToAcousticBus(pGain, 0.98, 0.18, undefined, 0.7);
    ping.start(now + 0.27);
    ping.stop(now + 0.42);
  }

  public playGrenadePinDrop(worldPos: AudioVec3): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const freqs = [5180, 6840];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.042;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f + Math.random() * 240, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, t + 0.075);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.085 : 0.042, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.085);
      osc.connect(g);
      this.routeToAcousticBus(g, 0.95, 0.18, worldPos, 0.4);
      osc.start(t);
      osc.stop(t + 0.095);
    });
  }

  public playGrenadeThrow(worldPos?: AudioVec3): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // Arm swing air whoosh
    const w = this.ctx.createBufferSource();
    w.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
    bp.frequency.exponentialRampToValueAtTime(280, now + 0.22);
    bp.Q.value = 0.85;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    w.connect(bp);
    bp.connect(g);
    this.routeToAcousticBus(g, 0.96, 0.18, worldPos, 0.55);
    w.start(now, Math.random() * 0.5, 0.26);

    // Flying steel spoon lever "PING!" + striker cap snap
    const spoon = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    spoon.type = 'triangle';
    spoon.frequency.setValueAtTime(3380, now + 0.085);
    spoon.frequency.exponentialRampToValueAtTime(2840, now + 0.26);
    sGain.gain.setValueAtTime(0.001, now + 0.085);
    sGain.gain.linearRampToValueAtTime(0.11, now + 0.089);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);
    spoon.connect(sGain);
    this.routeToAcousticBus(sGain, 0.96, 0.22, worldPos, 0.6);
    spoon.start(now + 0.085);
    spoon.stop(now + 0.30);
  }

  public playGrenadeBounce(worldPos: AudioVec3, impactSpeed: number, hardSurface = true): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastGrenadeBounceMs < 65) return;
    this.lastGrenadeBounceMs = nowMs;

    const now = this.ctx.currentTime;
    const dist = Math.hypot(
      worldPos.x - this.listenerPos.x,
      worldPos.y - this.listenerPos.y,
      worldPos.z - this.listenerPos.z
    );
    const atten = Math.max(0.12, 1.0 / (1.0 + dist * 0.16));
    const strength = Math.min(1.0, Math.max(0.22, impactSpeed / 7.5)) * atten;

    // Cast-iron body clank/thud
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const baseF = hardSurface ? 860 + Math.random() * 240 : 195 + Math.random() * 45;
    osc.frequency.setValueAtTime(baseF, now);
    osc.frequency.exponentialRampToValueAtTime(baseF * 0.42, now + 0.085);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime((hardSurface ? 0.24 : 0.30) * strength, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    this.routeToAcousticBus(g, 0.94, hardSurface ? 0.32 : 0.16, worldPos, 0.55);
    osc.start(now);
    osc.stop(now + 0.12);

    if (hardSurface) {
      const ring = this.ctx.createOscillator();
      const rg = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(2480 + Math.random() * 380, now);
      rg.gain.setValueAtTime(0.001, now);
      rg.gain.linearRampToValueAtTime(0.10 * strength, now + 0.002);
      rg.gain.exponentialRampToValueAtTime(0.0006, now + 0.14);
      ring.connect(rg);
      this.routeToAcousticBus(rg, 0.94, 0.28, worldPos, 0.55);
      ring.start(now);
      ring.stop(now + 0.15);
    }
  }

  private computeCalloutDistanceAtten(distanceM: number, occluded: boolean): {
    gain: number;
    cutoffHz: number;
    dry: number;
    wet: number;
  } {
    const d = Math.max(0, distanceM);
    // Steep inverse-distance-squared vocal rolloff: clear at close range, quiet/distant past 6-10m, silent past ~19m
    const distFade = d >= 20 ? 0 : Math.max(0, 1 - Math.max(0, d - 13) / 7);
    const baseFalloff = 0.50 / Math.pow(1.0 + Math.max(0, d - 0.8) * 0.34, 1.55);
    const gain = Math.max(0, Math.min(0.50, baseFalloff)) * distFade * (occluded ? 0.52 : 1.0);
    // Natural outdoor air damping + remove shrill clipped meme frequencies
    const cutoffHz = Math.max(
      580,
      4600 * Math.exp(-d * 0.115) * (occluded ? 0.48 : 1.0)
    );
    const dry = Math.max(0.28, 0.96 - d * 0.036);
    const wet = Math.min(0.72, 0.14 + d * 0.028 + (occluded ? 0.14 : 0));
    return { gain, cutoffHz, dry, wet };
  }

  private cleanupActiveCalloutVoice(): void {
    const v = this.activeCalloutVoice;
    if (!v) return;
    this.activeCalloutVoice = null;
    try {
      v.src.onended = null;
      v.src.disconnect();
      v.lp.disconnect();
      v.shelf.disconnect();
      v.gain.disconnect();
      v.dryGain.disconnect();
      v.wetGain.disconnect();
      v.binaural?.disconnect();
    } catch {
      // Ignore already disconnected node errors
    }
  }

  /**
   * Plays the uploaded Call of Duty "GRANADAAAA!" shout in live-tracking 8D binaural space
   * anchored directly to the shouting enemy bot's head position, scaling volume and clarity realistically by distance.
   */
  public playGrenadeCallout(worldPos: AudioVec3, distanceM: number, occluded = false): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    if (distanceM > 19) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGrenadeCalloutMs < 5200) return;
    this.lastGrenadeCalloutMs = nowMs;

    const slot = this.samples.grenadeCallout;
    if (!slot.buffer) {
      this.decodeSampleIfReady('grenadeCallout');
      return;
    }

    this.cleanupActiveCalloutVoice();

    const now = this.ctx.currentTime + Math.min(0.10, Math.max(0, (distanceM - 1.5) / 343));
    const mix = this.computeCalloutDistanceAtten(distanceM, occluded);
    if (mix.gain < 0.008) return;
    const src = this.ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(mix.cutoffHz, now);
    lp.Q.setValueAtTime(0.58, now);

    // Gentle high-shelf cut removes harsh shrieky ear-fatigue from the raw shout clip
    const shelf = this.ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.setValueAtTime(2200, now);
    shelf.gain.setValueAtTime(-5.5, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(mix.gain, now);

    const dryGain = this.ctx.createGain();
    dryGain.gain.setValueAtTime(mix.dry, now);

    const wetGain = this.ctx.createGain();
    wetGain.gain.setValueAtTime(mix.wet, now);

    const binaural = this.createBinaural8DNode(worldPos, true);

    src.connect(lp);
    lp.connect(shelf);
    shelf.connect(gain);
    if (binaural) {
      gain.connect(binaural.input);
      binaural.output.connect(dryGain);
      binaural.output.connect(wetGain);
    } else {
      gain.connect(dryGain);
      gain.connect(wetGain);
    }

    if (this.sfxDryBus && this.reverbSendBus) {
      dryGain.connect(this.sfxDryBus);
      wetGain.connect(this.reverbSendBus);
    } else {
      dryGain.connect(this.ctx.destination);
    }

    const voice = {
      src,
      lp,
      shelf,
      gain,
      dryGain,
      wetGain,
      binaural,
      worldPos: { x: worldPos.x, y: worldPos.y, z: worldPos.z },
      distanceM,
      occluded,
    };
    this.activeCalloutVoice = voice;
    src.onended = () => {
      if (this.activeCalloutVoice === voice) {
        this.cleanupActiveCalloutVoice();
      }
    };
    src.start(now);
  }

  /** Updates the live "GRANADAAAA!" shout's 8D ear position, distance volume, and wall occlusion every frame. */
  public updateGrenadeCallout(worldPos: AudioVec3, distanceM: number, occluded = false): void {
    const v = this.activeCalloutVoice;
    if (!v || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const mix = this.computeCalloutDistanceAtten(distanceM, occluded);
    v.worldPos.x = worldPos.x;
    v.worldPos.y = worldPos.y;
    v.worldPos.z = worldPos.z;
    v.distanceM = distanceM;
    v.occluded = occluded;
    try {
      v.gain.gain.setTargetAtTime(mix.gain, now, 0.045);
      v.lp.frequency.setTargetAtTime(mix.cutoffHz, now, 0.055);
      v.dryGain.gain.setTargetAtTime(mix.dry, now, 0.055);
      v.wetGain.gain.setTargetAtTime(mix.wet, now, 0.055);
      v.binaural?.update(v.worldPos, now, 0.028);
    } catch {
      // Ignore transient audio param scheduling errors
    }
  }

  /**
   * Plays the uploaded frag grenade explosion MP3 in powerful 8D binaural space,
   * layered with sub-bass shockwave thump, raining dirt/shrapnel debris, and
   * realistic bodycam ear-concussion muffling + tinnitus ring when the player is close.
   */
  public playGrenadeExplosion(worldPos: AudioVec3, distanceM: number, occluded = false): void {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const speedDelay = Math.min(0.18, Math.max(0, (distanceM - 2.0) / 343));
    const now = this.ctx.currentTime + speedDelay;
    const occlMul = occluded ? 0.72 : 1.0;
    const atten = Math.max(0.18, Math.min(1.15, 1.15 / (1.0 + distanceM * 0.058))) * occlMul;

    const slot = this.samples.grenadeExplosion;
    if (!slot.buffer) {
      this.decodeSampleIfReady('grenadeExplosion');
    }
    if (slot.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.playbackRate.value = 0.94 + Math.random() * 0.1;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(
        Math.max(480, 18500 * Math.exp(-distanceM * 0.022) * (occluded ? 0.55 : 1.0)),
        now
      );

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(1.15 * atten, now);

      src.connect(lp);
      lp.connect(g);
      const dur = slot.buffer.duration + 0.2;
      this.routeToAcousticBus(
        g,
        Math.max(0.68, 1.02 - distanceM * 0.006),
        Math.min(0.75, 0.34 + distanceM * 0.012),
        worldPos,
        dur + 0.4
      );
      src.start(now);
    }

    // Concussive chest-pressure sub-bass shockwave
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + 0.52);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.62 * atten, now + 0.008);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.62);
    sub.connect(sGain);
    this.routeToAcousticBus(sGain, 0.96, 0.32, worldPos, 0.95);
    sub.start(now);
    sub.stop(now + 0.65);

    // Raining dirt, pebbles & shrapnel debris after the shockwave
    const debrisCount = distanceM < 24 ? 5 : 2;
    for (let i = 0; i < debrisCount; i++) {
      const t = now + 0.35 + Math.random() * 1.15;
      const d = this.ctx.createBufferSource();
      d.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100 + Math.random() * 2400, t);
      bp.Q.value = 1.6;
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.0005, t);
      dg.gain.linearRampToValueAtTime((0.06 + Math.random() * 0.07) * atten, t + 0.012);
      dg.gain.exponentialRampToValueAtTime(0.0005, t + 0.14 + Math.random() * 0.16);
      d.connect(bp);
      bp.connect(dg);
      const scatterPos: AudioVec3 = {
        x: worldPos.x + (Math.random() - 0.5) * 6.5,
        y: worldPos.y + 0.4 + Math.random() * 1.6,
        z: worldPos.z + (Math.random() - 0.5) * 6.5,
      };
      this.routeToAcousticBus(dg, 0.88, 0.28, scatterPos, (t - now) + 0.5);
      d.start(t, Math.random() * 0.5, 0.32);
    }

    // Close-range ear-concussion low-pass deafening + authentic high-frequency tinnitus ring
    if (distanceM < 13.5) {
      const severity = Math.pow(1 - distanceM / 13.5, 1.15) * (occluded ? 0.65 : 1.0);
      this.triggerBlastConcussion(severity);
    }
  }

  private triggerBlastConcussion(severity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const sev = Math.max(0, Math.min(1, severity));

    if (this.concussionFilter) {
      const muffleHz = Math.max(460, 2200 - sev * 1650);
      this.concussionFilter.frequency.cancelScheduledValues(now);
      this.concussionFilter.frequency.setValueAtTime(muffleHz, now);
      this.concussionFilter.frequency.exponentialRampToValueAtTime(20000, now + 2.2 + sev * 2.8);
      if (this.concussionRestoreTimer !== null) {
        window.clearTimeout(this.concussionRestoreTimer);
      }
      this.concussionRestoreTimer = window.setTimeout(() => {
        this.concussionRestoreTimer = null;
        if (this.concussionFilter && this.ctx) {
          this.concussionFilter.frequency.setValueAtTime(20000, this.ctx.currentTime);
        }
      }, Math.round((2.6 + sev * 2.9) * 1000));
    }

    if (sev > 0.14) {
      // High-frequency ear-ringing sine connected directly to masterGain (bypasses concussion low-pass!)
      const ring = this.ctx.createOscillator();
      const rg = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(4120 + Math.random() * 380, now);
      const ringDur = 1.9 + sev * 3.1;
      rg.gain.setValueAtTime(0.0005, now);
      rg.gain.linearRampToValueAtTime(0.068 * sev, now + 0.08);
      rg.gain.exponentialRampToValueAtTime(0.0004, now + ringDur);
      ring.connect(rg);
      rg.connect(this.masterGain);
      this.scheduleDisconnect(ringDur + 0.2, () => {
        try {
          ring.disconnect();
          rg.disconnect();
        } catch {
          // Ignore
        }
      });
      ring.start(now);
      ring.stop(now + ringDur + 0.05);
    }
  }

  public dispose(): void {
    this.stopAkReload();
    this.stopSniperReload();
    this.stopSniperBoltSlice();
    this.stopGlockReload();
    this.stopAllNpcAgonyBreathing();
    this.cleanupActiveCalloutVoice();
    if (this.cleanupIntervalId !== null) {
      window.clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }
    this.pendingDisconnects.length = 0;
    if (this.concussionRestoreTimer !== null) {
      window.clearTimeout(this.concussionRestoreTimer);
      this.concussionRestoreTimer = null;
    }
    if (this.artilleryTimer !== null) {
      window.clearTimeout(this.artilleryTimer);
      this.artilleryTimer = null;
    }
    if (this.warAmbienceTimer !== null) {
      window.clearTimeout(this.warAmbienceTimer);
      this.warAmbienceTimer = null;
    }
    if (this.windLfo) {
      try {
        this.windLfo.stop();
      } catch {
        // Ignore already stopped
      }
      this.windLfo = null;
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
    this.windFilter = null;
    this.masterGain = null;
    this.masterCompressor = null;
    this.concussionFilter = null;
    this.intimateDryBus = null;
    this.sfxDryBus = null;
    this.reverbSendBus = null;
    this.openFieldReturn = null;
    this.trenchReturn = null;
    this.bunkerReturn = null;
  }
}
