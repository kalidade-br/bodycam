import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import type { MapId, PlayerHitZone, TacticalDeviceMode, WeaponId } from './src/types/bodycam.ts';
import type {
  ClientPoseState,
  ClientToServerMessage,
  KillFeedEvent,
  MatchEndSummary,
  MatchPhase,
  PodiumEntry,
  RemotePlayerSnapshot,
  RoomStatusInfo,
  ScoreboardEntry,
  ServerToClientMessage,
  SpawnPoint,
} from './src/types/multiplayer.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DEFAULT_ROOM_ID = 'arena-1';
const FAVELA_ROOM_ID = 'favela-1';
const MAX_PLAYERS_PER_ROOM = 16;
const KILL_LIMIT = 20;
const MATCH_DURATION_SEC = 300;
const INTERMISSION_SEC = 10;
const RESPAWN_DELAY_MS = 3800;
const SPAWN_PROTECT_MS = 1800;
const SNAPSHOT_INTERVAL_MS = 33; // ~30 Hz low-latency state relay

const DM_SPAWNS: SpawnPoint[] = [
  { x: -7.6, y: -1.15, z: -18.0, yaw: Math.PI * 0.5 },
  { x: 14.0, y: -1.15, z: -18.0, yaw: -Math.PI * 0.5 },
  { x: -21.0, y: -1.15, z: -14.0, yaw: 0.4 },
  { x: 0.0, y: -1.15, z: -6.0, yaw: 0.0 },
  { x: -16.0, y: -1.15, z: 2.5, yaw: 1.1 },
  { x: 14.0, y: -1.15, z: 1.5, yaw: -1.1 },
  { x: -25.5, y: -1.15, z: 21.0, yaw: 1.5 },
  { x: 21.5, y: -1.15, z: 21.0, yaw: -1.5 },
  { x: -12.0, y: -1.15, z: 38.5, yaw: 2.8 },
  { x: 14.0, y: -1.15, z: 39.5, yaw: -2.8 },
  { x: 1.0, y: -1.15, z: 14.0, yaw: Math.PI },
  { x: -8.5, y: -1.15, z: 24.0, yaw: 0.2 },
];

const FAVELA_SPAWNS: SpawnPoint[] = [
  { x: -24.25, y: 0.38, z: 8.25, yaw: 1.9 },
  { x: -25.25, y: 0.36, z: -19.75, yaw: 0.81 },
  { x: -27.75, y: 0.46, z: 0.25, yaw: 1.58 },
  { x: -18.25, y: 0.37, z: -28.25, yaw: 0.58 },
  { x: -14.75, y: 5.72, z: 15.75, yaw: 2.39 },
  { x: -13.25, y: 5.96, z: -14.75, yaw: 0.73 },
  { x: -4.75, y: 7.01, z: -6.75, yaw: 0.61 },
  { x: -1.75, y: 10.33, z: 17.75, yaw: 3.04 },
  { x: 7.25, y: 6.41, z: -28.75, yaw: -0.25 },
  { x: 9.25, y: 16.4, z: -9.75, yaw: -0.76 },
  { x: 9.75, y: 16.13, z: 12.25, yaw: -2.47 },
  { x: 17.75, y: 15.64, z: -17.75, yaw: -0.79 },
];

const WEAPON_MAX_DAMAGE: Record<WeaponId, number> = {
  ak: 118,
  glock: 96,
  sniper: 160,
  shotgun: 115,
};

const WEAPON_MIN_INTERVAL_MS: Record<WeaponId, number> = {
  ak: 68,
  glock: 55,
  sniper: 720,
  shotgun: 420,
};

interface PlayerSession {
  id: string;
  ws: WebSocket;
  roomId: string;
  uid: string | null;
  callsign: string;
  photoURL: string | null;
  isVerified: boolean;
  hp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  headshots: number;
  pingMs: number;
  spawnProtectUntil: number;
  lastShotAt: number;
  respawnTimer: ReturnType<typeof setTimeout> | null;
  lifeSeq: number;
  pose: ClientPoseState;
}

