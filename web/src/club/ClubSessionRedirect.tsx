/**
 * `/c/:clubId/session/:year/:sessionId` (plan §21 B14.6): makes `clubId` the
 * current club, then shows the session at its ordinary address.
 *
 * Switching club remounts everything below `ClubProvider`, this route
 * included; on that second pass the club is already current and the
 * redirect happens. A club the person does not belong to goes home.
 */
import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useClubs } from './useClub';

export function ClubSessionRedirect() {
  const { clubId, year, sessionId } = useParams();
  const { clubs, currentClubId, selectClub } = useClubs();
  const isMine = !!clubId && clubs.some((c) => c.id === clubId);
  const needsSwitch = isMine && clubId !== currentClubId;

  useEffect(() => {
    if (needsSwitch && clubId) selectClub(clubId);
  }, [needsSwitch, clubId, selectClub]);

  if (!isMine) return <Navigate to="/" replace />;
  if (needsSwitch) return <p>Loading…</p>;
  return <Navigate to={`/session/${year}/${sessionId}`} replace />;
}
