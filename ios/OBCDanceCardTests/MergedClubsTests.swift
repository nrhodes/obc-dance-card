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
