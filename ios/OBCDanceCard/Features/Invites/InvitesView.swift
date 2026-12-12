//
//  InvitesView.swift
//  Invites inbox — the counterpart of `web/src/screens/InvitesScreen.tsx`.
//  Incoming pending invites (Accept/Decline; Confirm for a session booked
//  before the member joined), outgoing pending ones
//  (Withdraw), and the last ten resolved invites, read-only. Every mutation
//  goes through `respondToInvite` / `cancelInvite` (plan §3.3).
//
//  The inbox lists invites from EVERY club the person belongs to (plan §21
//  B14.6), newest first: the current club's from `InvitesStore`, the others'
//  from `OtherClubsInvitesStore`. Someone in several clubs sees the club's
//  name on each row; a one-club person sees no change. Accept, decline and
//  withdraw are sent to the invite's own club without switching. Another
//  club's rows are described from that club's own names, sessions and teams,
//  fetched once each (`OtherClubInviteDetails`) and only for invites on show.
//

import SwiftUI

struct InvitesView: View {
    @EnvironmentObject private var invites: InvitesStore
    @EnvironmentObject private var directory: MembersDirectoryStore
    @EnvironmentObject private var programme: ProgrammeStore
    @EnvironmentObject private var teams: TeamsStore
    @EnvironmentObject private var otherInvites: OtherClubsInvitesStore
    @EnvironmentObject private var clubs: ClubsModel

    @StateObject private var details = OtherClubInviteDetails()

    @State private var busyId: String?
    @State private var errorById: [String: String] = [:]
    @State private var notice: String?

