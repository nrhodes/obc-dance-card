/**
 * Shared "my invites" subscription (plan Phase 3b task): incoming pending
 * invites (for the nav badge and the Invites screen), outgoing pending
 * invites, and the last 10 resolved invites in either direction. Mounted
 * once inside the member-only route tree so the nav badge and `/invites`
 * screen share one set of listeners — mirrors `ProgrammeContext`'s split.
 *
 * The top-level lists are the CURRENT club's, which is what a session page
 * wants. `all` covers every club the person belongs to (plan §21 B14.6),
 * for the Invites screen and its badge. "Clubs shown" does not apply to it:
 * an invitation from a club someone rarely plays at is the one they would
 * otherwise miss (Neil, 2026-11-29).
 */
import { createContext } from 'react';
import type { ClubId, Invite } from '@obc/shared';

/** An invite and the club it belongs to; invite ids are only unique within a club. */
export interface ClubInvite {
  clubId: ClubId;
  invite: Invite;
}

export interface InvitesContextValue {
  incoming: Invite[];
  outgoing: Invite[];
  /** Last 10 resolved (accepted/declined/expired/cancelled) invites in either direction, newest first. */
  resolved: Invite[];
  /** The same three lists across all the person's clubs, newest first. */
  all: { incoming: ClubInvite[]; outgoing: ClubInvite[]; resolved: ClubInvite[] };
  loading: boolean;
  /** Set when a live subscription failed (e.g. a rules denial) — never conflated with "no invites". */
  error: { code: string } | null;
}

export const InvitesContext = createContext<InvitesContextValue | undefined>(undefined);
