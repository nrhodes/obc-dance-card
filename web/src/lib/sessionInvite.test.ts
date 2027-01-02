import { describe, expect, it } from 'vitest';
import type { Entry, Invite } from '@obc/shared';
import { awaitsJoinerConfirmation, findPendingInvite } from './sessionInvite';

const inv = (over: Partial<Invite>): Invite => ({
  id: 'i1', scope: 'session', year: 2026, sessionIds: ['s1'], seriesId: null, teamId: null,
  fromMemberId: 'a', toMemberId: 'b', status: 'pending', createdBy: 'a',
  expiresAt: '2099-01-01T00:00:00.000Z', createdAt: 'now', updatedAt: 'now', ...over,
});

describe('findPendingInvite', () => {
  it('finds a pending invite covering the session', () => {
    expect(findPendingInvite([inv({})], 's1')?.id).toBe('i1');
  });
  it('matches a series invite that includes the session among many', () => {
    expect(findPendingInvite([inv({ scope: 'series', sessionIds: ['s0', 's1', 's2'] })], 's1')?.id).toBe('i1');
  });
  it('ignores other sessions and non-pending invites', () => {
    expect(findPendingInvite([inv({ sessionIds: ['sX'] })], 's1')).toBeNull();
    expect(findPendingInvite([inv({ status: 'accepted' })], 's1')).toBeNull();
  });
  it('returns null for an empty list', () => {
    expect(findPendingInvite([], 's1')).toBeNull();
  });
});

describe('awaitsJoinerConfirmation', () => {
  const booking = (over: Partial<Entry> = {}): Entry => ({
    id: 'e1', sessionId: 's1', date: '2099-01-12', weekday: 'monday', seriesId: null, memberId: 'a', cohort: 'club',
    status: 'confirmed', partner: { kind: 'visitor', visitorId: 'v1', displayName: 'Pat Partner' }, pairingId: 'p1',
    teamId: null, teamSessionOnly: false, substitute: null, partnerSubstitute: null, isSubstituteFor: null,
    createdBy: 'a', createdAt: 'now', updatedAt: 'now', ...over,
  });

  it('is true while the new member has a pending request to confirm this booking', () => {
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v1' })], booking())).toBe(true);
  });
  it('is false for an ordinary visitor booking', () => {
    expect(awaitsJoinerConfirmation([], booking())).toBe(false);
    expect(awaitsJoinerConfirmation([inv({})], booking())).toBe(false);
  });
  it('is false for another session, another visitor, another sender, or an answered request', () => {
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v1', sessionIds: ['s2'] })], booking())).toBe(false);
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v2' })], booking())).toBe(false);
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v1', fromMemberId: 'c' })], booking())).toBe(false);
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v1', status: 'declined' })], booking())).toBe(false);
  });
  it('is false once the booking is with a member', () => {
    const paired = booking({ partner: { kind: 'member', memberId: 'b', displayName: 'Pat Partner' } });
    expect(awaitsJoinerConfirmation([inv({ replacesVisitorId: 'v1' })], paired)).toBe(false);
  });
});
