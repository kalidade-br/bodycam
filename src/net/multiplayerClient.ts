import type { PlayerHitZone, TacticalDeviceMode, WeaponId } from '../types/bodycam';
import type {
  ClientPoseState,
  ClientToServerMessage,
  KillFeedEvent,
  MatchEndSummary,
  MatchPhase,
  RemotePlayerSnapshot,
  ScoreboardEntry,
  ServerToClientMessage,
  SpawnPoint,
} from '../types/multiplayer';

export interface MultiplayerClientHandlers {
  onWelcome?: (msg: Extract<ServerToClientMessage, { t: 'welcome' }>) => void;
  onSnapshot?: (msg: Extract<ServerToClientMessage, { t: 'snap' }>) => void;
  onRoster?: (scoreboard: ScoreboardEntry[], remainingSec: number, phase: MatchPhase) => void;
  onRemoteFire?: (msg: Extract<ServerToClientMessage, { t: 'fire' }>) => void;
  onDamaged?: (msg: Extract<ServerToClientMessage, { t: 'damaged' }>) => void;
  onKilled?: (msg: Extract<ServerToClientMessage, { t: 'killed' }>) => void;
  onRespawn?: (playerId: string, spawn: SpawnPoint, hp: number, weaponId?: WeaponId) => void;
  onMatchEnded?: (summary: MatchEndSummary, scoreboard: ScoreboardEntry[]) => void;
  onMatchStarted?: (msg: Extract<ServerToClientMessage, { t: 'match_started' }>) => void;
  onPingUpdate?: (pingMs: number) => void;
  onConnectionChange?: (status: 'connecting' | 'connected' | 'disconnected') => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private handlers: MultiplayerClientHandlers;
  private joinPayload: Extract<ClientToServerMessage, { t: 'join' }>;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closedManually = false;
  private lastPingSentAt = 0;
  public localPlayerId: string | null = null;
  public localLifeSeq = 0;
  public currentPingMs = 0;

  constructor(
    joinPayload: Extract<ClientToServerMessage, { t: 'join' }>,
    handlers: MultiplayerClientHandlers
  ) {
    this.joinPayload = joinPayload;
    this.handlers = handlers;
  }

  public setHandlers(handlers: MultiplayerClientHandlers): void {
    this.handlers = handlers;
  }

  public connect(): void {
    this.closedManually = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedManually || typeof window === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.handlers.onConnectionChange?.('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.handlers.onConnectionChange?.('connected');
      this.send(this.joinPayload);
      this.startPingLoop();
    };

    ws.onmessage = (ev) => {
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerToClientMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg.t !== 'string') return;

      switch (msg.t) {
        case 'pong': {
          const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
          this.currentPingMs = rtt;
          this.handlers.onPingUpdate?.(rtt);
          break;
        }
        case 'welcome':
          this.localPlayerId = msg.playerId;
          if (typeof msg.lifeSeq === 'number') {
            this.localLifeSeq = msg.lifeSeq;
          }
          this.handlers.onWelcome?.(msg);
          break;
        case 'snap':
          this.handlers.onSnapshot?.(msg);
          break;
        case 'roster':
          this.handlers.onRoster?.(msg.scoreboard, msg.remainingSec, msg.phase);
          break;
        case 'fire':
          this.handlers.onRemoteFire?.(msg);
          break;
        case 'damaged':
          this.handlers.onDamaged?.(msg);
          break;
        case 'killed':
          this.handlers.onKilled?.(msg);
          break;
        case 'respawn':
          if (msg.playerId === this.localPlayerId && typeof msg.lifeSeq === 'number') {
            this.localLifeSeq = msg.lifeSeq;
          }
          this.handlers.onRespawn?.(msg.playerId, msg.spawn, msg.hp, msg.weaponId);
          break;
        case 'match_ended':
          this.handlers.onMatchEnded?.(msg.summary, msg.scoreboard);
          break;
        case 'match_started':
          if (typeof msg.lifeSeq === 'number') {
            this.localLifeSeq = msg.lifeSeq;
          }
          this.handlers.onMatchStarted?.(msg);
          break;
      }
    };

    ws.onclose = () => {
      this.stopPingLoop();
      this.ws = null;
      this.handlers.onConnectionChange?.('disconnected');
      if (!this.closedManually) {
        this.reconnectTimer = setTimeout(() => {
          this.openSocket();
        }, 1200);
      }
    };

    ws.onerror = () => {
      // Close event handles reconnect cleanly
    };
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const sendPing = () => {
      this.lastPingSentAt = performance.now();
      this.send({ t: 'ping', ts: this.lastPingSentAt });
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public sendPoseState(state: ClientPoseState): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        t: 'state',
        lifeSeq: this.localLifeSeq || undefined,
        s: { ...state, pingMs: this.currentPingMs },
      })
    );
  }

  public sendFire(
    weaponId: WeaponId,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): void {
    this.send({ t: 'fire', weaponId, ox, oy, oz, dx, dy, dz });
  }

  public sendHit(params: {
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
  }): void {
    this.send({ t: 'hit', ...params });
  }

  public updateProfile(callsign: string, uid?: string | null, photoURL?: string | null): void {
    this.joinPayload.callsign = callsign;
    this.joinPayload.uid = uid ?? null;
    this.joinPayload.photoURL = photoURL ?? null;
    this.send({ t: 'update_profile', callsign, uid: uid ?? null, photoURL: photoURL ?? null });
  }

  public disconnect(): void {
    this.closedManually = true;
    this.stopPingLoop();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.localPlayerId = null;
    this.localLifeSeq = 0;
  }
}

export type { RemotePlayerSnapshot };
