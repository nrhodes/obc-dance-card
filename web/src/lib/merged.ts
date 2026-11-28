/**
 * Combining several clubs into the person-centred views (plan §21 B14.6).
 * Pure: no React, no Firestore.
 *
 * Nothing here re-implements a club's own logic. Each club's card and
 * calendar are built by the single-club functions (`lib/card.ts`,
 * `lib/overview.ts`) from that club's data alone — ids are only unique
 * within a club, so the clubs' sessions are never pooled — and the results
 * are then laid side by side, each item carrying its `clubId`.
 */
import { WEEKDAYS, type ClubId, type Entry, type IsoDate, type Series, type Session, type Team, type Weekday, type WeekdayProgramme } from '@obc/shared';
import { buildPastRows, groupCardEntries, type CardRow } from './card';
import {
  buildAgenda,
  buildMonthGrid,
  buildYearOverview,
  isBookedEntry,
  type AgendaSessionEntry,
  type DayStatus,
  type MonthDayCell,
  type MonthSeriesKeyEntry,
} from './overview';

/** One club's data, as the single-club functions take it. */
export interface ClubSlice {
  clubId: ClubId;
  weekdays: ReadonlyArray<WeekdayProgramme & { year?: number }>;
  series: ReadonlyArray<Series & { year?: number }>;
  sessions: ReadonlyArray<Session & { year?: number }>;
  entries: readonly Entry[];
  teams: readonly Team[];
}

/* --------------------------------- clashes -------------------------------- */

/** Every session is taken to last this long (the calendar feed assumes the same). */
export const SESSION_MINUTES = 180;
const DEFAULT_START_MINUTES = 13 * 60;

function minutesOf(time: string | undefined): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : DEFAULT_START_MINUTES;
}

/** When a club's sessions start on `entry`'s weekday, in minutes past midnight. */
function startMinutes(slice: ClubSlice, entry: Entry): number {
  const year = Number(entry.date.slice(0, 4));
  const weekday =
    slice.weekdays.find((w) => w.weekday === entry.weekday && w.year === year) ??
    slice.weekdays.find((w) => w.weekday === entry.weekday);
  return minutesOf(weekday?.startTime);
}

/** How an entry is named in a clash set: entry ids are only unique within a club. */
export function entryKey(clubId: ClubId, entryId: string): string {
  return `${clubId}:${entryId}`;
}

/** How a session is named in a clash set. */
export function sessionKey(clubId: ClubId, sessionId: string): string {
  return `${clubId}:${sessionId}`;
}

export interface Clashes {
  /** `entryKey`s of booked entries that overlap a booking at another club. */
  entries: ReadonlySet<string>;
  /** `sessionKey`s of the sessions those entries are for. */
  sessions: ReadonlySet<string>;
  /** The dates on which it happens. */
  dates: ReadonlySet<IsoDate>;
}

/**
 * Bookings that cannot both be kept: the person is booked (has a partner, a
 * substitute arrangement or a team) at two DIFFERENT clubs for sessions on
 * the same day whose times overlap. "Looking for a partner" and "available"
 * are not bookings and never clash. Two sessions at the same club are that
 * club's business and are not reported.
 */
export function findClashes(slices: readonly ClubSlice[]): Clashes {
  const byDate = new Map<IsoDate, Array<{ clubId: ClubId; entry: Entry; start: number }>>();
  for (const slice of slices) {
    for (const entry of slice.entries) {
      if (!isBookedEntry(entry) || entry.status === 'cancelled') continue;
      const list = byDate.get(entry.date) ?? [];
      list.push({ clubId: slice.clubId, entry, start: startMinutes(slice, entry) });
      byDate.set(entry.date, list);
    }
  }

  const entries = new Set<string>();
  const sessions = new Set<string>();
  const dates = new Set<IsoDate>();
  for (const [date, list] of byDate) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (a.clubId === b.clubId) continue;
        if (Math.abs(a.start - b.start) >= SESSION_MINUTES) continue;
        for (const x of [a, b]) {
          entries.add(entryKey(x.clubId, x.entry.id));
          sessions.add(sessionKey(x.clubId, x.entry.sessionId));
        }
        dates.add(date);
      }
    }
  }
  return { entries, sessions, dates };
}

