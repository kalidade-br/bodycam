import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type { WeaponId } from '../types/bodycam';

export interface PlayerCareerProfile {
  uid: string;
  callsign: string;
  photoURL?: string;
  isPublic: boolean;
  kills: number;
  deaths: number;
  headshots: number;
  wins: number;
  podiums: number;
  matchesPlayed: number;
  lastWeapon?: WeaponId;
}

export function sanitizeCallsign(raw: string, fallback = 'SWAT-OP'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-. ]/g, '').trim().slice(0, 20);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(preferredCallsign?: string): Promise<{
  user: User;
  profile: PlayerCareerProfile | null;
}> {
  const result = await signInWithPopup(auth, googleProvider);
  const profile = await ensureUserProfile(result.user, preferredCallsign);
  return { user: result.user, profile };
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserProfile(
  user: User,
  preferredCallsign?: string
): Promise<PlayerCareerProfile | null> {
  if (!user.uid) return null;

  const displayName = (user.displayName || 'SWAT Operator').trim().slice(0, 40);
  const callsign = sanitizeCallsign(preferredCallsign || displayName, 'SWAT-OP');

  const userDocPath = `users/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const existingPrivate = await getDoc(userRef);
    if (!existingPrivate.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        ...(user.email ? { email: user.email.slice(0, 160) } : {}),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        ...(user.email ? { email: user.email.slice(0, 160) } : {}),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userDocPath);
  }

  const profileDocPath = `playerProfiles/${user.uid}`;
  try {
    const profileRef = doc(db, 'playerProfiles', user.uid);
    const existingPublic = await getDoc(profileRef);
    if (!existingPublic.exists()) {
      const initialData: Record<string, unknown> = {
        uid: user.uid,
        callsign,
        isPublic: true,
        kills: 0,
        deaths: 0,
        headshots: 0,
        wins: 0,
        podiums: 0,
        matchesPlayed: 0,
        lastWeapon: 'ak',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL) {
        initialData.photoURL = user.photoURL.slice(0, 512);
      }
      await setDoc(profileRef, initialData);
      return {
        uid: user.uid,
        callsign,
        photoURL: user.photoURL ?? undefined,
        isPublic: true,
        kills: 0,
        deaths: 0,
        headshots: 0,
        wins: 0,
        podiums: 0,
        matchesPlayed: 0,
        lastWeapon: 'ak',
      };
    }

    const data = existingPublic.data();
    return {
      uid: user.uid,
      callsign: typeof data.callsign === 'string' ? data.callsign : callsign,
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : user.photoURL ?? undefined,
      isPublic: true,
      kills: Number(data.kills ?? 0),
      deaths: Number(data.deaths ?? 0),
      headshots: Number(data.headshots ?? 0),
      wins: Number(data.wins ?? 0),
      podiums: Number(data.podiums ?? 0),
      matchesPlayed: Number(data.matchesPlayed ?? 0),
      lastWeapon: (data.lastWeapon as WeaponId) || 'ak',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, profileDocPath);
  }
}

export async function updateCallsignInProfile(uid: string, nextCallsign: string): Promise<void> {
  const clean = sanitizeCallsign(nextCallsign);
  const path = `playerProfiles/${uid}`;
  try {
    await updateDoc(doc(db, 'playerProfiles', uid), {
      callsign: clean,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchPlayerProfile(uid: string): Promise<PlayerCareerProfile | null> {
  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;
  const path = `playerProfiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'playerProfiles', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || uid),
      callsign: String(data.callsign || 'SWAT-OP'),
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
      isPublic: Boolean(data.isPublic),
      kills: Number(data.kills ?? 0),
      deaths: Number(data.deaths ?? 0),
      headshots: Number(data.headshots ?? 0),
      wins: Number(data.wins ?? 0),
      podiums: Number(data.podiums ?? 0),
      matchesPlayed: Number(data.matchesPlayed ?? 0),
      lastWeapon: (data.lastWeapon as WeaponId) || 'ak',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchTopLeaderboard(maxResults = 15): Promise<PlayerCareerProfile[]> {
  const path = 'playerProfiles';
  try {
    const q = query(
      collection(db, path),
      where('isPublic', '==', true),
      limit(Math.max(1, Math.min(50, maxResults * 2)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          uid: String(data.uid || d.id),
          callsign: String(data.callsign || 'SWAT-OP'),
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          isPublic: true,
          kills: Number(data.kills ?? 0),
          deaths: Number(data.deaths ?? 0),
          headshots: Number(data.headshots ?? 0),
          wins: Number(data.wins ?? 0),
          podiums: Number(data.podiums ?? 0),
          matchesPlayed: Number(data.matchesPlayed ?? 0),
          lastWeapon: (data.lastWeapon as WeaponId) || 'ak',
        };
      })
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
      .slice(0, maxResults);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordMatchStatsToProfile(params: {
  uid: string;
  callsign: string;
  kills: number;
  deaths: number;
  headshots: number;
  rank: number;
  lastWeapon: WeaponId;
}): Promise<PlayerCareerProfile | null> {
  const { uid, callsign, kills, deaths, headshots, rank, lastWeapon } = params;
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return null;

  const safeKills = Math.max(0, Math.floor(kills));
  const safeDeaths = Math.max(0, Math.floor(deaths));
  const safeHeadshots = Math.max(0, Math.min(safeKills, Math.floor(headshots)));
  const winInc = rank === 1 ? 1 : 0;
  const podiumInc = rank >= 1 && rank <= 3 ? 1 : 0;
  const path = `playerProfiles/${uid}`;

  try {
    await updateDoc(doc(db, 'playerProfiles', uid), {
      callsign: sanitizeCallsign(callsign),
      kills: increment(safeKills),
      deaths: increment(safeDeaths),
      headshots: increment(safeHeadshots),
      wins: increment(winInc),
      podiums: increment(podiumInc),
      matchesPlayed: increment(1),
      lastWeapon,
      updatedAt: serverTimestamp(),
    });
    return await fetchPlayerProfile(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