    var body: some View {
        List {
            if let notice {
                Section { Text(notice).foregroundStyle(.green) }
            }
            if let error = invites.error {
                Section { Text(error.message).foregroundStyle(.secondary) }
            }

            Section("Incoming") {
                if invites.loading {
                    ProgressView()
                } else if incoming.isEmpty {
                    Text("No invites waiting for you.").foregroundStyle(.secondary)
                }
                if !invites.loading && toConfirm.count > 1 {
                    Button(busyId == Self.allBusy
                           ? "Confirming…"
                           : "Confirm all \(toConfirm.count) booked before you joined") {
                        Task { await confirmAll() }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(busyId != nil)
                }
                ForEach(incoming) { item in
                    incomingRow(item)
                }
            }

            Section("Sent") {
                if !invites.loading && outgoing.isEmpty {
                    Text("You have no pending invites out.").foregroundStyle(.secondary)
                }
                ForEach(outgoing) { item in
                    outgoingRow(item)
                }
            }

            // A header view rather than `Section("…")`: the string form
            // truncates to "RECENTLY RESOLV…" at accessibility text sizes.
            Section {
                if !invites.loading && resolved.isEmpty {
                    Text("Nothing yet.").foregroundStyle(.secondary)
                }
                ForEach(resolved) { item in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(nameOf(item, item.invite.fromMemberId)) & \(nameOf(item, item.invite.toMemberId))—"
                             + "\(scopeLabel(item.invite))—\(item.invite.status.rawValue)")
                            .font(.subheadline)
                        clubBadge(item)
                    }
                }
            } header: {
                Text("Recently resolved").fixedSize(horizontal: false, vertical: true)
            }
        }
        .navigationTitle("Invites")
        .task(id: otherClubItems.map(\.id)) { details.load(otherClubItems) }
    }

    // MARK: - Every club's invites, merged

    private func mine(_ invites: [Invite]) -> [ClubInvite] {
        invites.map { ClubInvite(clubId: clubs.currentClubId, invite: $0) }
    }

    private var incoming: [ClubInvite] {
        (mine(invites.incoming) + otherInvites.incoming)
            .sorted { ($0.invite.createdAt ?? "") > ($1.invite.createdAt ?? "") }
    }

    private var outgoing: [ClubInvite] {
        (mine(invites.outgoing) + otherInvites.outgoing)
            .sorted { ($0.invite.createdAt ?? "") > ($1.invite.createdAt ?? "") }
    }

    private var resolved: [ClubInvite] {
        Array((mine(invites.resolved) + otherInvites.resolved)
            .sorted { ($0.invite.updatedAt ?? "") > ($1.invite.updatedAt ?? "") }
            .prefix(10))
    }

    private var otherClubItems: [ClubInvite] {
        otherInvites.incoming + otherInvites.outgoing + otherInvites.resolved
    }

    private func isCurrentClub(_ item: ClubInvite) -> Bool { item.clubId == clubs.currentClubId }

    /// Which club a row is from: only for someone in more than one.
    @ViewBuilder
    private func clubBadge(_ item: ClubInvite) -> some View {
        if clubs.clubs.count > 1 {
            Badge(text: clubs.clubs.first { $0.id == item.clubId }?.shortName ?? item.clubId)
        }
    }

    private func nameOf(_ item: ClubInvite, _ memberId: String) -> String {
        isCurrentClub(item) ? directory.nameOf(memberId) : details.name(item.clubId, memberId)
    }

    private func sessionDate(_ item: ClubInvite, _ sessionId: String) -> String? {
        isCurrentClub(item)
            ? programme.session(id: sessionId)?.date
            : details.sessionDate(item.clubId, year: item.invite.year, sessionId: sessionId)
    }

    // MARK: - Rows

    @ViewBuilder
    private func incomingRow(_ item: ClubInvite) -> some View {
        let invite = item.invite
        VStack(alignment: .leading, spacing: 6) {
            Text(headline(item)).font(.body.weight(.semibold))
            clubBadge(item)
            if invite.scope != .team {
                Text(scopeLabel(invite)).font(.subheadline).foregroundStyle(.secondary)
            }
            if !invite.sessionIds.isEmpty {
                Text(datesLabel(item)).font(.subheadline).foregroundStyle(.secondary)
            }
            if let message = invite.message, !message.isEmpty {
                Text("“\(message)”").font(.subheadline)
            }
            Text("Expires \(Fmt.dateTime(invite.expiresAt))")
                .font(.footnote).foregroundStyle(.secondary)
            if let error = errorById[item.id] {
                Text(error).foregroundStyle(.red).font(.subheadline)
            }
            HStack {
                Button(invite.replacesVisitorId != nil ? "Confirm" : "Accept") { Task { await respond(item, accept: true) } }
                    .buttonStyle(.borderedProminent)
                Button("Decline") { Task { await respond(item, accept: false) } }
                    .buttonStyle(.bordered)
            }
            .disabled(busyId == item.id || busyId == Self.allBusy)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func outgoingRow(_ item: ClubInvite) -> some View {
        let invite = item.invite
        VStack(alignment: .leading, spacing: 6) {
            Text("Invited \(nameOf(item, invite.toMemberId))—\(scopeLabel(invite))")
            clubBadge(item)
            if !invite.sessionIds.isEmpty {
                Text(datesLabel(item)).font(.subheadline).foregroundStyle(.secondary)
            }
            if let error = errorById[item.id] {
                Text(error).foregroundStyle(.red).font(.subheadline)
            }
            Button("Withdraw") { Task { await withdraw(item) } }
                .buttonStyle(.bordered)
                .disabled(busyId == item.id)
        }
        .padding(.vertical, 4)
    }

    // MARK: - Labels (mirrors the web screen's helpers)

    private func scopeLabel(_ invite: Invite) -> String {
        switch invite.scope {
        case .team:
            let n = invite.sessionIds.count
            return n > 0 ? "whole series: \(Fmt.pluralised(n, "session"))" : "captaincy offer"
        case .series:
            return "whole series: \(Fmt.pluralised(invite.sessionIds.count, "session"))"
        case .session:
            return "single session"
        }
    }

    private func datesLabel(_ item: ClubInvite) -> String {
        item.invite.sessionIds
            .compactMap { sid in sessionDate(item, sid) }
            .sorted()
            .map(Fmt.date)
            .joined(separator: ", ")
    }

    /// "Team invite from <captain> — <team name> (<series>)" /
    /// "<name> wants you to be captain of <team>" (plan §12A.3).
    private func headline(_ item: ClubInvite) -> String {
        let invite = item.invite
        let from = nameOf(item, invite.fromMemberId)
        guard invite.scope == .team else {
            // A session booked with them before they joined, now theirs to confirm (plan §21 B15.1).
            return invite.replacesVisitorId != nil
                ? "\(from) booked to play with you before you joined"
                : "\(from) invited you"
        }
        let teamName = invite.teamId.flatMap { teamId in
            isCurrentClub(item) ? teams.team(id: teamId)?.name : details.teamName(item.clubId, teamId)
        } ?? "a team"
        if invite.kind == .captaincy {
            return "\(from) wants you to be captain of \(teamName)"
        }
        // Year from the invite's own first session (plan §21 B3): `seriesId`
        // repeats across years, so a bare id lookup could name the wrong year's series.
        let seriesName: String?
        if isCurrentClub(item) {
            let year = invite.sessionIds.first.flatMap { programme.session(id: $0)?.year }
            seriesName = invite.seriesId.flatMap { id in
                programme.series.first { $0.id == id && (year == nil || $0.year == year) }?.name
            }
        } else {
            seriesName = invite.seriesId.flatMap { details.seriesName(item.clubId, year: invite.year, seriesId: $0) }
        }
        return "Team invite from \(from)—\(teamName)" + (seriesName.map { " (\($0))" } ?? "")
    }

    // MARK: - Actions

    /// `busyId` while "Confirm all" runs; no invite has this id.
    private static let allBusy = "all"

    /// Sessions booked before they joined: each can be answered alone, or all confirmed at once.
    private var toConfirm: [ClubInvite] {
        incoming.filter { $0.invite.replacesVisitorId != nil }
    }

    private func confirmAll() async {
        let pending = toConfirm
        busyId = Self.allBusy
        notice = nil
        for item in pending {
            errorById[item.id] = nil
            do {
                _ = try await Api.respondToInvite(
                    inviteId: item.invite.id, accept: true, club: ClubPaths(clubId: item.clubId))
            } catch {
                errorById[item.id] = ErrorMapper.action(error)
            }
        }
        busyId = nil
    }

    /// Sent to the invite's own club, whichever club is in view.
    private func respond(_ item: ClubInvite, accept: Bool) async {
        busyId = item.id
        errorById[item.id] = nil
        notice = nil
        do {
            let result = try await Api.respondToInvite(
                inviteId: item.invite.id, accept: accept, club: ClubPaths(clubId: item.clubId))
            if result.repeatPartnerWarning == true {
                notice = "You've already played with \(nameOf(item, item.invite.fromMemberId)) in this individual series."
            }
        } catch {
            errorById[item.id] = ErrorMapper.action(error)
        }
        busyId = nil
    }

    private func withdraw(_ item: ClubInvite) async {
        busyId = item.id
        errorById[item.id] = nil
        notice = nil
        do {
            try await Api.cancelInvite(inviteId: item.invite.id, club: ClubPaths(clubId: item.clubId))
        } catch {
            errorById[item.id] = ErrorMapper.action(error)
        }
        busyId = nil
    }
}

// MARK: - Another club's names, dates and teams

/// What a row needs to describe an invite from a club that is not in view:
/// the two members' names, the sessions' dates, the team's and the series'
/// names. Each is one document read from that club, made once and kept while
/// the Invites screen is open. Nothing is read for a club with no invite on
/// show. Until an answer arrives a name reads "A member" and a date is left
/// out, exactly as for a member the directory has not loaded.
@MainActor
final class OtherClubInviteDetails: ObservableObject {
    @Published private var memberNames: [String: String] = [:]
    @Published private var sessionDates: [String: String] = [:]
    @Published private var teamNames: [String: String] = [:]
    @Published private var seriesNames: [String: String] = [:]

    private var asked: Set<String> = []

    func name(_ clubId: ClubId, _ memberId: String) -> String {
        memberNames["\(clubId)/\(memberId)"] ?? "A member"
    }

    func sessionDate(_ clubId: ClubId, year: Int, sessionId: String) -> String? {
        sessionDates["\(clubId)/\(year)/\(sessionId)"]
    }

    func teamName(_ clubId: ClubId, _ teamId: String) -> String? {
        teamNames["\(clubId)/\(teamId)"]
    }

    func seriesName(_ clubId: ClubId, year: Int, seriesId: String) -> String? {
        seriesNames["\(clubId)/\(year)/\(seriesId)"]
    }

    func load(_ items: [ClubInvite]) {
        for item in items {
            let cp = ClubPaths(clubId: item.clubId)
            let invite = item.invite
            for memberId in [invite.fromMemberId, invite.toMemberId] where !memberId.isEmpty {
                let key = "\(item.clubId)/\(memberId)"
                fetch("m:\(key)", cp.member(memberId)) { [weak self] data in
                    let first = data["firstName"] as? String ?? ""
                    let last = data["lastName"] as? String ?? ""
                    let full = "\(first) \(last)".trimmingCharacters(in: .whitespaces)
                    if !full.isEmpty { self?.memberNames[key] = full }
                }
            }
            for sessionId in invite.sessionIds {
                let key = "\(item.clubId)/\(invite.year)/\(sessionId)"
                fetch("s:\(key)", "\(cp.sessions(invite.year))/\(sessionId)") { [weak self] data in
                    if let date = data["date"] as? String { self?.sessionDates[key] = date }
                }
            }
            if let teamId = invite.teamId {
                let key = "\(item.clubId)/\(teamId)"
                fetch("t:\(key)", cp.team(teamId)) { [weak self] data in
                    if let name = data["name"] as? String { self?.teamNames[key] = name }
                }
            }
            if let seriesId = invite.seriesId {
                let key = "\(item.clubId)/\(invite.year)/\(seriesId)"
                fetch("r:\(key)", "\(cp.series(invite.year))/\(seriesId)") { [weak self] data in
                    if let name = data["name"] as? String { self?.seriesNames[key] = name }
                }
            }
        }
    }

    private func fetch(_ key: String, _ path: String, _ assign: @escaping @MainActor ([String: Any]) -> Void) {
        guard asked.insert(key).inserted else { return }
        FirebaseService.db.document(path).getDocument { snapshot, _ in
            // A read that fails leaves the placeholder; not worth an error state.
            guard let data = snapshot?.data() else { return }
            Task { @MainActor in assign(data) }
        }
    }
}