/* --------------------------------- my card -------------------------------- */

export interface MergedCardRow extends CardRow {
  clubId: ClubId;
  /** Booked at another club at an overlapping time. */
  clash: boolean;
}

export interface MergedCardGroup {
  /** Unique across clubs. */
  key: string;
  clubId: ClubId;
  title: string;
  rows: MergedCardRow[];
}

export interface MergedWeekdayGroup {
  weekday: Weekday;
  label: string;
  groups: MergedCardGroup[];
}

/**
 * Upcoming entries from every club, grouped by weekday and then by series
 * as on a one-club card; within a weekday the clubs' series are interleaved
 * by the date of their first row. `entries` in each slice should already be
 * limited to the dates wanted (upcoming).
 */
export function mergeCardGroups(slices: readonly ClubSlice[], clashes: Clashes): MergedWeekdayGroup[] {
  const perClub = slices.map((slice) => ({
    slice,
    weekdays: groupCardEntries([...slice.entries], [...slice.sessions], [...slice.series], [...slice.weekdays], [...slice.teams]),
  }));

  const result: MergedWeekdayGroup[] = [];
  for (const wd of WEEKDAYS) {
    let label: string | undefined;
    const groups: MergedCardGroup[] = [];
    for (const { slice, weekdays } of perClub) {
      const found = weekdays.find((w) => w.weekday === wd);
      if (!found) continue;
      label ??= found.label;
      for (const g of found.groups) {
        groups.push({
          key: `${slice.clubId}/${g.key}`,
          clubId: slice.clubId,
          title: g.title,
          rows: g.rows.map((row) => ({
            ...row,
            clubId: slice.clubId,
            clash: clashes.entries.has(entryKey(slice.clubId, row.entry.id)),
          })),
        });
      }
    }
    if (groups.length === 0) continue;
    groups.sort((a, b) => (a.rows[0]?.date ?? '').localeCompare(b.rows[0]?.date ?? ''));
    result.push({ weekday: wd, label: label ?? wd, groups });
  }
  return result;
}

/** Past rows from every club, most recent first. */
export function mergePastRows(slices: readonly ClubSlice[]): MergedCardRow[] {
  return slices
    .flatMap((slice) =>
      buildPastRows([...slice.entries], [...slice.sessions], [...slice.series], [...slice.teams]).map((row) => ({
        ...row,
        clubId: slice.clubId,
        clash: false,
      })),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}

/* -------------------------------- calendar -------------------------------- */

export interface MergedAgendaSession extends AgendaSessionEntry {
  clubId: ClubId;
  clash: boolean;
}

export interface MergedAgendaDay {
  date: IsoDate;
  sessions: MergedAgendaSession[];
}

/** The List view: each day's bookable sessions across the clubs, in club order. */
export function mergeAgenda(
  slices: readonly ClubSlice[],
  fromDate: IsoDate,
  days: number,
  clashes: Clashes,
): MergedAgendaDay[] {
  const byDate = new Map<IsoDate, MergedAgendaSession[]>();
  for (const slice of slices) {
    for (const day of buildAgenda(fromDate, days, slice.sessions, slice.entries)) {
      const list = byDate.get(day.date) ?? [];
      for (const s of day.sessions) {
        list.push({ ...s, clubId: slice.clubId, clash: clashes.sessions.has(sessionKey(slice.clubId, s.session.id)) });
      }
      byDate.set(day.date, list);
    }
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, sessions]) => ({ date, sessions }));
}

/**
 * One day across clubs. A person can only be in one place, so being booked
 * anywhere makes the day booked; otherwise the most "actionable" status
 * among the clubs wins. (`partly` — booked for some of one club's sessions
 * that day — only survives when no club has the day fully booked.)
 */
