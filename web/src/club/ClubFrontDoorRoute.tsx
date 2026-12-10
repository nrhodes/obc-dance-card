/**
 * `/c/:clubId` (plan §21 B14.9): a club's own link into the app. For someone
 * not signed in it makes the sign-in page name that club; for a member who
 * is signed in it makes that club the current one. Either way the person
 * ends up at the ordinary home address, which sends a signed-out visitor to
 * sign in. A club the person does not belong to changes nothing.
 */
import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { setLinkedClubId } from './frontDoor';
import { useClubs } from './useClub';

const CLUB_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function ClubFrontDoorRoute() {
  const { clubId } = useParams();
  const { clubs, currentClubId, selectClub } = useClubs();
  const valid = !!clubId && CLUB_ID.test(clubId);
  // Set while rendering: the sign-in page reads it as soon as it mounts.
  if (valid) setLinkedClubId(clubId);
  const needsSwitch = valid && clubId !== currentClubId && clubs.some((c) => c.id === clubId);

  useEffect(() => {
    if (needsSwitch && clubId) selectClub(clubId);
  }, [needsSwitch, clubId, selectClub]);

  if (needsSwitch) return <p>Loading…</p>;
  return <Navigate to="/" replace />;
}
