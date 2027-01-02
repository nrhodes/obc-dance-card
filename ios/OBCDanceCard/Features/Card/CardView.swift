//
//  CardView.swift
//  My Dance Card — the Swift counterpart of `web/src/screens/HomeScreen.tsx`.
//
//  Reads the shared `MyEntriesStore` (plan §21 B2/B4 — one live `entries`
//  listener shared with the Calendar), then splits that list into "upcoming"
//  (grouped by weekday → series, year-qualified per plan §21 B3) and a
//  collapsed "Past" client-side.
//

import FirebaseFirestore
import SwiftUI

/// The card only needs the teams its own entries point at — not the
/// club-wide `TeamsStore` — because a past entry may belong to a team that
/// has since disbanded and dropped out of that store's query.
@MainActor
final class CardTeamsModel: ObservableObject {
    @Published private(set) var teams: [Team] = []

    /// Firestore caps an `in` query at 30 values; the card never spans more
    /// teams than a member could join in a season.
    private static let maxTeamIds = 10

    private var listener: ListenerRegistration?
    private var currentIds: [String] = []
    private var currentCohort: MemberCohort?

    /// Nil follows the club in view; set for one of the person's other clubs.
    private let fixedClub: ClubPaths?

    init(club: ClubPaths? = nil) {
        fixedClub = club
    }

    /// `cohort` is the signed-in member's own (plan §8.1): the `teams` rule
    /// can only prove an id-in query that is also cohort-scoped.
    func refresh(entries: [Entry], cohort: MemberCohort?) {
        let ids = Array(Set(entries.compactMap(\.teamId))).sorted().prefix(Self.maxTeamIds).map { $0 }
        guard ids != currentIds || cohort != currentCohort else { return }
        currentIds = ids
        currentCohort = cohort
        listener?.remove()
        listener = nil
        guard !ids.isEmpty, let cohort else { teams = []; return }
        listener = FirebaseService.db.collection((fixedClub ?? Club.current).teams)
            .whereField(FieldPath.documentID(), in: ids)
            .whereField("cohort", isEqualTo: cohort.rawValue)
            .addSnapshotListener { [weak self] snap, err in
                Task { @MainActor in
                    guard let self else { return }
                    self.teams = err == nil ? (snap?.documents.compactMap { try? $0.data(as: Team.self) } ?? []) : []
                }
            }
    }

    func stop() {
        listener?.remove()
        listener = nil
        currentIds = []
        teams = []
    }
}

struct CardView: View {
    @EnvironmentObject private var auth: AuthModel
    @EnvironmentObject private var programme: ProgrammeStore
    @EnvironmentObject private var myEntries: MyEntriesStore
    @EnvironmentObject private var router: Router
    @EnvironmentObject private var clubs: ClubsModel
    @EnvironmentObject private var otherClubs: OtherClubsDataStore
    @EnvironmentObject private var invites: InvitesStore
    @EnvironmentObject private var otherInvites: OtherClubsInvitesStore
    @StateObject private var teamsModel = CardTeamsModel()

    @State private var pastOpen = false

    private static let pastLimit = 10

    private var today: String { NZDate.today() }

    /// The club in view, from the app-level stores.
    private var currentSlice: ClubSlice {
        ClubSlice(
            clubId: clubs.currentClubId,
            weekdays: programme.weekdays,
            series: programme.series,
            sessions: programme.sessions,
            entries: myEntries.entries,
            teams: teamsModel.teams
        )
    }

    /// The clubs being shown, in the person's club order (plan §21 B14.6).
    /// For a one-club person that is the current club alone, exactly as
    /// before clubs existed. A club whose first data has not arrived is
    /// left out until it does (`waiting`).
    private var shownIds: [ClubId] {
        clubs.shownClubIds.isEmpty ? [clubs.currentClubId] : clubs.shownClubIds
    }

    /// Each carries the person's pending invites at that club, so a booking
    /// made with someone before they joined reads "waiting for them to
    /// confirm" until they answer (plan §21 B15.1).
    private var slices: [ClubSlice] {
        shownIds.compactMap { clubId -> ClubSlice? in
            if clubId == clubs.currentClubId { return currentSlice.withOutgoingInvites(invites.outgoing) }
            return otherClubs.slice(clubId)?.withOutgoingInvites(
                otherInvites.outgoing.filter { $0.clubId == clubId }.map(\.invite)
            )
        }
    }