interface DeathmatchRoom {
  id: string;
  mapId: MapId;
  matchId: string;
  phase: MatchPhase;
  killLimit: number;
  matchDurationSec: number;
  startedAt: number;
  endsAt: number;
  endedSummary: MatchEndSummary | null;
  intermissionTimer: ReturnType<typeof setTimeout> | null;
  players: Map<string, PlayerSession>;
  dirty: boolean;
}

const rooms = new Map<string, DeathmatchRoom>();

function sanitizeCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return `SWAT-${Math.floor(100 + Math.random() * 899)}`;
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-. ]/g, '').trim().slice(0, 20);
  return cleaned.length > 0 ? cleaned : `SWAT-${Math.floor(100 + Math.random() * 899)}`;
}

function sanitizeMapId(raw: unknown, roomId?: string): MapId {
  if (raw === 'favela' || (typeof roomId === 'string' && roomId.startsWith('favela'))) {
    return 'favela';
  }
  return 'trenches';
}

function sanitizeRoomId(raw: unknown, mapId: MapId): string {
  const fallback = mapId === 'favela' ? FAVELA_ROOM_ID : DEFAULT_ROOM_ID;
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').trim().slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeWeapon(raw: unknown): WeaponId {
  return raw === 'glock' || raw === 'sniper' || raw === 'shotgun' || raw === 'ak'
    ? raw
    : 'ak';
}

function sanitizeTactical(raw: unknown): TacticalDeviceMode {
  return raw === 'laser' ? 'laser' : 'flashlight';
}

function sanitizeHitZone(raw: unknown): PlayerHitZone {
  return raw === 'head' || raw === 'chest' || raw === 'abdomen' || raw === 'arm' || raw === 'leg'
    ? raw
    : 'chest';
}

function clampNum(v: unknown, min: number, max: number, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function createInitialPose(
  spawn: SpawnPoint,
  weaponId: WeaponId,
  tacticalDevice: TacticalDeviceMode
): ClientPoseState {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    yaw: spawn.yaw,
    pitch: 0,
    freeAimYaw: 0,
    freeAimPitch: 0,
    fwdSpeed: 0,
    strafeSpeed: 0,
    speedMs: 0,
    stridePhase: 0,
    crawlDirFwd: 0,
    crawlDirStrafe: 0,
    isCrouching: false,
    isProne: false,
    isCrawling: false,
    proneBlend: 0,
    isSliding: false,
    isAirborne: false,
    leanValue: 0,
    isAiming: false,
    flashlightOn: false,
    weaponId,
    tacticalDevice,
    isReloading: false,
    isInspecting: false,
    isMagChecking: false,
    isSlidePulling: false,
    reloadFrac: 0,
    slidePullFrac: 0,
  };
}

function getOrCreateRoom(roomId: string, mapId: MapId): DeathmatchRoom {
  let room = rooms.get(roomId);
  if (!room) {
    const now = Date.now();
    room = {
      id: roomId,
      mapId,
      matchId: randomUUID(),
      phase: 'active',
      killLimit: KILL_LIMIT,
      matchDurationSec: MATCH_DURATION_SEC,
      startedAt: now,
      endsAt: now + MATCH_DURATION_SEC * 1000,
      endedSummary: null,
      intermissionTimer: null,
      players: new Map(),
      dirty: false,
    };
    rooms.set(roomId, room);
  }
  return room;
}

