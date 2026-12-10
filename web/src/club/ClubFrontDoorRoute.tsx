/**
 * `/c/:clubId` (plan §21 B14.9): a club's own sign-in page, at an address of
 * its own that can be bookmarked and handed to its members. Signed out, it
 * is the sign-in page naming that club. Signed in, it makes that club the
 * current one (for a member of it) and goes home.
 */
import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { RedirectIfSignedIn } from '../components/RouteGuards';
import { SignInScreen } from '../screens/SignInScreen';
import { useClubs } from './useClub';

const CLUB_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Asks for the club and goes home. The choice is only honoured for a club
 * the person belongs to (`chooseClub`), so there is nothing to check here,
 * and it holds even if their club list has not loaded yet.
 */
function SwitchToClub({ clubId }: { clubId: string }) {
  const { selectClub } = useClubs();
  useEffect(() => selectClub(clubId), [clubId, selectClub]);
  return <Navigate to="/" replace />;
}

export function ClubFrontDoorRoute() {
  const { clubId } = useParams();
  if (!clubId || !CLUB_ID.test(clubId)) return <Navigate to="/signin" replace />;
  return (
    <RedirectIfSignedIn whenSignedIn={<SwitchToClub clubId={clubId} />}>
      <SignInScreen clubId={clubId} />
    </RedirectIfSignedIn>
  );
}