    private var waiting: Bool {
        shownIds.contains { $0 != clubs.currentClubId && otherClubs.slice($0) == nil }
    }

    /// True when rows need to say which club they are at.
    private var multi: Bool { shownIds != [clubs.currentClubId] }

    private var upcoming: [MergedWeekdayGroup] {
        let ahead = slices.map { $0.filteringEntries { $0.date >= today } }
        return MergedLogic.mergeCardGroups(ahead, clashes: MergedLogic.findClashes(ahead))
    }

    private var past: [MergedCardRow] {
        Array(MergedLogic.mergePastRows(slices.map { $0.filteringEntries { $0.date < today } })
            .prefix(Self.pastLimit))
    }

    private var hasClash: Bool {
        upcoming.contains { $0.groups.contains { $0.rows.contains(where: \.clash) } }
    }

    private var loading: Bool { programme.loading || myEntries.loading || waiting }

    private func shortName(_ clubId: ClubId) -> String {
        clubs.clubs.first { $0.id == clubId }?.shortName ?? clubId
    }

    var body: some View {
        List {
            if let error = myEntries.error {
                Section { Text(error.message).foregroundStyle(.secondary) }
            }

            if clubs.clubs.count > 1 {
                Section { ClubsShownRow() }
            }

            if !loading && hasClash {
                Section {
                    Text("You are booked at two clubs at the same time. The sessions are marked “Clash” below.")
                        .foregroundStyle(.red)
                }
            }

            if loading {
                Section { ProgressView("Loading…") }
            } else if upcoming.allSatisfy({ $0.groups.isEmpty }) {
                Section {
                    Text("Nothing on your card yet—open the Programme to sign up.")
                        .foregroundStyle(.secondary)
                }
            } else {
                ForEach(upcoming) { weekdayGroup in
                    Section(weekdayGroup.label) {
                        ForEach(weekdayGroup.groups) { group in
                            if !group.title.isEmpty || multi {
                                HStack {
                                    Text(group.title)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                    if multi { Badge(text: shortName(group.clubId)) }
                                }
                            }
                            ForEach(group.rows) { row in
                                cardRow(row)
                            }
                        }
                    }
                }
            }

            Section {
                DisclosureGroup("Past sessions", isExpanded: $pastOpen) {
                    if past.isEmpty {
                        Text("No past sessions yet.").foregroundStyle(.secondary)
                    } else {
                        ForEach(past) { row in
                            cardRow(row, showTitle: true)
                        }
                    }
                }
            }
        }
        .navigationTitle(auth.member.map { "Hello, \($0.firstName)" } ?? "My card")
        .navigationBarTitleDisplayMode(.large)
        .onAppear { teamsModel.refresh(entries: myEntries.entries, cohort: auth.member?.cohort) }
        .onChange(of: myEntries.entries) { _, entries in teamsModel.refresh(entries: entries, cohort: auth.member?.cohort) }
        .onChange(of: auth.member?.cohort) { _, cohort in teamsModel.refresh(entries: myEntries.entries, cohort: cohort) }
    }

    @ViewBuilder
    private func cardRow(_ merged: MergedCardRow, showTitle: Bool = false) -> some View {
        let row = merged.row
        Button {
            // A session at another club opens in that club: it becomes the club in view.
            if merged.clubId != clubs.currentClubId {
                router.popToRoots()
                clubs.select(merged.clubId)
            }
            router.openSession(year: row.entry.year, sessionId: row.entry.sessionId, from: .card)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(Fmt.date(row.date)).font(.body.weight(.medium))
                    if row.isTeam {
                        Badge(text: "Team")
                    }
                    // Past rows have no series heading to carry the club's name.
                    if showTitle && multi {
                        Badge(text: shortName(merged.clubId))
                    }
                    if merged.clash {
                        Text("Clash")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2)
                            .foregroundStyle(.white)
                            .background(Color.red, in: Capsule())
                    }
                }
                if showTitle {
                    Text(row.title).font(.subheadline).foregroundStyle(.secondary)
                }
                Text(row.statusText).font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens this session")
    }
}
