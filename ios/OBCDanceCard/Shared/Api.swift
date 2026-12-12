//
//  Api.swift
//  One typed wrapper per callable this app invokes. Names must match the
//  deployed callables in `firebase/functions/src` (plan §9.2); the payload
//  shapes come from the zod schemas in `shared/src/schemas.ts`.
//
//  Two deliberate omissions, both from the plan rather than from laziness:
//
//   * **No admin callables.** iOS is a member-only client (plan §14.1/§14.2,
//     iOS brief): imports, roles, erasure, broadcast, audit log and the
//     pairing sweep are web-only.
//   * **No `onBehalfOfMemberId` / `force`.** Acting on behalf is admins only
//     (plan §2), so nothing here ever sends either field.
//
//  Optional fields are omitted rather than sent as null — see `payload(_:)`.
//
//  **Clubs (plan §21 B14).** A callable that acts on a club's data is called
//  with `club: Club.current`, which adds that club's `clubId` to the payload.
//  The person-level ones — sign-in, password, notification prefs, device
//  registration — are not about any club and send none; their server schemas
//  would reject it.
//

import Foundation

// MARK: - Result shapes (the subset the UI actually reads)

struct VerifyLoginCodeResult: Decodable {
    /// Firebase custom token for `signIn(withCustomToken:)`. Absent when the
    /// address belongs to no member yet and has only been invited to join a
    /// club (plan §21 B15.1).
    let token: String?
    /// Invitations to join a club waiting for this address. They are answered
    /// on the website, not here: the app only says where to go.
    let invitations: [MemberInvitationOffer]?
}

/// An invitation to join a club, as the invited person sees it.
struct MemberInvitationOffer: Decodable, Equatable, Identifiable {
    let clubId: String
    let invitationId: String
    let clubName: String
    /// The club's address for the site, without a scheme ("example.nz/c/club").
    let webAddress: String?

    var id: String { "\(clubId)/\(invitationId)" }

    /// Where "Open in browser" goes; nil when the club has no address.
    var webURL: URL? {
        guard let webAddress, !webAddress.isEmpty else { return nil }
        return URL(string: "https://\(webAddress)")
    }
}

struct RespondToInviteResult: Decodable {
    /// True when accepting pairs the same two members again within an
    /// Individual series (plan §2). A warning, never a block.
    let repeatPartnerWarning: Bool?
}

struct ClaimResult: Decodable {
    /// Present when the claim joined the poster to the claimer's team.
    let team: Team?
    let repeatPartnerWarning: Bool?
}

/// `inviteMember` (plan §21 B15.1). Every answer is about this club only.
struct InviteMemberResult: Decodable {
    struct Booking: Decodable {
        let booked: Bool
        let reason: String?
    }

    /// `sent` | `addedToExisting` | `alreadyMember` | `reactivationRequested`.
    let outcome: String
    /// Present when the member asked to book the person for a session.
    let booking: Booking?
}

struct CreateVisitorResult: Decodable {
    let visitor: Visitor
    /// Non-blocking warnings, e.g. a display-name collision (plan §12.6).
    let warnings: [String]
}

/// `setBulkSoloStatus` (plan §21 B2).
struct BulkSoloStatusSkip: Decodable, Hashable {
    let sessionId: String
    let date: String
    /// Only `"booked"` today — a real pairing/team commitment is never overwritten.
    let reason: String
}

struct SetBulkSoloStatusResult: Decodable {
    /// Entries created/changed (or flipped to `cancelled` by `clear`).
    let updated: Int
    let skipped: [BulkSoloStatusSkip]
}

/// The iCal feed (plan §21 B1). `url` is nil when the member has never
/// created one; otherwise both forms are present.
struct IcalFeedResult: Decodable, Equatable {
    /// `https://…/ical/{token}.ics`
    let url: String?
    /// Same URL with scheme `webcal:` — what Apple Calendar subscribes to.
    let webcalUrl: String?
    let createdAt: String?
}

// MARK: - Callables

enum Api {

    // ---------------------------------------------------------------- auth

