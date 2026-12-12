//
//  MergedClubs.swift
//  Combining several clubs into the person-centred views (plan §21 B14.6) —
//  the Swift port of `web/src/lib/merged.ts`, and the store that reads the
//  person's other clubs for it (`web/src/club/merged/OtherClubsProvider.tsx`).
//
//  Nothing here re-implements a club's own logic. Each club's card is built
//  by the single-club functions (`CardLogic`) from that club's data alone —
//  ids are only unique within a club, so the clubs' sessions are never
//  pooled — and the results are then laid side by side, each item carrying
//  its `clubId`.
//

import Combine
import FirebaseFirestore
import Foundation

/// One club's data, as the single-club functions take it.
struct ClubSlice {
    var clubId: ClubId
    var weekdays: [WeekdayProgramme]
    var series: [Series]
    var sessions: [Session]
    var entries: [Entry]
    var teams: [Team]

    /// The same club with only the entries `keep` accepts (upcoming, or past).
    func filteringEntries(_ keep: (Entry) -> Bool) -> ClubSlice {
        var copy = self
        copy.entries = entries.filter(keep)
        return copy
    }
}

struct Clashes {
    /// `MergedLogic.entryKey`s of booked entries that overlap a booking at another club.
    var entries: Set<String> = []
    /// `MergedLogic.sessionKey`s of the sessions those entries are for.
    var sessions: Set<String> = []
    /// The dates on which it happens.
    var dates: Set<String> = []
}

struct MergedCardRow: Identifiable, Hashable {
    var row: CardRow
    var clubId: ClubId
    /// Booked at another club at an overlapping time.
    var clash: Bool

    var id: String { "\(clubId)/\(row.id)" }
}

struct MergedCardGroup: Identifiable, Hashable {
    /// Unique across clubs.
    var key: String
    var clubId: ClubId
    var title: String
    var rows: [MergedCardRow]

    var id: String { key }
}

struct MergedWeekdayGroup: Identifiable, Hashable {
    var weekday: Weekday
    var label: String
    var groups: [MergedCardGroup]

    var id: String { weekday.rawValue }
}

enum MergedLogic {
    /// Every session is taken to last this long (the calendar feed assumes the same).
    static let sessionMinutes = 180
    private static let defaultStartMinutes = 13 * 60

    static func minutes(of time: String?) -> Int {
        let parts = (time ?? "").split(separator: ":")
        guard parts.count >= 2, let h = Int(parts[0]), let m = Int(parts[1].prefix(2)) else {
            return defaultStartMinutes
        }
        return h * 60 + m
    }

    /// When a club's sessions start on `entry`'s weekday, in minutes past midnight.
    private static func startMinutes(_ slice: ClubSlice, _ entry: Entry) -> Int {
        let weekday = slice.weekdays.first { $0.weekday == entry.weekday && $0.year == entry.year }
            ?? slice.weekdays.first { $0.weekday == entry.weekday }
        return minutes(of: weekday?.startTime)
    }

    /// How an entry is named in a clash set: entry ids are only unique within a club.
    static func entryKey(_ clubId: ClubId, _ entryId: String) -> String { "\(clubId):\(entryId)" }

    /// How a session is named in a clash set.
    static func sessionKey(_ clubId: ClubId, _ sessionId: String) -> String { "\(clubId):\(sessionId)" }

    /// Bookings that cannot both be kept: the person is booked (has a
    /// partner, a substitute arrangement or a team) at two DIFFERENT clubs
    /// for sessions on the same day whose times overlap. "Looking for a
    /// partner" and "available" are not bookings and never clash. Two
    /// sessions at the same club are that club's business and are not reported.
    static func findClashes(_ slices: [ClubSlice]) -> Clashes {
        struct Booking {
            var clubId: ClubId
            var entry: Entry
            var start: Int
        }
        var byDate: [String: [Booking]] = [:]
        for slice in slices {
            for entry in slice.entries where Overview.isBookedEntry(entry) && entry.status != .cancelled {
                byDate[entry.date, default: []].append(
                    Booking(clubId: slice.clubId, entry: entry, start: startMinutes(slice, entry)))
            }
        }

        var clashes = Clashes()
        for (date, list) in byDate {
            for i in list.indices {
                for j in list.indices where j > i {
                    let a = list[i]
                    let b = list[j]
                    if a.clubId == b.clubId { continue }
                    if abs(a.start - b.start) >= sessionMinutes { continue }
                    for x in [a, b] {
                        clashes.entries.insert(entryKey(x.clubId, x.entry.id))
                        clashes.sessions.insert(sessionKey(x.clubId, x.entry.sessionId))
                    }
                    clashes.dates.insert(date)
                }
            }
        }
        return clashes
    }

