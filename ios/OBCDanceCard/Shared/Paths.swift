//
//  Paths.swift
//  Canonical Firestore collection/document paths — the Swift mirror of
//  `shared/src/paths.ts`. Using these keeps path strings identical between
//  the security rules, Cloud Functions, and both clients.
//
//  Two families (plan §21 B14.2), exactly as in the TypeScript:
//
//   * `ClubPaths` — everything a club owns: members, programme, entries,
//     invites, teams, visitors. Reached through `Club.current`.
//   * `Paths` — what belongs to the person whatever clubs they are in:
//     `userPrivate` and notifications.
//
//  Stage 1b (plan §21 B14.8) moved the data: club-owned collections live
//  under `clubs/{clubId}/…` and `memberPrivate` became `userPrivate`.
//
//  Only the collections a member client actually reads are listed. The
//  server-only ones (`auditLog`, `emailCodes`, `rateLimits`, `imports`,
//  `integrity`) are deliberately absent: rules deny them to every client, so
//  a path builder for them here would only invite an attempt.
//

import Foundation

/// Stable, URL-safe club slug. Chosen at club creation and never renamed.
typealias ClubId = String

/// Path builders for one club's data.
struct ClubPaths: Equatable {
    let clubId: ClubId

    /// Everything a club owns lives under `clubs/{clubId}/`.
    private var root: String { "clubs/\(clubId)/" }

    var members: String { "\(root)members" }
    func member(_ memberId: String) -> String { "\(root)members/\(memberId)" }

    var visitors: String { "\(root)visitors" }
    func visitor(_ visitorId: String) -> String { "\(root)visitors/\(visitorId)" }

    var teams: String { "\(root)teams" }
    func team(_ teamId: String) -> String { "\(root)teams/\(teamId)" }

    var programmes: String { "\(root)programmes" }
    func programme(_ year: Int) -> String { "\(root)programmes/\(year)" }

    func weekdays(_ year: Int) -> String { "\(root)programmes/\(year)/weekdays" }
    func series(_ year: Int) -> String { "\(root)programmes/\(year)/series" }
    func sessions(_ year: Int) -> String { "\(root)programmes/\(year)/sessions" }

    var entries: String { "\(root)entries" }
    func entry(_ entryId: String) -> String { "\(root)entries/\(entryId)" }

    /// The club's own record (`clubs/{clubId}`): its name and settings.
    var club: String { "clubs/\(clubId)" }

    /// Invitations to join the club (plan §21 B15.1). A member may read only
    /// the ones carrying their own id in `inviterMemberIds`.
    var memberInvitations: String { "\(root)memberInvitations" }

    var invites: String { "\(root)invites" }
    func invite(_ inviteId: String) -> String { "\(root)invites/\(inviteId)" }

    /// Adds this club's id to a callable payload, unless the caller already
    /// named a club. Club-scoped callables act in the club they are told to
    /// (`clubId` in `shared/src/schemas.ts`).
    func stamping(_ payload: [String: Any]) -> [String: Any] {
        var out = payload
        if out["clubId"] == nil { out["clubId"] = clubId }
        return out
    }
}

/// Which club the app is showing.
///
/// `current` is set by `ClubsModel` from the signed-in person's memberships
/// and their remembered choice, and by nothing else. Callables read it when
/// they are issued and the stores when they subscribe, so after a switch the
/// app re-subscribes everything (`OBCDanceCardApp`).
enum Club {
    /// The original club — `DEFAULT_CLUB_ID` in `shared/src/paths.ts`. It
    /// stands in while signed out, and is preferred for someone who has
    /// made no choice and belongs to it.
    static let defaultClubId: ClubId = "orewa"

    private(set) static var current = ClubPaths(clubId: defaultClubId)

    /// For `ClubsModel` only.
    static func select(_ clubId: ClubId) {
        current = ClubPaths(clubId: clubId)
    }
}

/// Person-level paths: not owned by any one club.
enum Paths {
    /// The person's private record (login email, devices, prefs, iCal token).
    /// Was `memberPrivate/{memberId}` before stage 1b; the Swift model keeps
    /// the name `MemberPrivate`.
    /// The person's public index: which clubs they belong to (`clubIds`),
    /// maintained by the server and readable by them alone.
    static func user(_ uid: String) -> String { "users/\(uid)" }

    static let userPrivates = "userPrivate"
    static func userPrivate(_ uid: String) -> String { "userPrivate/\(uid)" }

    static let notifications = "notifications"
    static func notification(_ id: String) -> String { "notifications/\(id)" }
}
