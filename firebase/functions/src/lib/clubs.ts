/**
 * Club resolution (plan §21 B14). Everything a club owns is addressed through
 * a `ClubPaths` (`clubPaths(clubId)`, `@obc/shared`); this module is where the
 * server decides WHICH club a request, a scheduled job or a person-level
 * lookup is about.
 *
 * The registry of clubs is the `clubs` collection: a club exists when
 * `clubs/{clubId}` does, and takes part when its `status` is `'active'`.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  DEFAULT_CLUB_ID,
  NZ_TIME_ZONE,
  PRODUCT_NAME,
  clubPaths,
  paths,
  type Club,
  type ClubId,
  type ClubPaths,
  type Member,
  type UserDoc,
} from '@obc/shared';
import { db } from './admin.js';

/**
 * How long a club record is trusted without re-reading it. Clubs are created
 * and suspended rarely, and every callable and every sign-in asks which exist,
 * so a short cache saves a read per request. Disabled against the emulator,
 * where tests create a club and use it in the next statement.
 */
const CLUB_CACHE_MS = process.env.FIRESTORE_EMULATOR_HOST ? 0 : 60_000;

let clubsCache: { at: number; clubs: Club[] } | undefined;

/** Every club record — the registry is the `clubs` collection itself. */
async function loadClubs(): Promise<Club[]> {
  const now = Date.now();
  if (clubsCache && now - clubsCache.at < CLUB_CACHE_MS) return clubsCache.clubs;
  const snap = await db.collection(paths.clubs()).get();
  const clubs = snap.docs.map((d) => ({ ...(d.data() as Club), id: d.id }));
  clubsCache = { at: now, clubs };
  return clubs;
}

/** The ids of every club with `status: 'active'`. */
async function activeClubIds(): Promise<ClubId[]> {
  return (await loadClubs()).filter((c) => c.status === 'active').map((c) => c.id);
}

/**
 * The active club a sign-in page should name: the one with this id, else the
 * one that lists this host among its own addresses. `undefined` when neither
 * matches, or the club is suspended.
 */
export async function frontDoorClub(by: { clubId?: ClubId; host?: string }): Promise<Club | undefined> {
  const active = (await loadClubs()).filter((c) => c.status === 'active');
  if (by.clubId) {
    const named = active.find((c) => c.id === by.clubId);
    if (named) return named;
  }
  return by.host ? active.find((c) => c.hostnames?.includes(by.host!)) : undefined;
}

/** The club, other than `exceptClubId`, that already claims one of these hosts. */
export async function clubClaimingHost(hosts: readonly string[], exceptClubId: ClubId): Promise<Club | undefined> {
  clubsCache = undefined; // a claim made a moment ago must be seen
  return (await loadClubs()).find((c) => c.id !== exceptClubId && c.hostnames?.some((h) => hosts.includes(h)));
}

/**
 * A club's own record — for its name in anything a person reads (emails,
 * notifications, the calendar feed). Never spell a club's name in code.
 */
export async function clubRecord(club: ClubPaths | ClubId): Promise<Club> {
  const clubId = typeof club === 'string' ? club : club.clubId;
  const cached = (await loadClubs()).find((c) => c.id === clubId);
  if (cached) return cached;
  // Not cached as a miss: a club created a moment ago must be usable at once.
  const fresh = (await db.doc(paths.club(clubId)).get()).data() as Club | undefined;
  if (!fresh) throw new HttpsError('not-found', 'Unknown club.');
  clubsCache = undefined;
  return { ...fresh, id: clubId };
}

/**
 * Where a club's sessions are, for a calendar event: its name, followed by
 * its address when it has given one.
 */
export async function clubLocation(club: ClubPaths | ClubId): Promise<string> {
  const record = await clubRecord(club);
  return record.address ? `${record.name}, ${record.address}` : record.name;
}

/** A club's name, as its members know it. */
export async function clubName(club: ClubPaths | ClubId): Promise<string> {
  return (await clubRecord(club)).name;
}

/**
 * What to call "us" in something addressed to a PERSON rather than sent on
 * behalf of one club (the sign-in code, the daily digest, a password notice):
 * their club's name when they are active in exactly one, otherwise the
 * product's name. Says nothing about which clubs a multi-club person is in.
 */
export async function brandNameForClubs(clubIds: ClubId[]): Promise<string> {
  if (clubIds.length !== 1) return PRODUCT_NAME;
  try {
    return await clubName(clubIds[0]!);
  } catch {
    return PRODUCT_NAME;
  }
}

/** `brandNameForClubs` for a person, from `users/{uid}.clubIds`. */
export async function brandNameFor(uid: string): Promise<string> {
  const user = (await db.doc(paths.user(uid)).get()).data() as UserDoc | undefined;
  return brandNameForClubs(user?.clubIds ?? []);
}

/**
 * The orewa club's contact address before `Club.contactEmail` existed: an
 * environment setting with a built-in default. Used only for the original
 * club, and only until its record carries `contactEmail`.
 */
const LEGACY_DEFAULT_CLUB_CONTACT_EMAIL = process.env.CLUB_CONTACT_EMAIL || 'info@orewabridgeclub.org.nz';