function pickBestSpawn(room: DeathmatchRoom, excludePlayerId?: string): SpawnPoint {
  const pool = room.mapId === 'favela' ? FAVELA_SPAWNS : DM_SPAWNS;
  let best = pool[Math.floor(Math.random() * pool.length)];
  let bestMinDistSq = -1;

  for (const sp of pool) {
    let minDistSq = Infinity;
    for (const p of room.players.values()) {
      if (p.id === excludePlayerId || !p.alive) continue;
      const dx = p.pose.x - sp.x;
      const dz = p.pose.z - sp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) minDistSq = dSq;
    }
    if (minDistSq === Infinity) {
      return pool[Math.floor(Math.random() * pool.length)];
    }
    // Add slight jitter so identical spawns don't tie deterministically
    const jittered = minDistSq + Math.random() * 4;
    if (jittered > bestMinDistSq) {
      bestMinDistSq = jittered;
      best = sp;
    }
  }
  return best;
}

function toRemoteSnapshot(p: PlayerSession): RemotePlayerSnapshot {
  return {
    id: p.id,
    uid: p.uid,
    callsign: p.callsign,
    photoURL: p.photoURL,
    isVerified: p.isVerified,
    hp: p.hp,
    alive: p.alive,
    kills: p.kills,
    deaths: p.deaths,
    headshots: p.headshots,
    pingMs: p.pingMs,
    spawnProtectUntil: p.spawnProtectUntil,
    ...p.pose,
  };
}

function buildScoreboard(room: DeathmatchRoom): ScoreboardEntry[] {
  const list = Array.from(room.players.values()).sort(
    (a, b) => b.kills - a.kills || a.deaths - b.deaths || b.headshots - a.headshots
  );
  return list.map((p, idx) => ({
    rank: idx + 1,
    id: p.id,
    uid: p.uid,
    callsign: p.callsign,
    photoURL: p.photoURL,
    isVerified: p.isVerified,
    kills: p.kills,
    deaths: p.deaths,
    headshots: p.headshots,
    pingMs: p.pingMs,
    alive: p.alive,
    weaponId: p.pose.weaponId,
  }));
}

function getRemainingSec(room: DeathmatchRoom, now = Date.now()): number {
  if (room.phase === 'ended') return 0;
  return Math.max(0, Math.ceil((room.endsAt - now) / 1000));
}

function sendJson(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(room: DeathmatchRoom, msg: ServerToClientMessage, exceptId?: string): void {
  const encoded = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (exceptId && p.id === exceptId) continue;
    if (p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(encoded);
    }
  }
}

function endMatch(room: DeathmatchRoom, reason: 'kill_limit' | 'time_limit'): void {
  if (room.phase === 'ended') return;
  room.phase = 'ended';
  const scoreboard = buildScoreboard(room);
  const podium: PodiumEntry[] = scoreboard.map((entry) => ({
    place: entry.rank,
    id: entry.id,
    uid: entry.uid,
    callsign: entry.callsign,
    photoURL: entry.photoURL,
    isVerified: entry.isVerified,
    kills: entry.kills,
    deaths: entry.deaths,
    headshots: entry.headshots,
  }));

  const summary: MatchEndSummary = {
    matchId: room.matchId,
    reason,
    killLimit: room.killLimit,
    podium,
    nextMatchInSec: INTERMISSION_SEC,
  };
  room.endedSummary = summary;

  for (const p of room.players.values()) {
    if (p.respawnTimer) {
      clearTimeout(p.respawnTimer);
      p.respawnTimer = null;
    }
  }

  broadcastRoom(room, {
    t: 'match_ended',
    summary,
    scoreboard,
  });

  if (room.intermissionTimer) {
    clearTimeout(room.intermissionTimer);
  }
  room.intermissionTimer = setTimeout(() => {
    restartMatch(room);
  }, INTERMISSION_SEC * 1000);
}

