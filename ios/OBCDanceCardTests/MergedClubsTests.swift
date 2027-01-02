//
//  MergedClubsTests.swift
//  Several clubs on one card (plan §21 B14.6) — ported from
//  `web/src/lib/merged.test.ts` and `web/src/club/clubChoice.test.ts`.
//

import XCTest
@testable import OBCDanceCard

final class MergedClubsTests: XCTestCase {

    private let partner = PartnerRef.member(memberId: "member-b", displayName: "Pat Partner")

    private func slice(_ clubId: String, startTime: String = "13:00", entries: [Entry]) -> ClubSlice {
        ClubSlice(
            clubId: clubId,
            weekdays: [Fx.weekday(startTime: startTime)],
            series: [Fx.series()],
            sessions: [Fx.session()],
            entries: entries,
            teams: []
        )
    }

    // MARK: Clashes

    func testBookedAtTwoClubsAtOverlappingTimesIsAClash() {
        let a = slice("orewa", entries: [Fx.entry(id: "e1", partner: partner)])
        let b = slice("testclub", startTime: "14:00", entries: [Fx.entry(id: "e9", partner: partner)])
        let clashes = MergedLogic.findClashes([a, b])
        XCTAssertEqual(clashes.entries, ["orewa:e1", "testclub:e9"])
        XCTAssertEqual(clashes.dates, ["2027-01-11"])
        XCTAssertEqual(clashes.sessions.count, 2)
    }

    func testSessionsThreeHoursApartDoNotClash() {
        let a = slice("orewa", startTime: "10:00", entries: [Fx.entry(partner: partner)])
        let b = slice("testclub", startTime: "13:00", entries: [Fx.entry(partner: partner)])
        XCTAssertTrue(MergedLogic.findClashes([a, b]).entries.isEmpty)
    }