const STATUS_RANK: Record<DayStatus, number> = { booked: 5, partly: 4, seeking: 3, open: 2, unavailable: 1, none: 0 };

export function combineDayStatus(statuses: readonly DayStatus[]): DayStatus {
  let best: DayStatus = 'none';
  for (const s of statuses) if (STATUS_RANK[s] > STATUS_RANK[best]) best = s;
  return best;
}

export interface MergedDayCell extends MonthDayCell {
  /** `sessions`, each with the club it is at (same order). */
  clubSessions: Array<{ clubId: ClubId; session: Session }>;
  /** Booked at two clubs at overlapping times on this day. */
  clash: boolean;
}

export type MergedWeek = Array<MergedDayCell | null>;

function mergeCells(cells: Array<{ clubId: ClubId; cell: MonthDayCell }>, clashes: Clashes): MergedDayCell {
  const first = cells[0]!.cell;
  const clubSessions = cells.flatMap(({ clubId, cell }) => cell.sessions.map((session) => ({ clubId, session })));
  return {
    date: first.date,
    dayOfMonth: first.dayOfMonth,
    status: combineDayStatus(cells.map((c) => c.cell.status)),
    sessions: clubSessions.map((c) => c.session),
    clubSessions,
    // The fused "series run" slab can only trace one series: the first club (in the person's order) that has one that day.
    seriesRun: cells.map((c) => c.cell.seriesRun).find((r) => r != null) ?? null,
    seriesNames: [...new Set(cells.flatMap((c) => c.cell.seriesNames))],
    clash: clashes.dates.has(first.date),
  };
}

function mergeWeeks(perClub: Array<{ clubId: ClubId; weeks: Array<Array<MonthDayCell | null>> }>, clashes: Clashes): MergedWeek[] {
  const shape = perClub[0]?.weeks ?? [];
  return shape.map((week, i) =>
    week.map((cell, j) => {
      if (!cell) return null;
      return mergeCells(
        perClub.map(({ clubId, weeks }) => ({ clubId, cell: weeks[i]![j]! })),
        clashes,
      );
    }),
  );
}

export interface MergedSeriesKeyEntry extends MonthSeriesKeyEntry {
  clubId: ClubId;
}

export interface MergedMonthGrid {
  weeks: MergedWeek[];
  seriesKey: MergedSeriesKeyEntry[];
}

/** The Month view across clubs. Every club's grid for a month has the same shape, so they combine cell by cell. */
export function mergeMonthGrid(
  slices: readonly ClubSlice[],
  year: number,
  month: number,
  today: IsoDate,
  clashes: Clashes,
): MergedMonthGrid {
  const grids = slices.map((slice) => ({
    clubId: slice.clubId,
    grid: buildMonthGrid(year, month, slice.sessions, slice.entries, slice.series, today),
  }));
  return {
    weeks: mergeWeeks(
      grids.map((g) => ({ clubId: g.clubId, weeks: g.grid.weeks })),
      clashes,
    ),
    seriesKey: grids
      .flatMap((g) => g.grid.seriesKey.map((entry) => ({ ...entry, clubId: g.clubId })))
      .sort((a, b) => (a.dates[0] ?? '').localeCompare(b.dates[0] ?? '')),
  };
}

export interface MergedYearMonth {
  month: number;
  weeks: MergedWeek[];
}

/** The Year view across clubs. */
export function mergeYearOverview(slices: readonly ClubSlice[], year: number, today: IsoDate, clashes: Clashes): MergedYearMonth[] {
  const perClub = slices.map((slice) => ({
    clubId: slice.clubId,
    months: buildYearOverview(year, slice.sessions, slice.entries, slice.series, today),
  }));
  return Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    weeks: mergeWeeks(
      perClub.map((p) => ({ clubId: p.clubId, weeks: p.months[i]!.weeks })),
      clashes,
    ),
  }));
}
