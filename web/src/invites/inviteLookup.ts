/** What it takes to describe one club's invites: its names, programme and teams (plan §21 B14.6). */
import type { Series, Session } from '@obc/shared';

export interface InviteLookup {
  nameOf: (memberId: string) => string;
  sessions: Session[];
  series: Array<Series & { year: number }>;
  teamName: (teamId: string) => string | undefined;
}

/** Stands in until a club's lookup has loaded. */
export const PENDING_LOOKUP: InviteLookup = {
  nameOf: () => '…',
  sessions: [],
  series: [],
  teamName: () => undefined,
};

