/**
 * Calendar overview (`/calendar`, plan §21 B4, plus the B2 "Set
 * availability…" bulk action). Three modes — List (default), Month, Year —
 * all built from the same two live sources every other screen already
 * subscribes to: `useProgramme()` (published sessions, plan §21 B3) and
 * `useMyEntries()` (the signed-in — or acted-on-behalf-of, plan Phase 6b —
 * member's own entries, shared with `HomeScreen`). The point of the Month
 * and (especially) Year views is to make `open` days — a bookable session
 * the member has no relationship with yet — easy to spot at a glance.
 *
 * Every day cell's status is colour *and* a letter glyph (never colour
 * alone, WCAG 1.4.1); the legend under the Month/Year grids spells out what
 * each glyph/colour means in words.
 */
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { addDaysNZ, todayNZ, type IsoDate, type Session, type Weekday } from '@obc/shared';
import type { AppError } from '../firebase';
import { useEffectiveMember } from '../admin/useEffectiveMember';
import { useClubs } from '../club/useClub';
import { useMergedClubs } from '../club/merged/useMergedClubs';
import { useInvites } from '../invites/useInvites';
import { sessionPath } from '../club/sessionPath';
import type { ClubChoice } from '../club/ClubContext';
import { setBulkSoloStatus } from '../api';
import { mapActionError } from '../lib/actionErrors';
import { formatDateNZ } from '../lib/format';
import { type DayStatus, type SeriesRunPosition } from '../lib/overview';
import {
  findClashes,
  mergeAgenda,
  mergeMonthGrid,
  mergeYearOverview,
  slicesShowWeekend,
  withOutgoingInvites,
  describeDayArrangements,
  type MergedDayCell,
  type MergedSeriesKeyEntry,
} from '../lib/merged';
import { SubscriptionError } from '../components/SubscriptionError';
import { ClubBadge } from '../components/ClubBadge';
import { ClubFilter } from '../components/ClubFilter';
import { SetAvailabilityDialog, type BulkAvailabilityStatus } from '../components/SetAvailabilityDialog';

const LIST_PAGE_DAYS = 14;