    /// Always resolves the same way whether or not the email is a known
    /// member (plan §8.2 step 2 — no enumeration).
    static func requestLoginCode(email: String) async throws {
        try await Callable.call("requestLoginCode", ["email": email])
    }

    static func verifyLoginCode(email: String, code: String) async throws -> VerifyLoginCodeResult {
        try await Callable.call("verifyLoginCode", ["email": email, "code": code],
                                as: VerifyLoginCodeResult.self)
    }

    /// Sets a password using the current session — no "sign in again" detour
    /// (plan §8.2, and an accessibility decision for elderly members).
    static func setPassword(_ password: String) async throws {
        try await Callable.call("setPassword", ["password": password])
    }

    /// Rotates the password to an unknowable value and clears `hasPassword`.
    /// Firebase cannot truly unset a password (plan §8.2).
    static func removePassword() async throws {
        try await Callable.call("removePassword", [:])
    }

    // ------------------------------------------------------------- profile

    static func updateMyContact(phone: String) async throws {
        try await Callable.call("updateMyContact", club: Club.current, ["phone": phone])
    }

    static func updateMyPrefs(_ prefs: NotificationPrefs) async throws {
        try await Callable.call("updateMyPrefs", [
            "push": prefs.push,
            "email": prefs.email,
            "reminders": prefs.reminders,
            "matchmakingAlerts": prefs.matchmakingAlerts,
            "digest": prefs.digest.rawValue,
            "reminderDaysBefore": prefs.reminderDaysBefore,
        ])
    }

    // ---------------------------------------------------------------- push

    static func registerDevice(token: String, label: String?) async throws {
        try await Callable.call("registerDevice", payload([
            "token": token,
            "platform": DevicePlatform.ios.rawValue,
            "label": label,
        ]))
    }

    static func unregisterDevice(token: String) async throws {
        try await Callable.call("unregisterDevice", ["token": token])
    }

    // ------------------------------------------------------------- invites

    static func sendInvite(
        scope: InviteScope,
        year: Int,
        sessionId: String?,
        seriesId: String?,
        toMemberId: String,
        message: String?
    ) async throws {
        try await Callable.call("sendInvite", club: Club.current, payload([
            "scope": scope.rawValue,
            "year": year,
            "toMemberId": toMemberId,
            // Only ever include the id that applies to this invite's scope.
            "sessionId": scope == .session ? sessionId : nil,
            "seriesId": scope == .series ? seriesId : nil,
            "message": message,
        ]))
    }

    @discardableResult
    static func respondToInvite(
        inviteId: String,
        accept: Bool,
        club: ClubPaths = Club.current
    ) async throws -> RespondToInviteResult {
        try await Callable.call("respondToInvite", club: club, ["inviteId": inviteId, "accept": accept],
                                as: RespondToInviteResult.self)
    }

    static func cancelInvite(inviteId: String, club: ClubPaths = Club.current) async throws {
        try await Callable.call("cancelInvite", club: club, ["inviteId": inviteId])
    }

    // ------------------------------------------------------------- entries

    static func setSoloStatus(year: Int, sessionId: String, status: SoloStatus, note: String?) async throws {
        try await Callable.call("setSoloStatus", club: Club.current, payload([
            "year": year,
            "sessionId": sessionId,
            "status": status.rawValue,
            "note": note,
        ]))
    }

    /// Withdraws a `looking_for_partner` / `available` listing. Deliberately
    /// has no on-behalf form server-side (plan §9.2 schema note).
    static func clearSoloStatus(year: Int, sessionId: String) async throws {
        try await Callable.call("clearSoloStatus", club: Club.current, ["year": year, "sessionId": sessionId])
    }

    /// Marks every matching session `available`/`unavailable`, or clears
    /// either, across all published years (plan §21 B2). The server expands
    /// the weekday/date filter, skips booked sessions (reported back), and
    /// caps at 200 matches with `failed-precondition` — narrow the range.
    static func setBulkSoloStatus(
        status: BulkAvailabilityStatus,
        weekdays: [Weekday],
        fromDate: String?,
        toDate: String?,
        club: ClubPaths = Club.current
    ) async throws -> SetBulkSoloStatusResult {
        try await Callable.call("setBulkSoloStatus", club: club, [
            "status": status.rawValue,
            "filter": payload([
                "weekdays": weekdays.map(\.rawValue),
                "fromDate": fromDate,
                "toDate": toDate,
            ]),
        ], as: SetBulkSoloStatusResult.self)
    }

