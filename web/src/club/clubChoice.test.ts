import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CLUB_ID } from '@obc/shared';
import {
  chooseClub,
  readHiddenClubs,
  readStoredClub,
  resolveShownClubs,
  storeClub,
  storeHiddenClubs,
  withClubShown,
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

  it('hides and re-shows a club, but refuses to hide the last one shown', () => {
    const clubs = ['a', 'b', 'c'];
    let hidden = withClubShown(clubs, [], 'b', false);
    expect(resolveShownClubs(clubs, hidden)).toEqual(['a', 'c']);
    hidden = withClubShown(clubs, hidden, 'c', false);
    expect(resolveShownClubs(clubs, hidden)).toEqual(['a']);
    hidden = withClubShown(clubs, hidden, 'a', false); // the last one: ignored
    expect(resolveShownClubs(clubs, hidden)).toEqual(['a']);
    hidden = withClubShown(clubs, hidden, 'b', true);
    expect(resolveShownClubs(clubs, hidden)).toEqual(['a', 'b']);
  });

  it('drops a club the person has since left from what is stored', () => {
    expect(withClubShown(['a', 'b'], ['gone'], 'b', false)).toEqual(['b']);
  });

  it('is remembered per person, and survives unreadable storage', () => {
    expect(readHiddenClubs('u1')).toEqual([]);
    storeHiddenClubs('u1', ['b']);
    expect(readHiddenClubs('u1')).toEqual(['b']);
    expect(readHiddenClubs('u2')).toEqual([]);
    window.localStorage.setItem('obc.hiddenClubs.u3', 'not json');
    expect(readHiddenClubs('u3')).toEqual([]);
    window.localStorage.setItem('obc.hiddenClubs.u4', '{"a":1}');
    expect(readHiddenClubs('u4')).toEqual([]);
  });
});
