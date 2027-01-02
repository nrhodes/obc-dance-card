import { describe, expect, it } from 'vitest';
import type { Entry, Invite, Series, Session, WeekdayProgramme } from '@obc/shared';
import {
  combineDayStatus,
  describeDayArrangements,
  entryKey,
  findClashes,
  mergeAgenda,
  mergeCardGroups,
  mergeMonthGrid,
  mergePastRows,
  mergeYearOverview,
  sessionKey,
  withOutgoingInvites,
  type ClubSlice,
} from './merged';

const TODAY = '2099-01-01';
const MON = '2099-01-12'; // a Monday
const TUE = '2099-01-13';

function entry(overrides: Partial<Entry>): Entry {
  return {
    id: 'e1',
    sessionId: `monday-pairs-${MON}`,
    date: MON,
    weekday: 'monday',
    seriesId: 'monday-pairs',
    memberId: 'me',
    cohort: 'club',
    status: 'confirmed',
    partner: { kind: 'member', memberId: 'p', displayName: 'Pat Partner' },
    pairingId: null,
    teamId: null,
    teamSessionOnly: false,
    substitute: null,
    partnerSubstitute: null,
    isSubstituteFor: null,
    createdBy: 'me',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: `monday-pairs-${MON}`,
    date: MON,
    weekday: 'monday',
    seriesId: 'monday-pairs',
    kind: 'series',
    title: 'Monday Pairs',
    partnerRequired: true,
    seriesName: 'Monday Pairs',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function series(overrides: Partial<Series> = {}): Series {
  return {
    id: 'monday-pairs',
    weekday: 'monday',
    name: 'Monday Pairs',
    scoring: 'Scr',
    format: 'Pairs',
    bestOf: null,
    allowSubstitute: true,
    order: 0,
    sessionIds: [],
    teamMin: 4,
    teamMax: 6,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function weekday(startTime: string, overrides: Partial<WeekdayProgramme> = {}): WeekdayProgramme {
  return { id: 'monday', weekday: 'monday', label: 'Monday', startTime, seatedByTime: '12:45', createdAt: '', updatedAt: '', ...overrides };
}

/** A club whose Monday programme is the same shape as every other club's here — the ids deliberately collide. */
function club(clubId: string, opts: { startTime?: string; entries?: Entry[]; title?: string } = {}): ClubSlice {
  return {
    clubId,
    weekdays: [weekday(opts.startTime ?? '13:00')],
    series: [series({ name: opts.title ?? 'Monday Pairs' })],
    sessions: [session({ title: opts.title ?? 'Monday Pairs' })],
    entries: opts.entries ?? [],
    teams: [],
  };
}

describe('findClashes', () => {
  it('reports bookings at two clubs on the same day at overlapping times', () => {
    const clashes = findClashes([club('a', { entries: [entry({ id: 'ea' })] }), club('b', { entries: [entry({ id: 'eb' })] })]);
    expect([...clashes.entries].sort()).toEqual([entryKey('a', 'ea'), entryKey('b', 'eb')]);
    expect([...clashes.sessions].sort()).toEqual([sessionKey('a', `monday-pairs-${MON}`), sessionKey('b', `monday-pairs-${MON}`)]);
    expect([...clashes.dates]).toEqual([MON]);
  });

  it('does not report sessions far enough apart to play both', () => {
    const clashes = findClashes([
      club('a', { startTime: '09:30', entries: [entry({})] }),
      club('b', { startTime: '13:00', entries: [entry({})] }),
    ]);
    expect(clashes.dates.size).toBe(0);
    // …but 2 h 59 apart still overlaps a three-hour session.
    expect(
      findClashes([club('a', { startTime: '10:01', entries: [entry({})] }), club('b', { startTime: '13:00', entries: [entry({})] })]).dates.size,
    ).toBe(1);
  });

  it('ignores anything that is not a booking, and bookings on different days', () => {
    const looking = entry({ status: 'looking_for_partner', partner: null });
    const cancelled = entry({ status: 'cancelled' });
    const unavailable = entry({ status: 'unavailable', partner: null });
    for (const other of [looking, cancelled, unavailable]) {
      expect(findClashes([club('a', { entries: [entry({})] }), club('b', { entries: [other] })]).dates.size).toBe(0);
    }
    const tuesday = entry({ date: TUE, weekday: 'tuesday', sessionId: `tuesday-x-${TUE}` });
    expect(findClashes([club('a', { entries: [entry({})] }), club('b', { entries: [tuesday] })]).dates.size).toBe(0);
  });

  it('never reports two bookings at the same club, nor a single club alone', () => {
    const two = [entry({ id: 'e1' }), entry({ id: 'e2', sessionId: 'evening' })];
    expect(findClashes([club('a', { entries: two })]).dates.size).toBe(0);
  });

  it('counts a team entry as a booking', () => {
    const team = entry({ status: 'available', partner: null, teamId: 't1' });
    expect(findClashes([club('a', { entries: [team] }), club('b', { entries: [entry({})] })]).dates.size).toBe(1);
  });
});

describe('mergeCardGroups', () => {
  it('keeps each club’s identically-named series apart, tagged with its club', () => {
    const slices = [
      club('a', { title: 'Monday Pairs', entries: [entry({ id: 'ea' })] }),
      club('b', { title: 'Monday Pairs', entries: [entry({ id: 'eb', partner: { kind: 'member', memberId: 'q', displayName: 'Quinn' } })] }),
    ];
    const merged = mergeCardGroups(slices, findClashes(slices));
    expect(merged).toHaveLength(1);
    expect(merged[0]!.weekday).toBe('monday');
    expect(merged[0]!.groups.map((g) => [g.clubId, g.title, g.rows[0]!.statusText, g.rows[0]!.clash])).toEqual([
      ['a', 'Monday Pairs', 'with Pat Partner', true],
      ['b', 'Monday Pairs', 'with Quinn', true],
    ]);
    expect(new Set(merged[0]!.groups.map((g) => g.key)).size).toBe(2);
  });

  it('is exactly one club’s card when only one club is given', () => {
    const merged = mergeCardGroups([club('a', { entries: [entry({})] })], findClashes([]));
    expect(merged[0]!.groups).toHaveLength(1);
    expect(merged[0]!.groups[0]!.rows[0]).toMatchObject({ clubId: 'a', clash: false, statusText: 'with Pat Partner' });
  });

  it('leaves out a weekday no club has anything on', () => {
    expect(mergeCardGroups([club('a'), club('b')], findClashes([]))).toEqual([]);
  });
});

describe('mergePastRows', () => {
  it('interleaves the clubs, most recent first', () => {
    const rows = mergePastRows([
      club('a', { entries: [entry({ id: 'old', date: '2098-12-01' })] }),
      club('b', { entries: [entry({ id: 'new', date: '2098-12-15' })] }),
    ]);
    expect(rows.map((r) => [r.clubId, r.entry.id])).toEqual([
      ['b', 'new'],
      ['a', 'old'],
    ]);
  });
});

describe('mergeAgenda', () => {
  it('lists each day once with every club’s sessions, each with its own status', () => {
    const slices = [club('a', { entries: [entry({})] }), club('b')];
    const agenda = mergeAgenda(slices, TODAY, 30, findClashes(slices));
    expect(agenda).toHaveLength(1);
    expect(agenda[0]!.date).toBe(MON);
    expect(agenda[0]!.sessions.map((s) => [s.clubId, s.status, s.clash])).toEqual([
      ['a', 'booked', false],
      ['b', 'open', false],
    ]);
  });

  it('marks both sessions of a clash', () => {
    const slices = [club('a', { entries: [entry({})] }), club('b', { entries: [entry({})] })];
    expect(mergeAgenda(slices, TODAY, 30, findClashes(slices))[0]!.sessions.map((s) => s.clash)).toEqual([true, true]);
  });
});

describe('combineDayStatus', () => {
  it('treats a booking at any club as booked, and otherwise prefers what can be acted on', () => {
    expect(combineDayStatus(['open', 'booked'])).toBe('booked');
    expect(combineDayStatus(['partly', 'booked'])).toBe('booked');
    expect(combineDayStatus(['open', 'seeking'])).toBe('seeking');
    expect(combineDayStatus(['unavailable', 'open'])).toBe('open');
    expect(combineDayStatus(['unavailable', 'none'])).toBe('unavailable');
    expect(combineDayStatus(['none', 'none'])).toBe('none');
    expect(combineDayStatus([])).toBe('none');
  });
});

describe('mergeMonthGrid / mergeYearOverview', () => {
  const cellFor = (weeks: ReturnType<typeof mergeMonthGrid>['weeks'], date: string) =>
    weeks.flat().find((c) => c?.date === date)!;

  it('combines the clubs cell by cell: one status, every club’s sessions, the clash flag', () => {
    const slices = [club('a', { entries: [entry({})] }), club('b')];
    const { weeks, seriesKey } = mergeMonthGrid(slices, 2099, 1, TODAY, findClashes(slices));
    const cell = cellFor(weeks, MON);
    expect(cell.status).toBe('booked'); // booked at a, merely open at b
    expect(cell.clubSessions.map((c) => c.clubId)).toEqual(['a', 'b']);
    expect(cell.sessions).toHaveLength(2);
    expect(cell.clash).toBe(false);
    expect(seriesKey.map((k) => [k.clubId, k.name])).toEqual([
      ['a', 'Monday Pairs'],
      ['b', 'Monday Pairs'],
    ]);
    // A day with nothing at either club stays empty.
    expect(cellFor(weeks, TUE)).toMatchObject({ status: 'none', sessions: [], clash: false });
  });

  it('is the single club’s grid when one club is given', () => {
    const { weeks } = mergeMonthGrid([club('a')], 2099, 1, TODAY, findClashes([]));
    expect(cellFor(weeks, MON)).toMatchObject({ status: 'open', clash: false });
    expect(cellFor(weeks, MON).clubSessions).toHaveLength(1);
  });

  it('flags the clash day in the year view too', () => {
    const slices = [club('a', { entries: [entry({})] }), club('b', { entries: [entry({})] })];
    const year = mergeYearOverview(slices, 2099, TODAY, findClashes(slices));
    expect(year).toHaveLength(12);
    const january = year[0]!.weeks.flat().find((c) => c?.date === MON)!;
    expect(january.clash).toBe(true);
    expect(january.status).toBe('booked');
  });
});

describe('describeDayArrangements (a day cell’s hover text)', () => {
  const cellOn = (slices: ClubSlice[], date = MON) =>
    mergeMonthGrid(slices, 2099, 1, TODAY, findClashes(slices))
      .weeks.flat()
      .find((c) => c?.date === date)!;
  const shortName = (clubId: string) => ({ a: 'Orewa', b: 'Test' })[clubId] ?? clubId;

  it('says who a one-club member is playing with, with no club named', () => {
    expect(describeDayArrangements(cellOn([club('a', { entries: [entry({})] })]), null)).toBe('with Pat Partner');
  });

  it('says a partner booked before they joined is yet to confirm, in the day cell and on the card', () => {
    const booking = entry({ partner: { kind: 'visitor', visitorId: 'v1', displayName: 'Pat Partner' } });
    const request: Invite = {
      id: 'i1', scope: 'session', year: 2099, sessionIds: [booking.sessionId], seriesId: null, teamId: null,
      fromMemberId: booking.memberId, toMemberId: 'new-member', status: 'pending', createdBy: booking.memberId,
      expiresAt: '2099-01-12T00:00:00.000Z', replacesVisitorId: 'v1', createdAt: '', updatedAt: '',
    };
    // The request belongs to club a; club b's identical booking is an ordinary visitor's.
    const slices = withOutgoingInvites(
      [club('a', { entries: [booking] }), club('b', { entries: [booking] })],
      [{ clubId: 'a', invite: request }],
    );
    expect(describeDayArrangements(cellOn(slices), shortName)).toBe(
      'Orewa: with Pat Partner—waiting for them to confirm; Test: with Pat Partner (visitor)',
    );
    const rows = mergeCardGroups(slices, findClashes(slices)).flatMap((wd) => wd.groups.flatMap((g) => g.rows));
    expect(rows.map((r) => [r.clubId, r.statusText])).toEqual([
      ['a', 'with Pat Partner—waiting for them to confirm'],
      ['b', 'with Pat Partner (visitor)'],
    ]);
  });

  it('names the club for each arrangement when several clubs are in view', () => {
    const slices = [
      club('a', { entries: [entry({})] }),
      club('b', { entries: [entry({ status: 'looking_for_partner', partner: null })] }),
    ];
    expect(describeDayArrangements(cellOn(slices), shortName)).toBe('Orewa: with Pat Partner; Test: Looking for a partner');
  });

  it('mentions only the clubs where something is arranged', () => {
    const slices = [club('a'), club('b', { entries: [entry({ partner: { kind: 'visitor', visitorId: 'v', displayName: 'Vic' } })] })];
    expect(describeDayArrangements(cellOn(slices), shortName)).toBe('Test: with Vic (visitor)');
  });

  it('is empty for a day with nothing arranged, and ignores unavailable and cancelled entries', () => {
    expect(describeDayArrangements(cellOn([club('a')]), null)).toBe('');
    for (const status of ['unavailable', 'cancelled'] as const) {
      expect(describeDayArrangements(cellOn([club('a', { entries: [entry({ status, partner: null })] })]), null)).toBe('');
    }
  });

  it('tells two sessions at one club apart by title', () => {
    const slice: ClubSlice = {
      ...club('a'),
      sessions: [session({ id: 'afternoon', title: 'Afternoon Pairs' }), session({ id: 'evening', title: 'Evening Pairs' })],
      entries: [
        entry({ id: 'e1', sessionId: 'afternoon' }),
        entry({ id: 'e2', sessionId: 'evening', partner: { kind: 'member', memberId: 'q', displayName: 'Quinn' } }),
      ],
    };
    expect(describeDayArrangements(cellOn([slice]), null)).toBe('Afternoon Pairs: with Pat Partner; Evening Pairs: with Quinn');
  });
});
