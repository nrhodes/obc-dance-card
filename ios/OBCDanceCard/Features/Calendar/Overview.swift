//
//  Overview.swift
//  Pure view-model for the Calendar screen — a 1:1 port of
//  `web/src/lib/overview.ts` (plan §21 B4 "Calendar overview", B2 bulk
//  availability preview). Everything is derived from the member's entries
//  plus the loaded programme's sessions; no Firestore, no SwiftUI.
//
//  Day-status taxonomy for a member + calendar date (see `dayStatus`):
//  - `none`         no bookable session that day, or the day is already past
//                   (a past day is always muted — the calendar looks forward).
//  - `booked`       a booked entry (confirmed/substituted, or any entry with a
//                   teamId) for *every* bookable session that day.
//  - `partly`       booked for some of that day's bookable sessions, not all.
//  - `seeking`      not booked anywhere that day, but a looking_for_partner /
//                   available entry on at least one of its sessions.
//  - `unavailable`  not booked/seeking, and an `unavailable` entry covers
//                   *every* bookable session that day — partial coverage
//                   reads as `open` (there is still something to book).
//  - `open`         a bookable session the member has no active relationship
//                   with — the state the month/year views exist to surface.
//
//  All date math goes through `NZDate`. A club may play at weekends: the
//  grids grow Saturday and Sunday columns only when a session falls on one
//  (`showsWeekend`), so a Monday-to-Friday club's grid stays five columns.
//
//  `Session` already denormalises `title`/`format`, so nothing here needs a
//  series lookup — which would also risk the cross-year `seriesId` collision
//  plan §21 B3 calls out. A session's year comes from its own date.
//

import Foundation

enum DayStatus: String, CaseIterable, Hashable {
    case none, booked, partly, seeking, unavailable, open
}

/// Per-session member status — what `dayStatus` aggregates over a day.
enum SessionMemberStatus: String, Hashable {
    case booked, seeking, unavailable, open
}

enum Overview {

    /// A booked entry occupies the slot outright (mirrors the server's
    /// `entries/lib.ts#isBooked`).
    static func isBookedEntry(_ entry: Entry) -> Bool {
        entry.status == .confirmed || entry.status == .substituted || entry.teamId != nil
    }

    private static func isSeekingEntry(_ entry: Entry) -> Bool {
        entry.status == .lookingForPartner || entry.status == .available
    }

    /// The member's non-cancelled entry for `session`, if any.
    private static func entry(for session: Session, in entries: [Entry]) -> Entry? {
        entries.first { $0.sessionId == session.id && $0.status != .cancelled }
    }

    /// One bookable session's status for this member — `open` with no active entry.
    static func sessionMemberStatus(_ session: Session, entries: [Entry]) -> SessionMemberStatus {
        guard let e = entry(for: session, in: entries) else { return .open }
        if isBookedEntry(e) { return .booked }
        if isSeekingEntry(e) { return .seeking }
        if e.status == .unavailable { return .unavailable }
        return .open
    }

    /// Every bookable (`kind != noBridge`) session on `date`.
    static func bookableSessions(on date: String, in sessions: [Session]) -> [Session] {
        sessions.filter { $0.date == date && $0.kind != .noBridge }
    }

    /// The day-level status for one member + calendar date. See the taxonomy above.
    static func dayStatus(
        _ date: String,
        sessions: [Session],
        entries: [Entry],
        today: String = NZDate.today()
    ) -> DayStatus {
        if date < today { return .none }
        let daySessions = bookableSessions(on: date, in: sessions)
        if daySessions.isEmpty { return .none }

        let statuses = daySessions.map { sessionMemberStatus($0, entries: entries) }
        let bookedCount = statuses.filter { $0 == .booked }.count
        if bookedCount == daySessions.count { return .booked }
        if bookedCount > 0 { return .partly }
        if statuses.contains(.seeking) { return .seeking }
        if statuses.allSatisfy({ $0 == .unavailable }) { return .unavailable }
        return .open
    }

    // MARK: - Agenda (List mode)

    struct AgendaSessionEntry: Identifiable, Hashable {
        var session: Session
        /// The year to route to — from the session's own date, never a series lookup.
        var year: Int
        var status: SessionMemberStatus
        var id: String { session.id }
    }

    struct AgendaDay: Identifiable, Hashable {
        var date: String
        var sessions: [AgendaSessionEntry]
        var id: String { date }
    }

    /// Chronological day buckets from `fromDate`, `days` calendar days long,
    /// one per day that actually has a bookable session — days with none
    /// (including every weekend day) are omitted rather than shown empty.
    static func buildAgenda(from fromDate: String, days: Int, sessions: [Session], entries: [Entry]) -> [AgendaDay] {
        var result: [AgendaDay] = []
        for i in 0..<max(days, 0) {
            let date = NZDate.addingDays(i, to: fromDate)
            let daySessions = bookableSessions(on: date, in: sessions).sorted { $0.id < $1.id }
            if daySessions.isEmpty { continue }
            result.append(AgendaDay(
                date: date,
                sessions: daySessions.map {
                    AgendaSessionEntry(session: $0, year: $0.year, status: sessionMemberStatus($0, entries: entries))
                }
            ))
        }
        return result
    }

