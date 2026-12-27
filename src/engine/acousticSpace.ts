import { Vector3 } from '@babylonjs/core';
import type { AcousticProfile } from '../audio/proceduralAudio';
import type { TrenchWorld } from './trenchWorld';

const MAX_ROOF_DIST = 6.8;
const MAX_WALL_DIST = 11.5;

const DIRS_8: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [1, 0],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [0, -1],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, Math.SQRT1_2],
];

const DIRS_4: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

const _origin = new Vector3();
const _dir = new Vector3();
const _up = new Vector3(0, 1, 0);

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function createDefaultAcousticProfile(): AcousticProfile {
  return {
    roofCover: 0,
    wallEnclosure: 0,
    trenchDepth: 0,
    tunnelAmount: 0,
    tightness: 0,
    nearestWallDist: MAX_WALL_DIST,
    avgWallDist: MAX_WALL_DIST,
    openness: 1,
    enclosedness: 0,
    trenchEcho: 0,
    overhang: 0,
    roofDist: MAX_ROOF_DIST,
  };
}

/**
 * Probes the real 3D geometry around a listener or weapon muzzle using fast
 * spatial-hash raycasts to classify open field, open-sky trench/corridor,
 * semi-covered overhang/bay, or fully enclosed bunker/tunnel.
 */
export function probeAcousticSpace(
  pos: { x: number; y: number; z: number },
  world: TrenchWorld,
  tunnelAmount: number,
  trenchDepth: number,
  detail: 'full' | 'fast' = 'full',
  out?: AcousticProfile
): AcousticProfile {
  const result = out ?? createDefaultAcousticProfile();
  const tun = clamp01(tunnelAmount);
  const dep = clamp01(trenchDepth);

  _origin.set(pos.x, pos.y, pos.z);

  // Overhead check: detects tunnel ceiling, firing-bay roof, or open sky
  const roofHit = world.raycast(_origin, _up, MAX_ROOF_DIST);
  const rawRoofDist = roofHit !== null ? Math.max(0.5, roofHit) : MAX_ROOF_DIST;
  const geomRoofCover = roofHit !== null ? clamp01(1 - (rawRoofDist - 1.35) / 5.15) : 0;
  const roofCover = Math.max(geomRoofCover, tun * 0.96);

  // Horizontal surround check: detects walls enclosing sound on each side
  const dirs = detail === 'full' ? DIRS_8 : DIRS_4;
  let encSum = 0;
  let distSum = 0;
  let nearDist = MAX_WALL_DIST;
  let hitCount = 0;

  // Cast slightly above current muzzle/head reference inside trenches so dirt banks catch properly
  for (let i = 0; i < dirs.length; i++) {
    const [dx, dz] = dirs[i];
    _dir.set(dx, 0.03, dz);
    const hit = world.raycast(_origin, _dir, MAX_WALL_DIST);
    if (hit !== null) {
      const d = Math.max(0.35, hit);
      hitCount++;
      if (d < nearDist) nearDist = d;
      distSum += d;
      encSum += clamp01(1 - (d - 0.75) / (MAX_WALL_DIST - 0.75));
    } else {
      distSum += MAX_WALL_DIST;
    }
  }

  const rawWallEnc = encSum / dirs.length;
  const hitFraction = hitCount / dirs.length;
  const avgWallDist = distSum / dirs.length;

  // Combine geometry walls with terrain trench depth and tunnel darkness
  const trenchWallBoost = dep * 0.52;
  const tunnelWallBoost = tun * 0.88;
  const wallEnclosure = clamp01(
    Math.max(rawWallEnc * 0.88 + hitFraction * 0.24, trenchWallBoost, tunnelWallBoost)
  );

  // How freely sound can escape out the sides (1 = open horizon, 0 = boxed in)
  const sideEscape = clamp01(1 - wallEnclosure);

  // Closed chamber (roof overhead + walls blocking MOST sides, e.g. bunker/tunnel/sealed room)
  const enclosedness = clamp01(
    Math.max(
      roofCover * Math.pow(wallEnclosure, 1.55) * 1.15,
      tun * 0.96
    )
  );

  // Semi-covered overhang (roof overhead, open front/sides, e.g. range firing bay or porch)
  const overhang = clamp01(roofCover * (1 - tun * 0.9) * (0.35 + sideEscape * 1.05));

  // Open-sky trench / narrow alley between walls (no roof, close side walls reflect sharply!)
  const trenchEcho = clamp01(
    Math.max(dep * (1 - roofCover * 0.65), (1 - roofCover * 0.75) * wallEnclosure * 0.95)
  );

  // Overall acoustic tightness: high when walls & ceiling are very close
  const distTightness = clamp01(1 - (avgWallDist - 1.2) / 9.2);
  const roofTightness = roofCover * clamp01(1 - (rawRoofDist - 1.4) / 4.2);
  const tightness = clamp01(Math.max(distTightness * 0.72 + roofTightness * 0.45, tun * 0.85));

  // Overall horizontal + vertical openness for outdoor sky echo
  const openness = clamp01(
    (1 - enclosedness * 0.92) * (0.35 + sideEscape * 0.65)
  );

  result.roofCover = roofCover;
  result.wallEnclosure = wallEnclosure;
  result.trenchDepth = dep;
  result.tunnelAmount = tun;
  result.tightness = tightness;
  result.nearestWallDist = nearDist;
  result.avgWallDist = avgWallDist;
  result.openness = openness;
  result.enclosedness = enclosedness;
  result.trenchEcho = trenchEcho;
  result.overhang = overhang;
  result.roofDist = rawRoofDist;
  return result;
}
