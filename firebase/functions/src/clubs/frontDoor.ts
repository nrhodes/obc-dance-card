/**
 * `clubFrontDoor` (plan §21 B14.9): which club's name the sign-in page
 * shows someone who is not signed in yet.
 *
 * Unauthenticated by design, like `requestLoginCode`: it runs before anyone
 * can sign in. It answers only with a club's public name, short name and
 * colour, for an active club, found by the id a link carried or by the host
 * the person arrived at. It grants nothing: membership still decides what a
 * signed-in person can see. Answers come from the in-memory club list, so a
 * page load costs no Firestore read beyond that list's periodic refresh.
 */
import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { ClubFrontDoorInputSchema, type ClubFrontDoorInput, type ClubFrontDoorResult } from '@obc/shared';
import { frontDoorClub } from '../lib/clubs.js';
import { callableOptions } from '../lib/callable.js';
import { parseInput } from '../lib/parseInput.js';

export async function clubFrontDoorHandler(req: CallableRequest<ClubFrontDoorInput>): Promise<ClubFrontDoorResult> {
  const input = parseInput(ClubFrontDoorInputSchema, req.data);
  const club = await frontDoorClub(input);
  if (!club) return { club: null };
  return {
    club: { id: club.id, name: club.name, shortName: club.shortName, ...(club.colour ? { colour: club.colour } : {}) },
  };
}

export const clubFrontDoor = onCall(callableOptions, clubFrontDoorHandler);