type CalendarMode = 'list' | 'month' | 'year';
const MODES: Array<{ value: CalendarMode; label: string }> = [
  { value: 'list', label: 'List' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_HEADER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Corner-squaring classes for a fused day cell (plan §21 "Calendar series
 * visibility", the fusion design): a `start`/`middle` cell squares its
 * BOTTOM corners because a connector (see `month-cell-connector` below)
 * bridges into the next row's cell, and a `middle`/`end` cell squares its
 * TOP corners because the previous row's connector bridges up into it — so
 * a run of N weeks reads as one unbroken rounded slab with square joints
 * inside it, rather than N separate rounded cells. `solo` (and `null`, not
 * part of any series) gets neither — its corners stay fully rounded,
 * visually distinct from anything fused.
 */
function fusionClassName(position: SeriesRunPosition | null): string {
  if (!position) return '';
  const classes: string[] = [];
  if (position === 'middle' || position === 'end') classes.push('month-cell-fused-top');
  if (position === 'start' || position === 'middle') classes.push('month-cell-fused-bottom');
  return classes.join(' ');
}

/** `start`/`middle` cells are the ones that extend a connector down into the next row (see `fusionClassName`). */
function hasConnectorBelow(position: SeriesRunPosition | null): boolean {
  return position === 'start' || position === 'middle';
}

const STATUS_META: Record<DayStatus, { label: string; glyph: string; className: string }> = {
  none: { label: 'No session', glyph: '', className: 'day-status-none' },
  booked: { label: 'Booked', glyph: 'B', className: 'day-status-booked' },
  partly: { label: 'Partly booked', glyph: 'P', className: 'day-status-partly' },
  seeking: { label: 'Seeking a partner', glyph: 'S', className: 'day-status-seeking' },
  unavailable: { label: 'Unavailable', glyph: 'U', className: 'day-status-unavailable' },
  open: { label: 'Open—you could book', glyph: 'O', className: 'day-status-open' },
};

const LEGEND_STATUSES: DayStatus[] = ['booked', 'partly', 'seeking', 'open', 'unavailable'];

function entryYear(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function sessionYear(session: Session): number {
  return entryYear(session.date);
}

export function CalendarScreen() {
  const navigate = useNavigate();
  // Plan §21 B14.6: the calendar merges every club the person has chosen to
  // show. For a one-club person that is their club alone, as before.
  const { clubs: mergedClubs, current, multi, canFilter, loading, error: dataError, labelOf } = useMergedClubs();
  // So a day booked with someone before they joined says "waiting for them
  // to confirm" rather than "(visitor)" (plan §21 B15.1).
  const { all: allInvites } = useInvites();
  const clubs = useMemo(() => withOutgoingInvites(mergedClubs, allInvites.outgoing), [mergedClubs, allInvites.outgoing]);
  const { currentClubId } = useClubs();
  const { onBehalfOfMemberId, actingAsName } = useEffectiveMember();
  /** Every year any shown club has published, newest first. */
  const years = useMemo(
    () => [...new Set(clubs.flatMap((c) => c.years))].sort((a, b) => b - a),
    [clubs],
  );
  const clashes = useMemo(() => findClashes(clubs), [clubs]);
  /** The club "Set availability…" acts on when there is no choice to make: the only one in view. */
  const soleClub = clubs.length === 1 ? clubs[0]! : current;

  const today = todayNZ();
  const currentYear = entryYear(today);
  const currentMonth = Number(today.slice(5, 7));

  const [mode, setMode] = useState<CalendarMode>('list');

  // ---- List mode ----
  const [daysShown, setDaysShown] = useState(LIST_PAGE_DAYS);
  const [anchorDate, setAnchorDate] = useState<IsoDate | null>(null);

  // ---- Month mode ----
  const [viewYear, setViewYear] = useState(currentYear);
  const [viewMonth, setViewMonth] = useState(currentMonth);

  // ---- Year mode ----
  const [yearViewYear, setYearViewYear] = useState(currentYear);

  // Once the published years load, make sure Month/Year default to a year
  // that's actually loaded (mirrors `ProgrammeScreen`'s correction of its
  // initial weekday guess once real data arrives).
  useEffect(() => {
    if (years.length === 0) return;
    if (!years.includes(viewYear)) setViewYear(years.includes(currentYear) ? currentYear : years[0]!);
    if (!years.includes(yearViewYear)) setYearViewYear(years.includes(currentYear) ? currentYear : years[0]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [years]);

  // ---- Bulk "Set availability…" dialog ----
  const [dialogOpen, setDialogOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const minYear = years.length > 0 ? Math.min(...years) : currentYear;
  const maxYear = years.length > 0 ? Math.max(...years) : currentYear;
  const horizonEnd: IsoDate = `${maxYear}-12-31`;

  function goToDate(date: IsoDate) {
    setMode('list');
    setAnchorDate(date);
  }

  function handleDayCellClick(cell: MergedDayCell) {
    if (cell.clubSessions.length === 0) return;
    if (cell.clubSessions.length === 1) {
      const { clubId, session } = cell.clubSessions[0]!;
      navigate(sessionPath(clubId, currentClubId, sessionYear(session), session.id));
      return;
    }
    goToDate(cell.date);
  }

  function handleModeKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % MODES.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + MODES.length) % MODES.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = MODES.length - 1;
    if (nextIndex == null) return;
    e.preventDefault();
    const next = MODES[nextIndex]!.value;
    setMode(next);
    document.getElementById(`calendar-mode-tab-${next}`)?.focus();
  }

  function prevMonth() {
    if (viewYear === minYear && viewMonth === 1) return;
    if (viewMonth === 1) {
      setViewYear(viewYear - 1);
      setViewMonth(12);
    } else {
      setViewMonth(viewMonth - 1);
    }
  }

  function nextMonth() {
    if (viewYear === maxYear && viewMonth === 12) return;
    if (viewMonth === 12) {
      setViewYear(viewYear + 1);
      setViewMonth(1);
    } else {
      setViewMonth(viewMonth + 1);
    }
  }

  async function handleConfirmBulk(input: {
    status: BulkAvailabilityStatus;
    weekdays: Weekday[];
    fromDate: IsoDate;
    toDate: IsoDate;
    clubId?: string;
  }) {
    const targetClubId = input.clubId ?? soleClub.clubId;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const result = await setBulkSoloStatus({
        status: input.status,
        filter: {
          weekdays: input.weekdays,
          fromDate: input.fromDate,
          toDate: input.toDate,
        },
        ...(onBehalfOfMemberId ? { onBehalfOfMemberId } : {}),
        // The club chosen in the dialog, or the only one in view. Left out when
        // that is the current club, which the call acts in by default.
        ...(targetClubId !== currentClubId ? { clubId: targetClubId } : {}),
      });
      setDialogOpen(false);
      const statusLabel = input.status === 'clear' ? 'cleared' : input.status;
      const where = multi ? ` at ${labelOf(targetClubId).name}` : '';
      const summary = `Marked ${result.updated} session${result.updated === 1 ? '' : 's'}${where} as ${statusLabel}.`;
      const skippedDates = result.skipped.map((s) => formatDateNZ(s.date)).join(', ');
      setBulkNotice(result.skipped.length > 0 ? `${summary} Kept your bookings on: ${skippedDates}.` : summary);
    } catch (err) {
      setBulkError(mapActionError(err as AppError));
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="card">
        <p>Loading…</p>
      </div>
    );
  }

  const listFrom = anchorDate ?? today;
  const agenda = mergeAgenda(clubs, listFrom, daysShown, clashes);
  const lastShownDate = addDaysNZ(listFrom, daysShown - 1);
  const canShowMore = lastShownDate < horizonEnd;

  const { weeks: monthWeeks, seriesKey: monthSeriesKey } = mergeMonthGrid(clubs, viewYear, viewMonth, today, clashes);
  const yearOverview = mergeYearOverview(clubs, yearViewYear, today, clashes);
  // Saturday and Sunday columns only when a club in view plays at a weekend.
  const weekend = slicesShowWeekend(clubs);
  const weekdayHeader = weekend ? WEEKDAY_HEADER : WEEKDAY_HEADER.slice(0, 5);
  const monthGridClass = weekend ? 'month-grid month-grid-weekend' : 'month-grid';
  // "Set availability…" acts on one club at a time (a club-scoped callable).
  // With several clubs in view the dialog asks which; otherwise it is the one in view.
  const availabilityClubs =
    clubs.length > 1
      ? clubs.map((c) => ({ id: c.clubId, name: labelOf(c.clubId).name, sessions: c.sessions, entries: c.entries }))
      : undefined;
  const clubShortName = multi ? (clubId: string) => labelOf(clubId).shortName : null;

  return (
    <div className="stack">
      <div className="card">
        <h1>Calendar</h1>
        {actingAsName && <p className="muted">Showing {actingAsName}&apos;s calendar.</p>}
        {canFilter && <ClubFilter />}
        <button type="button" className="button button-primary" onClick={() => setDialogOpen(true)}>
          Set availability…
        </button>
      </div>

      {dataError && <SubscriptionError resource="the calendar" />}

      {clashes.dates.size > 0 && (
        <div className="card alert-error" role="status">
          You are booked at two clubs at the same time on{' '}
          {[...clashes.dates].sort().map(formatDateNZ).join(', ')}.
        </div>
      )}

      {bulkNotice && (
        <div className="card alert-success" role="status">
          {bulkNotice}
        </div>
      )}

      <div role="tablist" aria-label="Calendar view" className="weekday-tabs">
        {MODES.map((m, index) => {
          const selected = mode === m.value;
          return (
            <button
              key={m.value}
              id={`calendar-mode-tab-${m.value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`calendar-mode-panel-${m.value}`}
              tabIndex={selected ? 0 : -1}
              className={`weekday-tab${selected ? ' weekday-tab-active' : ''}`}
              onClick={() => setMode(m.value)}
              onKeyDown={(e) => handleModeKeyDown(e, index)}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {mode === 'list' && (
        <div role="tabpanel" id="calendar-mode-panel-list" aria-labelledby="calendar-mode-tab-list" className="stack">
          {anchorDate && (
            <p className="muted">
              Showing from {formatDateNZ(anchorDate)}.{' '}
              <button type="button" className="button button-link" onClick={() => setAnchorDate(null)}>
                Back to today
              </button>
            </p>
          )}
          {agenda.length === 0 && <p className="muted">No sessions in the next {daysShown} days.</p>}
          {agenda.map((day) => (
            <div key={day.date} className="card">
              <h3>{formatDateNZ(day.date)}</h3>
              <ul className="roster-list">
                {day.sessions.map(({ session, year, status, clubId, clash }) => {
                  const meta = STATUS_META[status];
                  return (
                    <li key={`${clubId}/${session.id}`}>
                      <Link to={sessionPath(clubId, currentClubId, year, session.id)}>{session.title}</Link>
                      {multi && <ClubBadge club={labelOf(clubId)} />}
                      —
                      <span className={`status-pill ${meta.className}`}>
                        <span aria-hidden="true">{meta.glyph}</span> {meta.label}
                      </span>
                      {clash && <span className="clash-pill">Clash</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {canShowMore && (
            <button type="button" className="button button-secondary" onClick={() => setDaysShown((d) => d + LIST_PAGE_DAYS)}>
              Show more
            </button>
          )}
        </div>
      )}

      {mode === 'month' && (
        <div role="tabpanel" id="calendar-mode-panel-month" aria-labelledby="calendar-mode-tab-month" className="stack">
          <div className="actions-row">
            <button type="button" className="button button-secondary" disabled={viewYear === minYear && viewMonth === 1} onClick={prevMonth}>
              &larr; Prev
            </button>
            <h2 className="month-nav-title">
              {MONTH_NAMES[viewMonth - 1]} {viewYear}
            </h2>
            <button type="button" className="button button-secondary" disabled={viewYear === maxYear && viewMonth === 12} onClick={nextMonth}>
              Next &rarr;
            </button>
          </div>

          <div className={monthGridClass}>
            <div className="month-grid-header">
              {weekdayHeader.map((label) => (
                <div key={label}>{label}</div>
              ))}
            </div>
            {monthWeeks.map((week, i) => (
              <div className="month-grid-week" key={i}>
                {week.map((cell, j) => (
                  <DayCell key={cell?.date ?? `blank-${i}-${j}`} cell={cell} today={today} onSelect={handleDayCellClick} clubShortName={clubShortName} />
                ))}
              </div>
            ))}
          </div>

          {monthSeriesKey.length > 0 && <MonthSeriesKey entries={monthSeriesKey} clubOf={multi ? labelOf : null} />}

          <Legend />
        </div>
      )}

      {mode === 'year' && (
        <div role="tabpanel" id="calendar-mode-panel-year" aria-labelledby="calendar-mode-tab-year" className="stack">
          <div className="field">
            <label htmlFor="calendar-year-picker">Year</label>
            <select id="calendar-year-picker" value={yearViewYear} onChange={(e) => setYearViewYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {/* 2026-09-06 UI review: in Year mode the legend renders above the
              grid (between the year picker and the months) — with twelve
              mini-months' worth of glyphs on screen at once, readers need
              the key before they start scanning, not after. Month mode
              keeps the legend below its single grid, unchanged. */}
          <Legend />

          <div className="year-grid">
            {yearOverview.map((m) => (
              <div className="card year-month-card" key={m.month}>
                <h3>{MONTH_NAMES[m.month - 1]}</h3>
                <div className={`${monthGridClass} month-grid-compact`}>
                  <div className="month-grid-header">
                    {weekdayHeader.map((label) => (
                      <div key={label}>{label[0]}</div>
                    ))}
                  </div>
                  {m.weeks.map((week, i) => (
                    <div className="month-grid-week" key={i}>
                      {week.map((cell, j) => (
                        <DayCell key={cell?.date ?? `blank-${i}-${j}`} cell={cell} today={today} onSelect={handleDayCellClick} compact clubShortName={clubShortName} />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {dialogOpen && (
        <SetAvailabilityDialog
          sessions={soleClub.sessions}
          entries={soleClub.entries}
          {...(availabilityClubs ? { clubOptions: availabilityClubs, defaultClubId: currentClubId } : {})}
          {...(canFilter && !availabilityClubs ? { forClubName: labelOf(soleClub.clubId).shortName } : {})}
          defaultToDate={horizonEnd}
          busy={bulkBusy}
          error={bulkError}
          onClose={() => setDialogOpen(false)}
          onConfirm={(input) => void handleConfirmBulk(input)}
        />
      )}
    </div>
  );
}

function DayCell({
  cell,
  today,
  onSelect,
  compact,
  clubShortName,
}: {
  cell: MergedDayCell | null;
  today: IsoDate;
  onSelect: (cell: MergedDayCell) => void;
  compact?: boolean;
  /** Set when more than one club is in view: names a club in the cell's label. */
  clubShortName: ((clubId: string) => string) | null;
}) {
  // Blank cells must carry the same size classes as real ones — a 48px blank
  // next to 22px compact cells makes the year grid's rows ragged.
  if (!cell) return <div className={`month-cell month-cell-blank${compact ? ' month-cell-compact' : ''}`} aria-hidden="true" />;
  const meta = STATUS_META[cell.status];
  const isToday = cell.date === today;
  const clickable = cell.sessions.length > 0;
  const seriesSuffix = cell.seriesNames.length > 0 ? `—${cell.seriesNames.join(', ')}` : '';
  // Series names never substitute for the status colour/glyph (WCAG
  // 1.4.1) — they're appended to the same label the Legend already spells
  // out, both for the aria-label and (per plan §21) a `title` tooltip; the
  // Month key (below the grid) is the sighted-user decode ring in Month
  // view, but Year view has no key, so the label/tooltip carry it there.
  const clashSuffix = cell.clash ? '—booked at two clubs at once' : '';
  // Who the member is playing with that day — and at which club, when more
  // than one is in view — so hovering a booked day answers "booked with whom?".
  const arrangements = describeDayArrangements(cell, clubShortName);
  const arrangementSuffix = arrangements ? `—${arrangements}` : '';
  const label = `${formatDateNZ(cell.date)}${isToday ? ' (today)' : ''}—${meta.label}${clashSuffix}${seriesSuffix}${arrangementSuffix}`;
  const fusionClasses = fusionClassName(cell.seriesRun);
  return (
    <button
      type="button"
      className={`month-cell ${meta.className}${isToday ? ' month-cell-today' : ''}${compact ? ' month-cell-compact' : ''}${fusionClasses ? ` ${fusionClasses}` : ''}${cell.clash ? ' month-cell-clash' : ''}`}
      disabled={!clickable}
      aria-label={label}
      title={label}
      onClick={() => onSelect(cell)}
    >
      {/* The fusion connector (plan §21 "Calendar series visibility"): a
          full-cell-width span, a sibling of the day number/glyph rather than
          a class on the cell itself, because it needs to extend past the
          cell's own box — into the grid's row-gap, to bridge into the next
          week's cell — a thing only a real element can do, not a
          `background-image`. Only `start`/`middle` cells render one; `end`
          and `solo` don't extend downward. */}
      {hasConnectorBelow(cell.seriesRun) && <span className="month-cell-connector" aria-hidden="true" />}
      <span className="month-cell-day">{cell.dayOfMonth}</span>
      {/* Always rendered (nbsp when statusless) so every cell is two lines
          tall — otherwise glyph-less cells are shorter and rows misalign. */}
      <span className="month-cell-glyph" aria-hidden="true">
        {/* A clash is flagged with "!" as well as the dashed outline — never colour or shape alone. */}
        {cell.clash ? '!' : meta.glyph || '\u00A0'}
      </span>
    </button>
  );
}

/**
 * The Month view's series key (plan §21): below the grid, above the status
 * Legend, one row per series with a session in the displayed month — in
 * first-date order — a mini-slab-outline swatch (echoing the fused shape a
 * series' run renders as on the grid, colour plays no part), the series
 * name, and its session dates that month, e.g. "5, 12, 19, 26 Jan". The
 * caller omits this entirely when the month has no series sessions. Year
 * view gets no equivalent (too dense with 12 months on screen at once) —
 * its cells' aria-label/title carry the series name instead.
 */
function MonthSeriesKey({
  entries,
  clubOf,
}: {
  entries: MergedSeriesKeyEntry[];
  /** Set when more than one club is in view, to say which club each series is at. */
  clubOf: ((clubId: string) => ClubChoice) | null;
}) {
  return (
    <div className="calendar-series-key">
      <h3 className="calendar-series-key-heading">Series this month</h3>
      <ul className="calendar-series-key-list">
        {entries.map((entry) => {
          const month = SHORT_MONTH_NAMES[Number(entry.dates[0]!.slice(5, 7)) - 1];
          const days = entry.dates.map((d) => Number(d.slice(8, 10))).join(', ');
          return (
            <li className="calendar-series-key-item" key={`${entry.clubId}/${entry.seriesId}`}>
              <span className="calendar-series-key-swatch" aria-hidden="true" />
              <span>
                {entry.name}—{days} {month}
                {clubOf && <ClubBadge club={clubOf(entry.clubId)} />}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Legend() {
  return (
    <div className="calendar-legend">
      <h3 className="calendar-legend-heading">Legend</h3>
      <div className="calendar-legend-list">
        {LEGEND_STATUSES.map((status) => {
          const meta = STATUS_META[status];
          return (
            <span className="calendar-legend-item" key={status}>
              <span className={`calendar-legend-swatch ${meta.className}`} aria-hidden="true">
                {meta.glyph}
              </span>
              {meta.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
