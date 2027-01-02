/**
 * The signed-in member's pending invite (if any) for one session. `useInvites`
 * already scopes `incoming`/`outgoing` to the current user and to pending
 * status, so this just narrows to the session. Kept pure for unit testing.
 */
import type { Entry, Invite } from '@obc/shared';

export function findPendingInvite(invites: Invite[], sessionId: string): Invite | null {
  return invites.find((i) => i.status === 'pending' && i.sessionIds.includes(sessionId)) ?? null;
}

/**
 * True while a booking made with someone before they joined is waiting for
 * them to confirm it (plan §21 B15.1): they are a member now and have been
 * asked (a pending invite carrying `replacesVisitorId`), but until they
 * answer the booking is still recorded against the visitor. `outgoing` is
 * the signed-in member's own pending invites for the entry's club.
 */
export function awaitsJoinerConfirmation(outgoing: Invite[], entry: Entry): boolean {
  const partner = entry.partner;
  if (entry.status !== 'confirmed' || partner?.kind !== 'visitor') return false;
  return outgoing.some(
    (i) =>
      i.status === 'pending' &&
      i.fromMemberId === entry.memberId &&
      i.replacesVisitorId === partner.visitorId &&
      i.sessionIds.includes(entry.sessionId),
  );
}