    // MARK: - Month grid

    struct MonthDayCell: Identifiable, Hashable {
        var date: String
        var dayOfMonth: Int
        var status: DayStatus
        /// That day's bookable sessions — empty for a `none` day.
        var sessions: [Session]
        /// This day's position in its series' run, from the *first* of
        /// `sessions`' series (a rare multi-series day just uses the first —
        /// documented, not a bug). nil for a `none` day or a day whose first
        /// session is a one-off: "not part of a run", not "a solo run".
        var seriesRun: SeriesRunPosition? = nil
        /// Every distinct series name among that day's sessions, in session
        /// order — appended to the accessibility label; empty when none.
        var seriesNames: [String] = []
        /// With several clubs in view (plan §21 B14.6): `sessions`, each
        /// with the club it is at and what the person has arranged for it.
        /// Empty on a one-club grid, where every session is the club in view's.
        var clubSessions: [DaySession] = []
        /// Booked at two clubs at overlapping times on this day.
        var clash = false
        var id: String { date }
    }

    /// One session on a merged day cell.
    struct DaySession: Hashable {
        var clubId: ClubId
        var session: Session
        /// What the person has arranged for this session, in the words My
        /// card uses ("with Pat Partner", "Looking for a partner", a team's
        /// name) — nil when they have no arrangement (open, unavailable).
        var arrangement: String?
    }

    // MARK: - Series fusion (plan §21 "Calendar series visibility")

    /// A cell's place in its series' true full run. Port of the web's
    /// `SeriesRunPosition` — the Month/Year grids draw a centred "spine"
    /// through the row gap below every `start`/`middle` cell, so a series'
    /// consecutive weeks read as one vertical run and the plain gap between
    /// different series (or around a one-off) reads as the boundary.
    enum SeriesRunPosition: String, Hashable {
        case start, middle, end, solo
    }

    /// Ordinal position of every series session within its own *complete*
    /// date list (every session of that series in the year, not just the
    /// ones in a displayed month) — first is `start`, last is `end`, the
    /// rest `middle`; a single-session series is `solo`. Keyed
    /// `"\(year):\(seriesId):\(date)"`: `seriesId` collides across years
    /// (plan §21 B3), so consumers key on the year-qualified pair.
    /// Deliberately ordinal-only: a series occupies consecutive weeks by
    /// product intent, so first/last-by-date is first/last-by-week.
    static func computeSeriesRunPositions(_ sessions: [Session]) -> [String: SeriesRunPosition] {
        var datesByGroup: [String: Set<String>] = [:]
        for s in sessions {
            guard let seriesId = s.seriesId else { continue }
            datesByGroup["\(s.year):\(seriesId)", default: []].insert(s.date)
        }
        var positions: [String: SeriesRunPosition] = [:]
        for (key, dateSet) in datesByGroup {
            let sorted = dateSet.sorted()
            for (index, date) in sorted.enumerated() {
                let position: SeriesRunPosition
                if sorted.count == 1 { position = .solo }
                else if index == 0 { position = .start }
                else if index == sorted.count - 1 { position = .end }
                else { position = .middle }
                positions["\(key):\(date)"] = position
            }
        }
        return positions
    }

    /// Year-qualified series name lookup (a bare `seriesId` match is not
    /// safe across years); falls back to the session's own denormalised
    /// `seriesName`/`title` when the series doc isn't loaded. An untagged
    /// series (`year == 0`, e.g. a single-year fixture) matches any year.
    static func seriesName(for seriesId: String, year: Int, in series: [Series], fallback: Session) -> String {
        let found = series.first { $0.id == seriesId && ($0.year == 0 || $0.year == year) }
        return found?.name ?? fallback.seriesName ?? fallback.title
    }

    /// One series' entry in the Month view's key: name plus that series'
    /// session dates within the displayed month, ascending.
    struct MonthSeriesKeyEntry: Identifiable, Hashable {
        var seriesId: String
        var name: String
        var dates: [String]
        var id: String { seriesId }
    }

    struct MonthGrid: Hashable {
        var weeks: [MonthWeek]
        /// Every series with a bookable session in this month, first-date
        /// order. Year view renders no key (too dense) — its cells'
        /// accessibility labels carry the series name instead.
        var seriesKey: [MonthSeriesKeyEntry]
    }

    /// One calendar week, Monday first: five slots (Monday…Friday) or, when
    /// the weekend is shown, seven. nil is a slot outside the month (padding).
    typealias MonthWeek = [MonthDayCell?]

    private static let weekdayColumn: [Weekday: Int] = [
        .monday: 0, .tuesday: 1, .wednesday: 2, .thursday: 3, .friday: 4, .saturday: 5, .sunday: 6,
    ]