    // ------------------------------------------------------ iCal feed (B1)

    static func getIcalFeed() async throws -> IcalFeedResult {
        try await Callable.call("getIcalFeed", club: Club.current, [:], as: IcalFeedResult.self)
    }

    static func createIcalFeed() async throws -> IcalFeedResult {
        try await Callable.call("createIcalFeed", club: Club.current, [:], as: IcalFeedResult.self)
    }

    /// Rotates the token: the old URL stops working immediately.
    static func rotateIcalFeed() async throws -> IcalFeedResult {
        try await Callable.call("rotateIcalFeed", club: Club.current, [:], as: IcalFeedResult.self)
    }

    static func removeIcalFeed() async throws {
        try await Callable.call("removeIcalFeed", club: Club.current, [:])
    }

    @discardableResult
    static func claimLookingForPartner(year: Int, sessionId: String, posterMemberId: String) async throws -> ClaimResult {
        try await Callable.call("claimLookingForPartner", club: Club.current, [
            "year": year,
            "sessionId": sessionId,
            "posterMemberId": posterMemberId,
        ], as: ClaimResult.self)
    }

    static func cancelEntry(entryId: String) async throws {
        try await Callable.call("cancelEntry", club: Club.current, ["entryId": entryId])
    }

    /// Marks the member's own notifications read with a direct Firestore
    /// write — the one client write the design permits (plan §2), enforced
    /// by rules (owner only; `read` boolean; short `readAt`; nothing else).
    /// The `markNotificationsRead` callable did the same thing behind a Cloud
    /// Run cold start of several seconds; the local write lands in the
    /// listener immediately (2026-11-17, with the web).
    static func markNotificationsRead(ids: [String]) async throws {
        let unique = Array(Set(ids))
        guard !unique.isEmpty else { return }
        let readAt = ISO8601DateFormatter().string(from: Date())
        // Firestore caps a batch at 500 operations; stay well inside it.
        for chunk in stride(from: 0, to: unique.count, by: 400) {
            let batch = FirebaseService.db.batch()
            for id in unique[chunk..<min(chunk + 400, unique.count)] {
                batch.setData(["read": true, "readAt": readAt],
                              forDocument: FirebaseService.db.document(Paths.notification(id)),
                              merge: true)
            }
            try await batch.commit()
        }
    }

    // ---------------------------------------------------------- the person

    /// "Clubs shown" on My card and Calendar (plan §21 B14.6). Person-level:
    /// the HIDDEN set is saved on the account, so it is the same on every
    /// device and a club joined later shows by default. The server keeps
    /// only the caller's own clubs and refuses to hide them all.
    static func setHiddenClubs(_ hiddenClubIds: [ClubId]) async throws {
        try await Callable.call("setHiddenClubs", ["hiddenClubIds": hiddenClubIds])
    }

    // ------------------------------------------------- invitations to join

    /// Invites someone to join the club, optionally booking them as the
    /// member's partner (a visitor booking) for one session.
    static func inviteMember(
        firstName: String,
        lastName: String,
        email: String,
        book: (year: Int, sessionId: String)?
    ) async throws -> InviteMemberResult {
        var data: [String: Any] = ["firstName": firstName, "lastName": lastName, "email": email]
        if let book { data["book"] = ["year": book.year, "sessionId": book.sessionId] }
        return try await Callable.call("inviteMember", club: Club.current, data, as: InviteMemberResult.self)
    }

    static func withdrawMemberInvitation(invitationId: String) async throws {
        try await Callable.call("withdrawMemberInvitation", club: Club.current, ["invitationId": invitationId])
    }

    // ------------------------------------------------------------ visitors

    static func createVisitor(
        displayName: String,
        email: String?,
        phone: String?,
        notes: String?,
        courtesyEmails: Bool
    ) async throws -> CreateVisitorResult {
        try await Callable.call("createVisitor", club: Club.current, payload([
            "displayName": displayName,
            "email": email,
            "phone": phone,
            "notes": notes,
            "courtesyEmails": courtesyEmails,
        ]), as: CreateVisitorResult.self)
    }