function restartMatch(room: DeathmatchRoom): void {
  room.intermissionTimer = null;
  if (room.players.size === 0) {
    rooms.delete(room.id);
    return;
  }

  const now = Date.now();
  room.matchId = randomUUID();
  room.phase = 'active';
  room.startedAt = now;
  room.endsAt = now + room.matchDurationSec * 1000;
  room.endedSummary = null;

  for (const p of room.players.values()) {
    if (p.respawnTimer) {
      clearTimeout(p.respawnTimer);
      p.respawnTimer = null;
    }
    p.kills = 0;
    p.deaths = 0;
    p.headshots = 0;
    p.hp = 100;
    p.alive = true;
    p.lifeSeq += 1;
    p.spawnProtectUntil = now + SPAWN_PROTECT_MS;
    const sp = pickBestSpawn(room, p.id);
    p.pose = createInitialPose(sp, p.pose.weaponId, p.pose.tacticalDevice);
  }

  const scoreboard = buildScoreboard(room);
  for (const p of room.players.values()) {
    sendJson(p.ws, {
      t: 'match_started',
      matchId: room.matchId,
      remainingSec: room.matchDurationSec,
      killLimit: room.killLimit,
      lifeSeq: p.lifeSeq,
      spawn: { x: p.pose.x, y: p.pose.y, z: p.pose.z, yaw: p.pose.yaw },
      scoreboard,
    });
  }
  room.dirty = true;
}