    /// Whether a calendar needs Saturday and Sunday columns: only when some
    /// session falls on one. Mirrors `showsWeekend`.
    static func showsWeekend(_ sessions: [Session]) -> Bool {
        sessions.contains { $0.weekday.isWeekend }
    }

    private static func daysInMonth(year: Int, month: Int) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let comps = DateComponents(year: year, month: month, day: 1)
        guard let first = cal.date(from: comps),
              let range = cal.range(of: .day, in: .month, for: first) else { return 30 }
        return range.count
    }

    static func isoDate(year: Int, month: Int, day: Int) -> String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// `year`/`month` (1–12) as Monday-first weeks, with weekend columns
    /// only when `weekend` is true (by default, when a session falls on one).
    /// Leading/trailing slots outside the month are nil, so day 1 lands in
    /// its true weekday column and the last week is padded to full width.
    /// `sessions`/`series` should be the full multi-year sets the store
    /// holds — run positions depend on every session in the year, so
    /// narrowing to the displayed month first would produce false
    /// `start`/`end` caps at month boundaries.
    static func buildMonthGrid(
        year: Int,
        month: Int,
        sessions: [Session],
        entries: [Entry],
        series: [Series] = [],
        today: String = NZDate.today(),
        weekend: Bool? = nil
    ) -> MonthGrid {
        let columns = (weekend ?? showsWeekend(sessions)) ? 7 : 5
        func column(of date: String) -> Int {
            NZDate.weekday(of: date).flatMap { weekdayColumn[$0] } ?? 0
        }
        let runPositions = computeSeriesRunPositions(sessions)
        var cells: [MonthDayCell?] = []
        var keyDatesBySeries: [String: [String]] = [:]
        var keyNameBySeries: [String: String] = [:]

        // A month that starts at the weekend, with no weekend columns, starts in column 0.
        let firstColumn = column(of: isoDate(year: year, month: month, day: 1))
        let leadingBlanks = firstColumn < columns ? firstColumn : 0
        cells.append(contentsOf: Array(repeating: nil, count: leadingBlanks))

        for day in 1...daysInMonth(year: year, month: month) {
            let date = isoDate(year: year, month: month, day: day)
            guard column(of: date) < columns else { continue } // Weekend, and no column for it.
            let daySessions = bookableSessions(on: date, in: sessions)
            let seriesSessions = daySessions.filter { $0.seriesId != nil }
            var seriesNames: [String] = []
            for s in seriesSessions {
                let name = seriesName(for: s.seriesId!, year: year, in: series, fallback: s)
                if !seriesNames.contains(name) { seriesNames.append(name) }
                keyDatesBySeries[s.seriesId!, default: []].append(date)
                if keyNameBySeries[s.seriesId!] == nil { keyNameBySeries[s.seriesId!] = name }
            }
            // A multi-session day follows its *first* session's series.
            var seriesRun: SeriesRunPosition?
            if let first = daySessions.first, let seriesId = first.seriesId {
                seriesRun = runPositions["\(year):\(seriesId):\(first.date)"]
            }
            cells.append(MonthDayCell(
                date: date,
                dayOfMonth: day,
                status: dayStatus(date, sessions: sessions, entries: entries, today: today),
                sessions: daySessions,
                seriesRun: seriesRun,
                seriesNames: seriesNames
            ))
        }

        while cells.count % columns != 0 { cells.append(nil) }

        let weeks = stride(from: 0, to: cells.count, by: columns).map { Array(cells[$0..<$0 + columns]) }
        let seriesKey = keyDatesBySeries
            .map { MonthSeriesKeyEntry(seriesId: $0.key, name: keyNameBySeries[$0.key] ?? $0.key, dates: $0.value.sorted()) }
            .sorted { ($0.dates.first ?? "") < ($1.dates.first ?? "") }
        return MonthGrid(weeks: weeks, seriesKey: seriesKey)
    }

    // MARK: - Year overview

    struct YearMonthOverview: Identifiable, Hashable {
        /// 1–12.
        var month: Int
        var weeks: [MonthWeek]
        var id: Int { month }
    }

    /// A month spans at most 6 distinct weeks; the year view pads
    /// every month to this many rows so the twelve mini-months line up.
    static let yearViewWeekRows = 6

    /// Every month of `year` as `buildMonthGrid` would build it alone,
    /// padded to `yearViewWeekRows` rows (year view only).
    static func buildYearOverview(
        year: Int,
        sessions: [Session],
        entries: [Entry],
        series: [Series] = [],
        today: String = NZDate.today(),
        weekend: Bool? = nil
    ) -> [YearMonthOverview] {
        let weekend = weekend ?? showsWeekend(sessions)
        let blankWeek: MonthWeek = Array(repeating: nil, count: weekend ? 7 : 5)
        return (1...12).map { month in
            var weeks = buildMonthGrid(year: year, month: month, sessions: sessions, entries: entries, series: series, today: today, weekend: weekend).weeks
            while weeks.count < yearViewWeekRows { weeks.append(blankWeek) }
            return YearMonthOverview(month: month, weeks: weeks)
        }
    }
}
