/**
 * Invites across clubs (plan §21 B14.6): the provider reads every club the
 * person belongs to, hidden from "Clubs shown" or not, and offers them as
 * one list; the top-level lists stay the current club's. While an admin is
 * acting on behalf of a member, only the current club is read.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvitesProvider } from './InvitesProvider';
import { useInvites } from './useInvites';

vi.mock('../firebase', () => ({ db: {} }));

let actingAs: string | undefined;
vi.mock('../admin/useEffectiveMember', () => ({
  useEffectiveMember: () => ({ effectiveMemberId: 'member-a', onBehalfOfMemberId: actingAs, actingAsName: null }),
}));

vi.mock('../club/useClub', async () => {
  const { clubPaths } = await import('@obc/shared');
  const cp = clubPaths('orewa');
  return {
    useClub: () => cp,
    useClubs: () => ({
      clubs: [
        { id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' },
        { id: 'testclub', name: 'TestClub', shortName: 'Test' },
      ],
      currentClubId: 'orewa',
      // TestClub is hidden from My card and Calendar; its invites still count.
      shownClubIds: ['orewa'],
    }),
  };
});

const subscribedPaths = new Set<string>();

vi.mock('firebase/firestore', () => {
  type Q = { path: string; filters: Array<[string, string, unknown]> };
  return {
    collection: (_db: unknown, path: string): Q => ({ path, filters: [] }),
    query: (base: Q, ...parts: Array<[string, string, unknown] | null>): Q => ({
      path: base.path,
      filters: parts.filter((p): p is [string, string, unknown] => Array.isArray(p)),
    }),
    where: (field: string, op: string, value: unknown) => [field, op, value],
    orderBy: () => null,
    limit: () => null,
    onSnapshot: (q: Q, onNext: (snap: { docs: Array<{ data: () => unknown }> }) => void) => {
      subscribedPaths.add(q.path);
      const club = q.path.split('/')[1]!;
      const pendingToMe =
        q.filters.some(([f, , v]) => f === 'toMemberId' && v === 'member-a') &&
        q.filters.some(([f, op, v]) => f === 'status' && op === '==' && v === 'pending');
      const docs = pendingToMe
        ? [
            {
              id: 'same-id',
              toMemberId: 'member-a',
              status: 'pending',
              // TestClub's is the newer one.
              createdAt: club === 'testclub' ? '2027-02-02T00:00:00.000Z' : '2027-01-01T00:00:00.000Z',
              updatedAt: '2027-01-01T00:00:00.000Z',
            },
          ]
        : [];
      onNext({ docs: docs.map((d) => ({ data: () => d })) });
      return () => {};
    },
  };
});

function Consumer() {
  const { incoming, all, loading } = useInvites();
  return (
    <div>
      <p>loading: {String(loading)}</p>
      <p>current: {incoming.length}</p>
      <p>all: {all.incoming.map((i) => i.clubId).join(',')}</p>
    </div>
  );
}

afterEach(() => {
  actingAs = undefined;
  subscribedPaths.clear();
});

describe('InvitesProvider across clubs', () => {
  it('merges every club’s invites, newest first, and keeps the current club’s list for the session page', async () => {
    render(
      <InvitesProvider>
        <Consumer />
      </InvitesProvider>,
    );
    expect(await screen.findByText('all: testclub,orewa')).toBeTruthy();
    expect(screen.getByText('current: 1')).toBeTruthy();
    expect(screen.getByText('loading: false')).toBeTruthy();
  });

  it('reads only the current club while acting on behalf of a member', () => {
    actingAs = 'member-a';
    render(
      <InvitesProvider>
        <Consumer />
      </InvitesProvider>,
    );
    expect(screen.getByText('all: orewa')).toBeTruthy();
    expect([...subscribedPaths]).toEqual(['clubs/orewa/invites']);
  });
});
