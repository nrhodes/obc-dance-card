//
//  ClubsModel.swift
//  Decides which club the app is showing (plan §21 B14) — the Swift
//  counterpart of `web/src/club/ClubProvider.tsx` and `clubChoice.ts`.
//
//  The signed-in person's clubs come from `users/{uid}.clubIds`, which the
//  server maintains. With one club there is nothing to choose and nothing
//  extra on screen. With several, Profile offers a switcher; the choice is
//  remembered per person on this device.
//
//  Every screen shows the current club only. (The web merges a person's
//  clubs into My card and Calendar; that is not built here yet.)
//
//  `AuthModel` waits for this before reading the person's membership: it
//  reads their membership of the *current* club, so the club has to be known
//  first. Showing the default club for a moment would tell a member of
//  another club that they are not a member at all.
//

import FirebaseFirestore
import Foundation

/// Pure helpers, separate from the model so they can be tested without Firebase.
enum ClubChoice {
    /// The club to show: the person's remembered choice when they still
    /// belong to it; otherwise the default club when they belong to that;
    /// otherwise their first club. With no clubs at all (not a member
    /// anywhere, or the list could not be read) the default club stands in —
    /// nothing is readable in that state anyway.
    static func choose(clubIds: [ClubId], preferred: ClubId?) -> ClubId {
        if let preferred, clubIds.contains(preferred) { return preferred }
        if clubIds.contains(Club.defaultClubId) { return Club.defaultClubId }
        return clubIds.first ?? Club.defaultClubId
    }

    static func storageKey(uid: String) -> String { "obc.currentClub.\(uid)" }
}

/// What the switcher needs from a club's record.
struct ClubSummary: Identifiable, Hashable {
    var id: ClubId
    /// The club's display name, or its id until the club record has loaded.
    var name: String
    var shortName: String
}

@MainActor
final class ClubsModel: ObservableObject {
    /// The clubs the signed-in person is an active member of. Empty when signed out.
    @Published private(set) var clubs: [ClubSummary] = []
    @Published private(set) var currentClubId: ClubId = Club.defaultClubId

    /// The person whose clubs these are; nil when signed out.
    private(set) var uid: String?

    /// Called once the current club is first known for a person, and again
    /// whenever it changes. `Club.current` has already been set.
    var onCurrentClub: (() -> Void)?

    private var listener: ListenerRegistration?
    private var clubIds: [ClubId] = []
    private var names: [ClubId: (name: String, shortName: String)] = [:]
    private var resolved = false

    var currentClub: ClubSummary? { clubs.first { $0.id == currentClubId } }

    func start(uid: String) {
        stop()
        self.uid = uid
        listener = FirebaseService.db.document(Paths.user(uid))
            .addSnapshotListener { [weak self] snapshot, error in
                Task { @MainActor in
                    guard let self, self.uid == uid else { return }
                    if let error {
                        // Could not read the list. Before anything is known,
                        // carry on with the default club rather than block
                        // the app: `AuthModel` reports any real problem.
                        // Afterwards keep what we have; the listener retries.
                        logSubscriptionFailure("user_clubs", error)
                        if !self.resolved { self.apply(clubIds: []) }
                        return
                    }
                    self.apply(clubIds: snapshot?.data()?["clubIds"] as? [String] ?? [])
                }
            }
    }

    func stop() {
        listener?.remove()
        listener = nil
        uid = nil
        clubIds = []
        clubs = []
        resolved = false
        currentClubId = Club.defaultClubId
        Club.select(Club.defaultClubId)
    }

    /// Show another of the person's clubs, and remember it on this device.
    func select(_ clubId: ClubId) {
        guard let uid, clubIds.contains(clubId), clubId != currentClubId else { return }
        UserDefaults.standard.set(clubId, forKey: ClubChoice.storageKey(uid: uid))
        setCurrent(clubId)
    }

    /// True when `clubId` is one of the person's clubs.
    func isMine(_ clubId: ClubId) -> Bool { clubIds.contains(clubId) }

    private func apply(clubIds: [ClubId]) {
        guard let uid else { return }
        self.clubIds = clubIds
        rebuild()
        loadNames()
        let preferred = UserDefaults.standard.string(forKey: ClubChoice.storageKey(uid: uid))
        let chosen = ClubChoice.choose(clubIds: clubIds, preferred: preferred)
        if !resolved || chosen != currentClubId {
            resolved = true
            setCurrent(chosen)
        }
    }

    private func setCurrent(_ clubId: ClubId) {
        Club.select(clubId)
        currentClubId = clubId
        onCurrentClub?()
    }

    private func rebuild() {
        clubs = clubIds.map { id in
            ClubSummary(id: id, name: names[id]?.name ?? id, shortName: names[id]?.shortName ?? id)
        }
    }

    /// Club names, for the switcher. Only clubs the person belongs to are readable.
    private func loadNames() {
        for clubId in clubIds where names[clubId] == nil {
            FirebaseService.db.document(ClubPaths(clubId: clubId).club).getDocument { [weak self] snapshot, _ in
                Task { @MainActor in
                    // On failure the id is shown instead; not worth an error state.
                    guard let self, let name = snapshot?.data()?["name"] as? String, !name.isEmpty else { return }
                    let short = snapshot?.data()?["shortName"] as? String
                    self.names[clubId] = (name, (short?.isEmpty == false) ? short! : name)
                    self.rebuild()
                }
            }
        }
    }
}