function scheduleRespawn(room: DeathmatchRoom, victim: PlayerSession): void {
  if (victim.respawnTimer) {
    clearTimeout(victim.respawnTimer);
  }
  victim.respawnTimer = setTimeout(() => {
    victim.respawnTimer = null;
    if (room.phase !== 'active' || !room.players.has(victim.id)) return;
    const sp = pickBestSpawn(room, victim.id);
    victim.hp = 100;
    victim.alive = true;
    victim.lifeSeq += 1;
    victim.spawnProtectUntil = Date.now() + SPAWN_PROTECT_MS;
    victim.pose = createInitialPose(sp, victim.pose.weaponId, victim.pose.tacticalDevice);

    broadcastRoom(room, {
      t: 'respawn',
      playerId: victim.id,
      lifeSeq: victim.lifeSeq,
      spawn: sp,
      hp: 100,
      weaponId: victim.pose.weaponId,
    });
    room.dirty = true;
  }, RESPAWN_DELAY_MS);
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms', (_req, res) => {
    const now = Date.now();
    const activeRooms: RoomStatusInfo[] = [];
    for (const room of rooms.values()) {
      const sb = buildScoreboard(room);
      activeRooms.push({
        roomId: room.id,
        mapId: room.mapId,
        players: room.players.size,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        phase: room.phase,
        remainingSec: getRemainingSec(room, now),
        killLimit: room.killLimit,
        leaderCallsign: sb[0]?.callsign ?? null,
        leaderKills: sb[0]?.kills ?? 0,
      });
    }
    if (!rooms.has(FAVELA_ROOM_ID)) {
      activeRooms.unshift({
        roomId: FAVELA_ROOM_ID,
        mapId: 'favela',
        players: 0,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        phase: 'active',
        remainingSec: MATCH_DURATION_SEC,
        killLimit: KILL_LIMIT,
        leaderCallsign: null,
        leaderKills: 0,
      });
    }
    if (!rooms.has(DEFAULT_ROOM_ID)) {
      activeRooms.unshift({
        roomId: DEFAULT_ROOM_ID,
        mapId: 'trenches',
        players: 0,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        phase: 'active',
        remainingSec: MATCH_DURATION_SEC,
        killLimit: KILL_LIMIT,
        leaderCallsign: null,
        leaderKills: 0,
      });
    }
    res.json({ rooms: activeRooms });
  });

  const server = http.createServer(app);
  server.on('connection', (socket) => {
    socket.setNoDelay(true);
  });

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    perMessageDeflate: false,
  });

  wss.on('connection', (ws, req) => {
    const rawSocket = req.socket;
    if (rawSocket && typeof rawSocket.setNoDelay === 'function') {
      rawSocket.setNoDelay(true);
    }

    let currentSession: PlayerSession | null = null;

    ws.on('message', (rawData) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(rawData.toString()) as ClientToServerMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg.t !== 'string') return;

      if (msg.t === 'ping') {
        sendJson(ws, { t: 'pong', ts: msg.ts });
        if (currentSession && typeof msg.ts === 'number') {
          // Ping RTT is calculated on client; optionally accept reported RTT on state or measure separately
        }
        return;
      }

      if (msg.t === 'join') {
        if (currentSession) return;
        const mapId = sanitizeMapId(msg.mapId, typeof msg.roomId === 'string' ? msg.roomId : undefined);
        const roomId = sanitizeRoomId(msg.roomId, mapId);
        const room = getOrCreateRoom(roomId, mapId);
        if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
          ws.close(4001, 'Room full');
          return;
        }
        const playerId = randomUUID().slice(0, 12);
        const weaponId = sanitizeWeapon(msg.weaponId);
        const tacticalDevice = sanitizeTactical(msg.tacticalDevice);
        const spawn = pickBestSpawn(room);
        const now = Date.now();
        const uid =
          typeof msg.uid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.uid) ? msg.uid : null;
        const photoURL =
          typeof msg.photoURL === 'string' && msg.photoURL.startsWith('https://')
            ? msg.photoURL.slice(0, 512)
            : null;

        const session: PlayerSession = {
          id: playerId,
          ws,
          roomId,
          uid,
          callsign: sanitizeCallsign(msg.callsign),
          photoURL,
          isVerified: Boolean(uid),
          hp: 100,
          alive: room.phase === 'active',
          kills: 0,
          deaths: 0,
          headshots: 0,
          pingMs: 0,
          spawnProtectUntil: now + SPAWN_PROTECT_MS,
          lastShotAt: 0,
          respawnTimer: null,
          lifeSeq: 1,
          pose: createInitialPose(spawn, weaponId, tacticalDevice),
        };
        currentSession = session;
        room.players.set(playerId, session);
        room.dirty = true;

        const scoreboard = buildScoreboard(room);
        sendJson(ws, {
          t: 'welcome',
          playerId,
          lifeSeq: session.lifeSeq,
          roomId,
          mapId: room.mapId,
          killLimit: room.killLimit,
          matchDurationSec: room.matchDurationSec,
          spawn,
          match: {
            phase: room.phase,
            matchId: room.matchId,
            remainingSec: getRemainingSec(room, now),
            killLimit: room.killLimit,
            endedSummary: room.endedSummary,
          },
          players: Array.from(room.players.values()).map(toRemoteSnapshot),
          scoreboard,
        });

        broadcastRoom(
          room,
          {
            t: 'roster',
            scoreboard,
            remainingSec: getRemainingSec(room, now),
            phase: room.phase,
          },
          playerId
        );
        return;
      }

      if (!currentSession) return;
      const room = rooms.get(currentSession.roomId);
      if (!room) return;

      if (msg.t === 'update_profile') {
        currentSession.callsign = sanitizeCallsign(msg.callsign);
        currentSession.uid =
          typeof msg.uid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.uid) ? msg.uid : null;
        currentSession.photoURL =
          typeof msg.photoURL === 'string' && msg.photoURL.startsWith('https://')
            ? msg.photoURL.slice(0, 512)
            : null;
        currentSession.isVerified = Boolean(currentSession.uid);
        broadcastRoom(room, {
          t: 'roster',
          scoreboard: buildScoreboard(room),
          remainingSec: getRemainingSec(room),
          phase: room.phase,
        });
        room.dirty = true;
        return;
      }

      if (msg.t === 'state') {
        if (!currentSession.alive || room.phase !== 'active') return;
        if (typeof msg.lifeSeq === 'number' && msg.lifeSeq !== currentSession.lifeSeq) return;
        const s = msg.s;
        if (!s || typeof s !== 'object') return;
        const p = currentSession.pose;
        p.x = clampNum(s.x, -60, 60, p.x);
        p.y = clampNum(s.y, -10, 32, p.y);
        p.z = clampNum(s.z, -60, 65, p.z);
        p.yaw = clampNum(s.yaw, -1000, 1000, p.yaw);
        p.pitch = clampNum(s.pitch, -1.65, 1.65, p.pitch);
        p.freeAimYaw = clampNum(s.freeAimYaw, -0.8, 0.8, 0);
        p.freeAimPitch = clampNum(s.freeAimPitch, -0.8, 0.8, 0);
        p.fwdSpeed = clampNum(s.fwdSpeed, -14, 14, 0);
        p.strafeSpeed = clampNum(s.strafeSpeed, -14, 14, 0);
        p.speedMs = clampNum(s.speedMs, 0, 16, 0);
        p.stridePhase = clampNum(s.stridePhase, -1e6, 1e6, 0);
        p.crawlDirFwd = clampNum(s.crawlDirFwd, -1, 1, 0);
        p.crawlDirStrafe = clampNum(s.crawlDirStrafe, -1, 1, 0);
        p.isCrouching = Boolean(s.isCrouching);
        p.isProne = Boolean(s.isProne);
        p.isCrawling = Boolean(s.isCrawling);
        p.proneBlend = clampNum(s.proneBlend, 0, 1, 0);
        p.isSliding = Boolean(s.isSliding);
        p.isAirborne = Boolean(s.isAirborne);
        p.leanValue = clampNum(s.leanValue, -1.1, 1.1, 0);
        p.isAiming = Boolean(s.isAiming);
        p.flashlightOn = Boolean(s.flashlightOn);
        p.weaponId = sanitizeWeapon(s.weaponId);
        p.tacticalDevice = sanitizeTactical(s.tacticalDevice);
        p.isReloading = Boolean(s.isReloading);
        p.isInspecting = Boolean(s.isInspecting);
        p.isMagChecking = Boolean(s.isMagChecking);
        p.isSlidePulling = Boolean(s.isSlidePulling);
        p.reloadFrac = clampNum(s.reloadFrac, 0, 1, 0);
        p.slidePullFrac = clampNum(s.slidePullFrac, 0, 1, 0);
        if (typeof (s as unknown as { pingMs?: number }).pingMs === 'number') {
          currentSession.pingMs = clampNum(
            (s as unknown as { pingMs?: number }).pingMs,
            0,
            999,
            currentSession.pingMs
          );
        }
        room.dirty = true;
        return;
      }

      if (msg.t === 'fire') {
        if (room.phase !== 'active' || !currentSession.alive) return;
        const weaponId = sanitizeWeapon(msg.weaponId);
        const now = Date.now();
        const minInterval = WEAPON_MIN_INTERVAL_MS[weaponId];
        if (now - currentSession.lastShotAt < minInterval * 0.72) return;
        currentSession.lastShotAt = now;

        broadcastRoom(
          room,
          {
            t: 'fire',
            shooterId: currentSession.id,
            weaponId,
            ox: clampNum(msg.ox, -60, 60, currentSession.pose.x),
            oy: clampNum(msg.oy, -10, 32, currentSession.pose.y + 1.4),
            oz: clampNum(msg.oz, -60, 65, currentSession.pose.z),
            dx: clampNum(msg.dx, -1, 1, 0),
            dy: clampNum(msg.dy, -1, 1, 0),
            dz: clampNum(msg.dz, -1, 1, 1),
          },
          currentSession.id
        );
        return;
      }

      if (msg.t === 'hit') {
        if (room.phase !== 'active' || !currentSession.alive) return;
        if (typeof msg.targetId !== 'string' || msg.targetId === currentSession.id) return;
        const target = room.players.get(msg.targetId);
        if (!target || !target.alive) return;
        const now = Date.now();
        if (now < target.spawnProtectUntil) return;

        const weaponId = sanitizeWeapon(msg.weaponId);
        const hitZone = sanitizeHitZone(msg.hitZone);
        const maxDmg = WEAPON_MAX_DAMAGE[weaponId];
        const damage = Math.round(clampNum(msg.damage, 1, maxDmg, 25));

        const dist = Math.hypot(
          currentSession.pose.x - target.pose.x,
          currentSession.pose.z - target.pose.z
        );
        if (dist > 140) return;

        target.hp = Math.max(0, target.hp - damage);
        const headshot = Boolean(msg.headshot && hitZone === 'head');

        const isHelmet = Boolean(msg.isHelmet && hitZone === 'head');
        const ox = clampNum(msg.ox, -60, 60, currentSession.pose.x);
        const oy = clampNum(msg.oy, -10, 32, currentSession.pose.y + 1.4);
        const oz = clampNum(msg.oz, -60, 65, currentSession.pose.z);
        const hx = clampNum(msg.hx, -60, 60, target.pose.x);
        const hy = clampNum(msg.hy, -10, 32, target.pose.y + 1.1);
        const hz = clampNum(msg.hz, -60, 65, target.pose.z);

        broadcastRoom(room, {
          t: 'damaged',
          targetId: target.id,
          attackerId: currentSession.id,
          attackerCallsign: currentSession.callsign,
          hp: target.hp,
          damage,
          weaponId,
          hitZone,
          ox,
          oy,
          oz,
          hx,
          hy,
          hz,
          headshot,
          isHelmet,
        });

        if (target.hp <= 0) {
          target.alive = false;
          target.deaths += 1;
          currentSession.kills += 1;
          if (headshot) {
            currentSession.headshots += 1;
          }
          const scoreboard = buildScoreboard(room);
          const kill: KillFeedEvent = {
            id: randomUUID().slice(0, 8),
            killerId: currentSession.id,
            killerCallsign: currentSession.callsign,
            victimId: target.id,
            victimCallsign: target.callsign,
            weaponId,
            headshot,
            timestamp: now,
          };

          broadcastRoom(room, {
            t: 'killed',
            kill,
            scoreboard,
            hitZone,
            killerX: ox,
            killerZ: oz,
            hx,
            hy,
            hz,
          });
          room.dirty = true;

          if (currentSession.kills >= room.killLimit) {
            endMatch(room, 'kill_limit');
          } else {
            scheduleRespawn(room, target);
          }
        }
      }
    });

    ws.on('close', () => {
      if (!currentSession) return;
      const room = rooms.get(currentSession.roomId);
      if (currentSession.respawnTimer) {
        clearTimeout(currentSession.respawnTimer);
        currentSession.respawnTimer = null;
      }
      if (room) {
        room.players.delete(currentSession.id);
        room.dirty = true;
        if (room.players.size === 0) {
          if (room.intermissionTimer) {
            clearTimeout(room.intermissionTimer);
            room.intermissionTimer = null;
          }
          rooms.delete(room.id);
        } else {
          broadcastRoom(room, {
            t: 'roster',
            scoreboard: buildScoreboard(room),
            remainingSec: getRemainingSec(room),
            phase: room.phase,
          });
        }
      }
      currentSession = null;
    });
  });

  // Authoritative 30Hz snapshot loop + match timer enforcement
  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.players.size === 0) continue;

      if (room.phase === 'active') {
        const remainingSec = getRemainingSec(room, now);
        if (remainingSec <= 0) {
          endMatch(room, 'time_limit');
          continue;
        }
      }

      if (room.dirty || now % 200 < SNAPSHOT_INTERVAL_MS) {
        room.dirty = false;
        const players = Array.from(room.players.values()).map(toRemoteSnapshot);
        broadcastRoom(room, {
          t: 'snap',
          ts: now,
          remainingSec: getRemainingSec(room, now),
          phase: room.phase,
          players,
        });
      }
    }
  }, SNAPSHOT_INTERVAL_MS);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output missing. Run npm run build.');
      }
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`[BODYCAM MP] Server listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