    static func updateVisitor(
        visitorId: String,
        displayName: String?,
        email: String?,
        phone: String?,
        notes: String?,
        courtesyEmails: Bool?
    ) async throws {
        try await Callable.call("updateVisitor", club: Club.current, payload([
            "visitorId": visitorId,
            "displayName": displayName,
            "email": email,
            "phone": phone,
            "notes": notes,
            "courtesyEmails": courtesyEmails,
        ]))
    }

    static func deleteVisitor(visitorId: String) async throws {
        try await Callable.call("deleteVisitor", club: Club.current, ["visitorId": visitorId])
    }

    static func signUpWithVisitor(
        scope: InviteScope,
        year: Int,
        sessionId: String?,
        seriesId: String?,
        visitorId: String
    ) async throws {
        try await Callable.call("signUpWithVisitor", club: Club.current, payload([
            "scope": scope.rawValue,
            "year": year,
            "visitorId": visitorId,
            "sessionId": scope == .session ? sessionId : nil,
            "seriesId": scope == .series ? seriesId : nil,
        ]))
    }

    // --------------------------------------------------------- substitutes

    static func setSubstitute(entryId: String, substitute: PartnerRefInput, coverFor: CoverFor) async throws {
        try await Callable.call("setSubstitute", club: Club.current, [
            "entryId": entryId,
            "substitute": substitute.payload,
            "coverFor": coverFor.rawValue,
        ])
    }

    static func clearSubstitute(entryId: String) async throws {
        try await Callable.call("clearSubstitute", club: Club.current, ["entryId": entryId])
    }

    // --------------------------------------------------------------- teams

    static func createTeam(year: Int, seriesId: String, name: String?) async throws {
        try await Callable.call("createTeam", club: Club.current, payload([
            "year": year,
            "seriesId": seriesId,
            "name": name,
        ]))
    }

    static func inviteToTeam(teamId: String, toMemberId: String, message: String?) async throws {
        try await Callable.call("inviteToTeam", club: Club.current, payload([
            "teamId": teamId,
            "toMemberId": toMemberId,
            "message": message,
        ]))
    }

    static func addVisitorToTeam(teamId: String, visitorId: String) async throws {
        try await Callable.call("addVisitorToTeam", club: Club.current, ["teamId": teamId, "visitorId": visitorId])
    }

    static func removeVisitorFromTeam(teamId: String, visitorId: String) async throws {
        try await Callable.call("removeVisitorFromTeam", club: Club.current, ["teamId": teamId, "visitorId": visitorId])
    }

    static func leaveTeam(teamId: String) async throws {
        try await Callable.call("leaveTeam", club: Club.current, ["teamId": teamId])
    }

    static func removeFromTeam(teamId: String, ref: PartnerRefInput) async throws {
        try await Callable.call("removeFromTeam", club: Club.current, ["teamId": teamId, "ref": ref.payload])
    }

    /// Sends a `kind: 'captaincy'` invite — the captaincy only changes once
    /// the other member accepts (plan §9.2).
    static func transferCaptaincy(teamId: String, toMemberId: String) async throws {
        try await Callable.call("transferCaptaincy", club: Club.current, ["teamId": teamId, "toMemberId": toMemberId])
    }

    static func disbandTeam(teamId: String) async throws {
        try await Callable.call("disbandTeam", club: Club.current, ["teamId": teamId])
    }

    static func addTeamSessionSubstitute(teamId: String, sessionId: String, ref: PartnerRefInput) async throws {
        try await Callable.call("addTeamSessionSubstitute", club: Club.current, [
            "teamId": teamId,
            "sessionId": sessionId,
            "ref": ref.payload,
        ])
    }

    static func clearTeamSessionSubstitute(teamId: String, sessionId: String, ref: PartnerRefInput) async throws {
        try await Callable.call("clearTeamSessionSubstitute", club: Club.current, [
            "teamId": teamId,
            "sessionId": sessionId,
            "ref": ref.payload,
        ])
    }
}
