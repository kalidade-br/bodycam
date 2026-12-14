import type { MapId, PlayerHitZone, TacticalDeviceMode, WeaponId } from './bodycam';

export type GameMode = 'normal' | 'multiplayer' | 'training' | 'zombies';
export type MatchPhase = 'active' | 'ended';

export interface ClientPoseState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  freeAimYaw: number;
  freeAimPitch: number;
  fwdSpeed: number;
  strafeSpeed: number;
  speedMs: number;
  stridePhase: number;
  crawlDirFwd: number;
  crawlDirStrafe: number;
  isCrouching: boolean;
  isProne: boolean;
  isCrawling: boolean;
  proneBlend: number;
  isSliding: boolean;
  isAirborne: boolean;
  leanValue: number;
  isAiming: boolean;
  flashlightOn: boolean;
  weaponId: WeaponId;
  tacticalDevice: TacticalDeviceMode;
  isReloading: boolean;
  isInspecting: boolean;
  isMagChecking?: boolean;
  isSlidePulling?: boolean;
  reloadFrac?: number;
  slidePullFrac?: number;
}

export interface RemotePlayerSnapshot extends ClientPoseState {
  id: string;
  uid?: string | null;
  callsign: string;
  photoURL?: string | null;
  isVerified: boolean;
  hp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  headshots: number;
  pingMs: number;
  spawnProtectUntil: number;
}

export interface ScoreboardEntry {
  rank: number;
  id: string;
  uid?: string | null;
  callsign: string;
  photoURL?: string | null;
  isVerified: boolean;
  kills: number;
  deaths: number;
  headshots: number;
  pingMs: number;
  alive: boolean;
  weaponId: WeaponId;
}

export interface KillFeedEvent {
  id: string;
  killerId: string;
  killerCallsign: string;
  victimId: string;
  victimCallsign: string;
  weaponId: WeaponId;
  headshot: boolean;
  timestamp: number;
}

export interface PodiumEntry {
  place: number;
  id: string;
  uid?: string | null;
  callsign: string;
  photoURL?: string | null;
  isVerified: boolean;
  kills: number;
  deaths: number;
  headshots: number;
}

export interface MatchEndSummary {
  matchId: string;
  reason: 'kill_limit' | 'time_limit';
  killLimit: number;
  podium: PodiumEntry[];
  nextMatchInSec: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface RoomStatusInfo {
  roomId: string;
  mapId?: MapId;
  players: number;
  maxPlayers: number;
  phase: MatchPhase;
  remainingSec: number;
  killLimit: number;
  leaderCallsign: string | null;
  leaderKills: number;
}

export type ClientToServerMessage =
  | {
      t: 'join';
      roomId?: string;
      mapId?: MapId;
      callsign: string;
      uid?: string | null;
      photoURL?: string | null;
      weaponId: WeaponId;
      tacticalDevice: TacticalDeviceMode;
    }
  | {
      t: 'state';
      lifeSeq?: number;
      s: ClientPoseState;
    }
  | {
      t: 'fire';
      weaponId: WeaponId;
      ox: number;
      oy: number;
      oz: number;
      dx: number;
      dy: number;
      dz: number;
    }
  | {
      t: 'hit';
      targetId: string;
      weaponId: WeaponId;
      hitZone: PlayerHitZone;
      damage: number;
      ox: number;
      oy: number;
      oz: number;
      hx: number;
      hy: number;
      hz: number;
      headshot: boolean;
      isHelmet?: boolean;
    }
  | {
      t: 'update_profile';
      callsign: string;
      uid?: string | null;
      photoURL?: string | null;
    }
  | {
      t: 'ping';
      ts: number;
    };

export type ServerToClientMessage =
  | {
      t: 'welcome';
      playerId: string;
      lifeSeq?: number;
      roomId: string;
      mapId?: MapId;
      killLimit: number;
      matchDurationSec: number;
      spawn: SpawnPoint;
      match: {
        phase: MatchPhase;
        matchId: string;
        remainingSec: number;
        killLimit: number;
        endedSummary: MatchEndSummary | null;
      };
      players: RemotePlayerSnapshot[];
      scoreboard: ScoreboardEntry[];
    }
  | {
      t: 'snap';
      ts: number;
      remainingSec: number;
      phase: MatchPhase;
      players: RemotePlayerSnapshot[];
    }
  | {
      t: 'roster';
      scoreboard: ScoreboardEntry[];
      remainingSec: number;
      phase: MatchPhase;
    }
  | {
      t: 'fire';
      shooterId: string;
      weaponId: WeaponId;
      ox: number;
      oy: number;
      oz: number;
      dx: number;
      dy: number;
      dz: number;
    }
  | {
      t: 'damaged';
      targetId: string;
      attackerId: string;
      attackerCallsign: string;
      hp: number;
      damage: number;
      weaponId: WeaponId;
      hitZone: PlayerHitZone;
      ox: number;
      oy: number;
      oz: number;
      hx: number;
      hy: number;
      hz: number;
      headshot: boolean;
      isHelmet: boolean;
    }
  | {
      t: 'killed';
      kill: KillFeedEvent;
      scoreboard: ScoreboardEntry[];
      hitZone: PlayerHitZone;
      killerX: number;
      killerZ: number;
      hx: number;
      hy: number;
      hz: number;
    }
  | {
      t: 'respawn';
      playerId: string;
      lifeSeq?: number;
      spawn: SpawnPoint;
      hp: number;
      weaponId?: WeaponId;
    }
  | {
      t: 'match_ended';
      summary: MatchEndSummary;
      scoreboard: ScoreboardEntry[];
    }
  | {
      t: 'match_started';
      matchId: string;
      remainingSec: number;
      killLimit: number;
      lifeSeq?: number;
      spawn: SpawnPoint;
      scoreboard: ScoreboardEntry[];
    }
  | {
      t: 'pong';
      ts: number;
    };
