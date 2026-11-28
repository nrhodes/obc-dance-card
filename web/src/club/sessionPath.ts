/**
 * Where a session's page is (plan §21 B14.6). The session page shows the
 * current club, so a session at another club is reached through
 * `/c/{clubId}/…`, which switches club first (`ClubSessionRedirect`). A
 * session at the current club keeps the plain address, so nothing changes
 * for a one-club person.
 */
import type { ClubId } from '@obc/shared';

export function sessionPath(clubId: ClubId, currentClubId: ClubId, year: number, sessionId: string): string {
  const plain = `/session/${year}/${sessionId}`;
  return clubId === currentClubId ? plain : `/c/${clubId}${plain}`;
}
