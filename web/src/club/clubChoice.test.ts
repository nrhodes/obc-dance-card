import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CLUB_ID } from '@obc/shared';
import {
  chooseClub,
  readStoredClub,
  resolveShownClubs,
  storeClub,
  describeShownClubs,
  hiddenForShown,
} from './clubChoice';

describe('chooseClub', () => {
  it('uses the default club when the person has none, or only that one', () => {
    expect(chooseClub([], null)).toBe(DEFAULT_CLUB_ID);
    expect(chooseClub([DEFAULT_CLUB_ID], null)).toBe(DEFAULT_CLUB_ID);
  });

  it("shows a member of only another club that club, not the default", () => {
    expect(chooseClub(['testclub'], null)).toBe('testclub');
  });

  it('prefers the default club for a multi-club member with no remembered choice', () => {
    expect(chooseClub(['testclub', DEFAULT_CLUB_ID], null)).toBe(DEFAULT_CLUB_ID);
  });

  it('honours a remembered choice only while the person still belongs to it', () => {
    expect(chooseClub([DEFAULT_CLUB_ID, 'testclub'], 'testclub')).toBe('testclub');
    expect(chooseClub([DEFAULT_CLUB_ID], 'testclub')).toBe(DEFAULT_CLUB_ID);
  });
});

describe('stored club', () => {
  beforeEach(() => window.localStorage.clear());

  it('is remembered per person', () => {
    expect(readStoredClub('u1')).toBeNull();
    storeClub('u1', 'testclub');
    expect(readStoredClub('u1')).toBe('testclub');
    expect(readStoredClub('u2')).toBeNull();
  });
});

describe('which clubs the merged views show', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows every club until one is hidden, and a newly joined club by default', () => {
    expect(resolveShownClubs(['a', 'b'], [])).toEqual(['a', 'b']);
    expect(resolveShownClubs(['a', 'b'], ['b'])).toEqual(['a']);
    expect(resolveShownClubs(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
  });

  it('never shows nothing: if every club left is hidden, all are shown', () => {
    expect(resolveShownClubs(['b'], ['b'])).toEqual(['b']);
    expect(resolveShownClubs([], ['b'])).toEqual([]);
  });

  it('works out what to hide for a chosen set, ignoring clubs that are not the person’s', () => {
    expect(hiddenForShown(['a', 'b', 'c'], ['a', 'c'])).toEqual(['b']);
    expect(hiddenForShown(['a', 'b'], ['a', 'b'])).toEqual([]);
    expect(hiddenForShown(['a', 'b'], ['b', 'gone'])).toEqual(['a']);
  });

  it('refuses a choice that would show no club', () => {
    expect(hiddenForShown(['a', 'b'], [])).toBeNull();
    expect(hiddenForShown(['a', 'b'], ['gone'])).toBeNull();
  });

  it('describes the choice as "All" or the shown clubs’ short names', () => {
    const clubs = [
      { id: 'a', shortName: 'Orewa' },
      { id: 'b', shortName: 'Test' },
      { id: 'c', shortName: 'Kaipara' },
    ];
    expect(describeShownClubs(clubs, ['a', 'b', 'c'])).toBe('All');
    expect(describeShownClubs(clubs, ['a'])).toBe('Orewa');
    expect(describeShownClubs(clubs, ['c', 'a'])).toBe('Orewa, Kaipara');
  });
});
