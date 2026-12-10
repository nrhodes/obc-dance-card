/**
 * Which club's name the sign-in page shows (plan §21 B14.9), before anyone
 * is signed in. In order:
 *
 *  1. the club whose own sign-in page this is (`/c/{clubId}`);
 *  2. the club whose own web address the person arrived at;
 *  3. the club last used on this device.
 *
 * 1 and 2 are answered by the server (`clubFrontDoor`), which knows club
 * names without a sign-in. 3 is remembered locally, and is also what shows
 * at once while the server is being asked. None of it grants anything.
 */
import type { ClubFrontDoor } from '@obc/shared';

const REMEMBERED_KEY = 'obc:frontDoor';

function isFrontDoor(value: unknown): value is ClubFrontDoor {
  const v = value as Partial<ClubFrontDoor> | null;
  return !!v && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.shortName === 'string';
}

/** The club last shown or used on this device, if any. */
export function rememberedFrontDoor(): ClubFrontDoor | null {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(REMEMBERED_KEY) ?? 'null');
    return isFrontDoor(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function rememberFrontDoor(club: ClubFrontDoor): void {
  try {
    window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify(club));
  } catch {
    // Storage unavailable (private mode): the name just is not remembered.
  }
}
