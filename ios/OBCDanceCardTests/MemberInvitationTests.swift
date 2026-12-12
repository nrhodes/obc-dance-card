//
//  MemberInvitationTests.swift
//  Inviting someone to join the club (plan §21 B15.1): how an invitation
//  reads to the member who sent it — ported from
//  `web/src/memberInvitations/status.test.ts` — and what they are told once
//  `inviteMember` answers.
//

import XCTest
@testable import OBCDanceCard

final class MemberInvitationTests: XCTestCase {

    private let now = Fmt.parseInstant("2027-01-10T00:00:00.000Z")!

    private func invitation(
        id: String = "i1",
        status: String = "open",
        expiresAt: String = "2027-02-01T00:00:00.000Z",
        extra: String = ""
    ) throws -> MemberInvitation {
        let json = """
        { "id": "\(id)", "emailLower": "pat@example.org", "firstName": "Pat", "lastName": "Jones",
          "inviterMemberIds": ["member-a"], "status": "\(status)", "expiresAt": "\(expiresAt)",
          "createdAt": "2027-01-0\(id.count)T00:00:00.000Z"\(extra) }
        """
        return try JSONDecoder().decode(MemberInvitation.self, from: Data(json.utf8))
    }

    func testStatusTextFollowsTheInvitationThroughItsLife() throws {
        XCTAssertEqual(MemberInvitationLogic.statusText(try invitation(), now: now), "Waiting for Pat to accept")
        XCTAssertEqual(
            MemberInvitationLogic.statusText(
                try invitation(extra: #", "acceptedAt": "2027-01-05T00:00:00.000Z""#), now: now),
            "Waiting for the club to confirm"
        )
        XCTAssertEqual(
            MemberInvitationLogic.statusText(
                try invitation(extra: #", "approvedAt": "2027-01-05T00:00:00.000Z""#), now: now),
            "Confirmed by the club—waiting for Pat to accept"
        )
        XCTAssertEqual(MemberInvitationLogic.statusText(try invitation(status: "joined"), now: now), "Joined")
        XCTAssertEqual(
            MemberInvitationLogic.statusText(try invitation(status: "declinedByInvitee"), now: now), "Pat said no")
        XCTAssertEqual(
            MemberInvitationLogic.statusText(try invitation(status: "declinedByAdmin"), now: now),
            "Not confirmed by the club"
        )
    }

    func testAnOpenInvitationPastItsExpiryHasRunOutBeforeTheNightlyJobSaysSo() throws {
        let lapsed = try invitation(expiresAt: "2027-01-09T00:00:00.000Z")
        XCTAssertFalse(MemberInvitationLogic.isStillOpen(lapsed, now: now))
        XCTAssertEqual(MemberInvitationLogic.statusText(lapsed, now: now), "Ran out")
    }

    func testAStatusThisBuildDoesNotKnowDecodesAndIsNotListed() throws {
        let unknown = try invitation(status: "somethingNew")
        XCTAssertEqual(unknown.status, .unrecognised)
        XCTAssertTrue(MemberInvitationLogic.listed([unknown], now: now).isEmpty)
    }

    func testListedDropsWithdrawnAndLongClosedOnesNewestFirst() throws {
        let open = try invitation(id: "a")
        let newer = try invitation(id: "bbb")
        let withdrawn = try invitation(id: "cc", status: "withdrawn")
        let recentlyClosed = try invitation(
            id: "dddd", status: "joined", extra: #", "closedAt": "2027-01-01T00:00:00.000Z""#)
        let longClosed = try invitation(
            id: "eeeee", status: "joined", extra: #", "closedAt": "2026-11-01T00:00:00.000Z""#)
        let listed = MemberInvitationLogic.listed([open, newer, withdrawn, recentlyClosed, longClosed], now: now)
        XCTAssertEqual(listed.map(\.id), ["dddd", "bbb", "a"])
    }

    func testResultMessageSaysWhatHappenedIncludingTheBooking() {
        XCTAssertEqual(
            MemberInvitationLogic.resultMessage(
                InviteMemberResult(outcome: "sent", booking: .init(booked: true, reason: nil)), name: "Pat Jones"),
            "Invitation sent to Pat Jones. Pat Jones is booked as your partner."
        )
        XCTAssertEqual(
            MemberInvitationLogic.resultMessage(
                InviteMemberResult(outcome: "sent", booking: .init(booked: false, reason: "The session is full.")),
                name: "Pat Jones"),
            "Invitation sent to Pat Jones. They were not booked as your partner: The session is full."
        )
        XCTAssertEqual(
            MemberInvitationLogic.resultMessage(
                InviteMemberResult(outcome: "addedToExisting", booking: nil), name: "Pat Jones"),
            "Pat Jones has already been invited—we've added your name."
        )
        XCTAssertEqual(
            MemberInvitationLogic.resultMessage(
                InviteMemberResult(outcome: "alreadyMember", booking: nil), name: "Pat Jones"),
            "Pat Jones is already a member. Find them in Members."
        )
    }

    func testSplitNameAndEmailCheck() {
        XCTAssertEqual(MemberInvitationLogic.splitName("  Pat   van Dyk ").first, "Pat")
        XCTAssertEqual(MemberInvitationLogic.splitName("  Pat   van Dyk ").last, "van Dyk")
        XCTAssertEqual(MemberInvitationLogic.splitName("").first, "")
        XCTAssertTrue(MemberInvitationLogic.emailLooksValid(" pat@example.org "))
        XCTAssertFalse(MemberInvitationLogic.emailLooksValid("pat@example"))
        XCTAssertFalse(MemberInvitationLogic.emailLooksValid("pat example@x.org"))
    }
}