    /// Upcoming entries from every club, grouped by weekday and then by
    /// series as on a one-club card; within a weekday the clubs' series are
    /// interleaved by the date of their first row. `entries` in each slice
    /// should already be limited to the dates wanted (upcoming).
    static func mergeCardGroups(_ slices: [ClubSlice], clashes: Clashes) -> [MergedWeekdayGroup] {
        let perClub = slices.map { slice in
            (slice: slice, weekdays: CardLogic.groupEntries(
                entries: slice.entries,
                sessions: slice.sessions,
                series: slice.series,
                weekdays: slice.weekdays,
                teams: slice.teams
            ))
        }

        var result: [MergedWeekdayGroup] = []
        for wd in Weekday.allCases {
            var label: String?
            var groups: [MergedCardGroup] = []
            for (slice, weekdays) in perClub {
                guard let found = weekdays.first(where: { $0.weekday == wd }) else { continue }
                if label == nil { label = found.label }
                for g in found.groups {
                    groups.append(MergedCardGroup(
                        key: "\(slice.clubId)/\(g.key)",
                        clubId: slice.clubId,
                        title: g.title,
                        rows: g.rows.map { row in
                            MergedCardRow(
                                row: row,
                                clubId: slice.clubId,
                                clash: clashes.entries.contains(entryKey(slice.clubId, row.entry.id))
                            )
                        }
                    ))
                }
            }
            if groups.isEmpty { continue }
            groups.sort { ($0.rows.first?.row.date ?? "") < ($1.rows.first?.row.date ?? "") }
            result.append(MergedWeekdayGroup(weekday: wd, label: label ?? wd.rawValue.capitalized, groups: groups))
        }
        return result
    }

    /// Past rows from every club, most recent first.
    static func mergePastRows(_ slices: [ClubSlice]) -> [MergedCardRow] {
        slices
            .flatMap { slice in
                CardLogic.pastRows(
                    entries: slice.entries, sessions: slice.sessions, series: slice.series, teams: slice.teams
                ).map { MergedCardRow(row: $0, clubId: slice.clubId, clash: false) }
            }
            .sorted { $0.row.date > $1.row.date }
    }
}

// MARK: - The person's other clubs

/// Reads, for each club the person has chosen to show other than the one in
/// view, what My card and Calendar need: that club's published programme and
/// the person's own entries and teams in it. Each club gets the ordinary
/// single-club stores, fixed to that club. The club in view is not read
/// again here — the app-level stores already hold it.
///
/// Nothing is read for a one-club person.
@MainActor
final class OtherClubsDataStore: ObservableObject {
    @MainActor
    private final class Source {
        let programme: ProgrammeStore
        let entries: MyEntriesStore
        let teams: CardTeamsModel
        /// The person's own cohort in that club — the `teams` query has to state it.
        var cohort: MemberCohort?
        var subscriptions: Set<AnyCancellable> = []

        init(club: ClubPaths) {
            programme = ProgrammeStore(club: club)
            entries = MyEntriesStore(club: club)
            teams = CardTeamsModel(club: club)
        }
    }

    private var sources: [ClubId: Source] = [:]
    private var uid: String?

    func start(uid: String?, clubIds: [ClubId]) {
        if uid != self.uid { stop() }
        self.uid = uid
        guard let uid else { return }

        for (clubId, source) in sources where !clubIds.contains(clubId) {
            tearDown(source)
            sources[clubId] = nil
        }
        for clubId in clubIds where sources[clubId] == nil {
            sources[clubId] = makeSource(clubId: clubId, uid: uid)
        }
        objectWillChange.send()
    }

    func stop() {
        sources.values.forEach(tearDown)
        sources = [:]
        uid = nil
        objectWillChange.send()
    }

    /// One club's data, once its programme and entries have first arrived; nil until then.
    func slice(_ clubId: ClubId) -> ClubSlice? {
        guard let source = sources[clubId], !source.programme.loading, !source.entries.loading else { return nil }
        return ClubSlice(
            clubId: clubId,
            weekdays: source.programme.weekdays,
            series: source.programme.series,
            sessions: source.programme.sessions,
            entries: source.entries.entries,
            teams: source.teams.teams
        )
    }

    private func makeSource(clubId: ClubId, uid: String) -> Source {
        let cp = ClubPaths(clubId: clubId)
        let source = Source(club: cp)

        // Anything a child store publishes is news for whoever reads `slice`.
        source.programme.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &source.subscriptions)
        source.entries.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &source.subscriptions)
        source.teams.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &source.subscriptions)
        source.entries.$entries
            .sink { [weak source] entries in
                guard let source else { return }
                source.teams.refresh(entries: entries, cohort: source.cohort)
            }
            .store(in: &source.subscriptions)

        source.programme.start()
        source.entries.start(uid: uid)

        FirebaseService.db.document(cp.member(uid)).getDocument { [weak source] snapshot, _ in
            Task { @MainActor in
                guard let source else { return }
                // Absent on a doc written before cohorts existed: an ordinary club member.
                let raw = snapshot?.data()?["cohort"] as? String
                source.cohort = raw.flatMap { MemberCohort(rawValue: $0) } ?? .club
                source.teams.refresh(entries: source.entries.entries, cohort: source.cohort)
            }
        }
        return source
    }

    private func tearDown(_ source: Source) {
        source.subscriptions.removeAll()
        source.programme.stop()
        source.entries.stop()
        source.teams.stop()
    }
}