/** Where a club's visitors write to have their details removed, if the club has said. */
export function clubContactEmail(club: Club): string | undefined {
  if (club.contactEmail) return club.contactEmail;
  return club.id === DEFAULT_CLUB_ID ? LEGACY_DEFAULT_CLUB_CONTACT_EMAIL : undefined;
}

/**
 * The address to give someone for a club's own sign-in page, without a
 * scheme, to be typed by hand (emails never carry links): the club's own
 * web address when it has one, otherwise the site's address followed by
 * `/c/{clubId}`. `undefined` when neither is configured.
 */
export function clubWebAddress(club: Club): string | undefined {
  const own = club.hostnames?.[0];
  if (own) return own;
  const site = (process.env.WEB_APP_BASE_URL ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return site ? `${site}/c/${club.id}` : undefined;
}

/**
 * The club a club-scoped callable acts in: its input's `clubId` (required by
 * every club-scoped schema since stage 1c).
 *
 * Only a club that exists and is active may be named. An unknown or suspended
 * club is refused here, before the handler reads or writes anything.
 */
export async function clubOf(input: { clubId: ClubId }): Promise<ClubPaths> {
  const { clubId } = input;
  if (!(await activeClubIds()).includes(clubId)) {
    // Not cached as a miss: a club created a moment ago must be usable at once.
    const club = (await db.doc(paths.club(clubId)).get()).data() as Club | undefined;
    if (!club) throw new HttpsError('not-found', 'Unknown club.');
    if (club.status !== 'active') throw new HttpsError('failed-precondition', 'This club is not available.');
    clubsCache = undefined;
  }
  return clubPaths(clubId);
}

/** Forget the cached list of clubs — call after creating a club or changing a club's status. */
export function forgetClubCache(): void {
  clubsCache = undefined;
}

/** Every active club, for jobs that sweep all of them (reminders, digests, purge, integrity). */
export async function allClubs(): Promise<ClubPaths[]> {
  return (await activeClubIds()).map((id) => clubPaths(id));
}

/** The clubs a person may belong to — the candidates for a membership lookup by uid. */
export async function clubsOfPerson(_uid: string): Promise<ClubPaths[]> {
  return allClubs();
}

/** One club's membership record for a person, with the club it came from. */
export interface Membership {
  cp: ClubPaths;
  member: Member;
}

/** Every membership a person holds, active or not. */
export async function membershipsOf(uid: string): Promise<Membership[]> {
  const out: Membership[] = [];
  for (const cp of await clubsOfPerson(uid)) {
    const member = (await db.doc(cp.member(uid)).get()).data() as Member | undefined;
    if (member) out.push({ cp, member });
  }
  return out;
}

/** Only the ACTIVE memberships a person holds. Sign-in requires at least one. */
export async function activeMembershipsOf(uid: string): Promise<Membership[]> {
  return (await membershipsOf(uid)).filter((m) => m.member.active === true);
}

/**
 * Every person with an active membership somewhere, each listed once — for
 * jobs that are about people rather than clubs (the daily digest).
 */
export async function activePersonIds(): Promise<string[]> {
  const ids = new Set<string>();
  for (const cp of await allClubs()) {
    const snap = await db.collection(cp.members()).where('active', '==', true).get();
    for (const doc of snap.docs) ids.add(doc.id);
  }
  return [...ids];
}

/**
 * The write that keeps `users/{uid}.clubIds` in step with a membership's
 * `active` flag (see `UserDoc`). A merge with `arrayUnion`/`arrayRemove`, so
 * it needs no prior read and is safe to queue in a batch or run inside a
 * transaction alongside the membership write it mirrors.
 *
 * EVERY code path that creates a membership or changes its `active` flag
 * must also write this — the rules gate notifications and `userPrivate` on
 * `clubIds` being non-empty.
 */
export function userClubsWrite(
  uid: string,
  clubId: ClubId,
  active: boolean,
): { path: string; data: FirebaseFirestore.DocumentData } {
  return {
    path: paths.user(uid),
    data: {
      id: uid,
      clubIds: active ? FieldValue.arrayUnion(clubId) : FieldValue.arrayRemove(clubId),
      updatedAt: new Date().toISOString(),
    },
  };
}

/** `userClubsWrite`, applied immediately. */
export async function setUserClubActive(uid: string, clubId: ClubId, active: boolean): Promise<void> {
  const w = userClubsWrite(uid, clubId, active);
  await db.doc(w.path).set(w.data, { merge: true });
}

/**
 * Whether the person is still an active member of some club other than
 * `exceptClubId` — asked when one membership is being deactivated, to decide
 * whether the Auth account itself should be disabled (plan §21 B14.3: only
 * when no active membership remains anywhere).
 */
export async function hasOtherActiveMembership(uid: string, exceptClubId: ClubId): Promise<boolean> {
  return (await activeMembershipsOf(uid)).some((m) => m.cp.clubId !== exceptClubId);
}

/** The record for the one club that exists, as the seed and the stage-1b migration write it. */
export function defaultClubRecord(now: string): Club {
  return {
    id: DEFAULT_CLUB_ID,
    name: 'Orewa Bridge Club',
    shortName: 'Orewa',
    timezone: NZ_TIME_ZONE,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}