    func testLookingForAPartnerIsNotABookingAndNeverClashes() {
        let a = slice("orewa", entries: [Fx.entry(partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(status: .lookingForPartner)])
        XCTAssertTrue(MergedLogic.findClashes([a, b]).entries.isEmpty)
    }

    func testTwoBookingsAtTheSameClubAreThatClubsBusiness() {
        let a = slice("orewa", entries: [
            Fx.entry(id: "e1", partner: partner),
            Fx.entry(id: "e2", sessionId: "other", partner: partner),
        ])
        XCTAssertTrue(MergedLogic.findClashes([a]).entries.isEmpty)
    }

    func testAStartTimeThatCannotBeReadCountsAsEarlyAfternoon() {
        XCTAssertEqual(MergedLogic.minutes(of: "09:30"), 570)
        XCTAssertEqual(MergedLogic.minutes(of: nil), 780)
        XCTAssertEqual(MergedLogic.minutes(of: "soon"), 780)
    }

    // MARK: My card

    func testEachClubKeepsItsOwnGroupUnderTheSharedWeekday() {
        let a = slice("orewa", entries: [Fx.entry(id: "e1", date: "2027-01-18", partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(id: "e1", date: "2027-01-11", partner: partner)])
        let clashes = MergedLogic.findClashes([a, b])
        let merged = MergedLogic.mergeCardGroups([a, b], clashes: clashes)

        XCTAssertEqual(merged.count, 1)
        // Interleaved by first date: the other club's series starts sooner.
        XCTAssertEqual(merged[0].groups.map(\.clubId), ["testclub", "orewa"])
        // Same entry id at two clubs: the rows and groups are still told apart.
        XCTAssertEqual(Set(merged[0].groups.map(\.key)).count, 2)
        XCTAssertEqual(Set(merged[0].groups.flatMap { $0.rows.map(\.id) }).count, 2)
        XCTAssertFalse(merged[0].groups.contains { $0.rows.contains(where: \.clash) })
    }

    func testAClashIsMarkedOnBothRows() {
        let a = slice("orewa", entries: [Fx.entry(id: "e1", partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(id: "e2", partner: partner)])
        let merged = MergedLogic.mergeCardGroups([a, b], clashes: MergedLogic.findClashes([a, b]))
        XCTAssertEqual(merged[0].groups.flatMap { $0.rows.map(\.clash) }, [true, true])
    }

    func testPastRowsAreMostRecentFirstAcrossClubs() {
        let a = slice("orewa", entries: [Fx.entry(id: "e1", date: "2026-03-02", partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(id: "e2", date: "2026-05-04", partner: partner)])
        XCTAssertEqual(MergedLogic.mergePastRows([a, b]).map(\.clubId), ["testclub", "orewa"])
    }

    func testFilteringEntriesLeavesTheRestOfTheClubAlone() {
        let a = slice("orewa", entries: [
            Fx.entry(id: "e1", date: "2027-01-11"), Fx.entry(id: "e2", date: "2027-02-01"),
        ])
        let later = a.filteringEntries { $0.date >= "2027-01-20" }
        XCTAssertEqual(later.entries.map(\.id), ["e2"])
        XCTAssertEqual(later.sessions, a.sessions)
    }

    // MARK: Calendar

    func testBookedAnywhereMakesTheDayBookedOtherwiseTheMostActionableWins() {
        XCTAssertEqual(MergedLogic.combineDayStatus([.open, .booked]), .booked)
        XCTAssertEqual(MergedLogic.combineDayStatus([.unavailable, .open]), .open)
        XCTAssertEqual(MergedLogic.combineDayStatus([.open, .seeking]), .seeking)
        XCTAssertEqual(MergedLogic.combineDayStatus([.partly, .booked]), .booked)
        XCTAssertEqual(MergedLogic.combineDayStatus([]), .none)
    }

    func testTheListShowsEachClubsSessionsOnTheDayInClubOrder() {
        let a = slice("orewa", entries: [Fx.entry(partner: partner)])
        let b = slice("testclub", entries: [])
        let agenda = MergedLogic.mergeAgenda([a, b], from: "2027-01-11", days: 7, clashes: Clashes())
        XCTAssertEqual(agenda.map(\.date), ["2027-01-11"])
        XCTAssertEqual(agenda[0].sessions.map(\.clubId), ["orewa", "testclub"])
        XCTAssertEqual(agenda[0].sessions.map(\.item.status), [.booked, .open])
        // Same session id at two clubs: still two rows.
        XCTAssertEqual(Set(agenda[0].sessions.map(\.id)).count, 2)
    }

    func testAMonthCellCombinesTheClubsAndFlagsAClash() throws {
        let a = slice("orewa", entries: [Fx.entry(id: "e1", partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(id: "e2", partner: partner)])
        let clashes = MergedLogic.findClashes([a, b])
        let grid = MergedLogic.mergeMonthGrid([a, b], year: 2027, month: 1, today: "2027-01-01", clashes: clashes)

        let cell = try XCTUnwrap(grid.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == "2027-01-11" })
        XCTAssertEqual(cell.status, .booked)
        XCTAssertTrue(cell.clash)
        XCTAssertEqual(cell.clubSessions.map(\.clubId), ["orewa", "testclub"])
        XCTAssertEqual(cell.sessions.count, 2)
        // Each club's series has its own line in the key.
        XCTAssertEqual(grid.seriesKey.map(\.clubId), ["orewa", "testclub"])
        XCTAssertEqual(Set(grid.seriesKey.map(\.id)).count, 2)

        let other = try XCTUnwrap(grid.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == "2027-01-12" })
        XCTAssertFalse(other.clash)
        XCTAssertEqual(other.status, .none)
    }

    func testTheYearViewHasTwelveMonthsOfTheSameShapeAsOneClubs() {
        let a = slice("orewa", entries: [])
        let b = slice("testclub", entries: [])
        let merged = MergedLogic.mergeYearOverview([a, b], year: 2027, today: "2027-01-01", clashes: Clashes())
        let single = Overview.buildYearOverview(year: 2027, sessions: a.sessions, entries: [], today: "2027-01-01")
        XCTAssertEqual(merged.count, 12)
        XCTAssertEqual(merged.map { $0.weeks.map(\.count) }, single.map { $0.weeks.map(\.count) })
    }

    func testADaysArrangementsNameTheClubOnlyWhenSeveralAreInView() throws {
        let a = slice("orewa", entries: [Fx.entry(partner: partner)])
        let b = slice("testclub", entries: [Fx.entry(status: .lookingForPartner)])
        let grid = MergedLogic.mergeMonthGrid([a, b], year: 2027, month: 1, today: "2027-01-01", clashes: Clashes())
        let cell = try XCTUnwrap(grid.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == "2027-01-11" })

        XCTAssertEqual(
            MergedLogic.describeDayArrangements(cell) { $0 == "orewa" ? "Orewa" : "Test" },
            "Orewa: with Pat Partner; Test: Looking for a partner"
        )
        XCTAssertEqual(
            MergedLogic.describeDayArrangements(cell, clubShortName: nil),
            "with Pat Partner; Looking for a partner"
        )
    }

    /// A booking made with someone before they joined says they are yet to
    /// confirm, in the day cell and on the card; the same booking at a club
    /// with no such request is an ordinary visitor's.
    func testABookingAwaitingANewMembersConfirmationSaysSo() throws {
        let json = #"{ "id": "i1", "scope": "session", "year": 2027, "sessionIds": ["\#(Fx.sessionId)"], "fromMemberId": "member-a", "toMemberId": "new-member", "status": "pending", "expiresAt": "2027-01-11T00:00:00.000Z", "replacesVisitorId": "v1" }"#
        let request = try JSONDecoder().decode(Invite.self, from: Data(json.utf8))
        let booking = Fx.entry(partner: .visitor(visitorId: "v1", displayName: "Pat Partner"))
        let a = slice("orewa", entries: [booking]).withOutgoingInvites([request])
        let b = slice("testclub", entries: [booking])

        XCTAssertTrue(CardLogic.awaitsJoinerConfirmation([request], booking))
        XCTAssertFalse(CardLogic.awaitsJoinerConfirmation([], booking))
        XCTAssertFalse(CardLogic.awaitsJoinerConfirmation([request], Fx.entry(memberId: "someone-else", partner: booking.partner)))
        XCTAssertFalse(CardLogic.awaitsJoinerConfirmation([request], Fx.entry(sessionId: "another-session", partner: booking.partner)))
        XCTAssertFalse(CardLogic.awaitsJoinerConfirmation(
            [request], Fx.entry(partner: .visitor(visitorId: "v2", displayName: "Someone Else"))
        ))
        XCTAssertFalse(CardLogic.awaitsJoinerConfirmation([request], Fx.entry(partner: partner)))

        let grid = MergedLogic.mergeMonthGrid([a, b], year: 2027, month: 1, today: "2027-01-01", clashes: Clashes())
        let cell = try XCTUnwrap(grid.weeks.flatMap { $0 }.compactMap { $0 }.first { $0.date == "2027-01-11" })
        XCTAssertEqual(
            MergedLogic.describeDayArrangements(cell) { $0 == "orewa" ? "Orewa" : "Test" },
            "Orewa: with Pat Partner—waiting for them to confirm; Test: with Pat Partner (visitor)"
        )

        let rows = MergedLogic.mergeCardGroups([a, b], clashes: Clashes()).flatMap { $0.groups.flatMap(\.rows) }
        XCTAssertEqual(
            Dictionary(uniqueKeysWithValues: rows.map { ($0.clubId, $0.row.statusText) }),
            ["orewa": "with Pat Partner—waiting for them to confirm", "testclub": "with Pat Partner (visitor)"]
        )
    }

    // MARK: Clubs shown

    func testHiddenClubsAreLeftOutButNeverAllOfThem() {
        XCTAssertEqual(ClubChoice.shown(clubIds: ["a", "b"], hidden: ["b"]), ["a"])
        XCTAssertEqual(ClubChoice.shown(clubIds: ["a", "b"], hidden: []), ["a", "b"])
        // Hiding everything (they left the only club they kept) shows all.
        XCTAssertEqual(ClubChoice.shown(clubIds: ["a", "b"], hidden: ["a", "b"]), ["a", "b"])
    }

    func testTheHiddenSetForAChoiceRefusesToShowNoClub() {
        XCTAssertEqual(ClubChoice.hidden(clubIds: ["a", "b"], forShown: ["a"]), ["b"])
        XCTAssertEqual(ClubChoice.hidden(clubIds: ["a", "b"], forShown: ["a", "b"]), [])
        XCTAssertNil(ClubChoice.hidden(clubIds: ["a", "b"], forShown: []))
        XCTAssertNil(ClubChoice.hidden(clubIds: ["a", "b"], forShown: ["elsewhere"]))
    }

    func testDescribeShownSaysAllOrNamesTheClubs() {
        let clubs = [
            ClubSummary(id: "a", name: "Alpha Bridge Club", shortName: "Alpha"),
            ClubSummary(id: "b", name: "Beta Bridge Club", shortName: "Beta"),
        ]
        XCTAssertEqual(ClubChoice.describeShown(clubs: clubs, shownClubIds: ["a", "b"]), "All")
        XCTAssertEqual(ClubChoice.describeShown(clubs: clubs, shownClubIds: ["b"]), "Beta")
    }
}
