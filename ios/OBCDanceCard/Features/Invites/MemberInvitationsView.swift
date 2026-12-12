//
//  MemberInvitationsView.swift
//  Inviting someone to join the club (plan §21 B15.1) — the counterpart of
//  the web's `memberInvitations/InviteMemberDialog.tsx`,
//  `MyInvitationsCard.tsx` and `status.ts`. Copy is kept word-for-word with
//  the web so a member who uses both reads the same sentence.
//
//  A member gives a first name, a last name and an email address, and
//  nothing else: it is someone else's data. The list shows only what the
//  member typed themselves; what the invited person went on to tell the club
//  is not theirs to see. Accepting and approving stay on the web.
//

import SwiftUI

// MARK: - Logic (pure, unit-tested)

enum MemberInvitationLogic {
    /// Closed invitations stay listed this long, so the member sees how each ended.
    static let showClosedFor: TimeInterval = 30 * 24 * 3600

    static func isStillOpen(_ invitation: MemberInvitation, now: Date = Date()) -> Bool {
        guard invitation.status == .open, let expires = Fmt.parseInstant(invitation.expiresAt) else { return false }
        return expires > now
    }

    /// How an invitation stands, in words, for the member who sent it.
    static func statusText(_ invitation: MemberInvitation, now: Date = Date()) -> String {
        let first = invitation.firstName
        switch invitation.status {
        case .open:
            if !isStillOpen(invitation, now: now) { return "Ran out" }
            if invitation.acceptedAt != nil { return "Waiting for the club to confirm" }
            if invitation.approvedAt != nil { return "Confirmed by the club—waiting for \(first) to accept" }
            return "Waiting for \(first) to accept"
        case .joined: return "Joined"
        case .declinedByInvitee: return "\(first) said no"
        case .declinedByAdmin: return "Not confirmed by the club"
        case .expired: return "Ran out"
        case .withdrawn: return "Withdrawn"
        case .unrecognised: return ""
        }
    }

    /// Open ones, and those closed in the last 30 days; never one the member withdrew. Newest first.
    static func listed(_ invitations: [MemberInvitation], now: Date = Date()) -> [MemberInvitation] {
        invitations
            .filter { $0.status != .withdrawn && $0.status != .unrecognised }
            .filter { invitation in
                if isStillOpen(invitation, now: now) { return true }
                guard let closed = Fmt.parseInstant(invitation.closedAt ?? invitation.expiresAt) else { return false }
                return now.timeIntervalSince(closed) < showClosedFor
            }
            .sorted { ($0.createdAt ?? "") > ($1.createdAt ?? "") }
    }

    /// What the member is told once `inviteMember` has answered.
    static func resultMessage(_ result: InviteMemberResult, name: String) -> String {
        var booking = ""
        if let b = result.booking {
            booking = b.booked
                ? " \(name) is booked as your partner."
                : " They were not booked as your partner: \(b.reason ?? "the booking was refused.")"
        }
        switch result.outcome {
        case "sent": return "Invitation sent to \(name).\(booking)"
        case "addedToExisting": return "\(name) has already been invited—we've added your name.\(booking)"
        case "alreadyMember": return "\(name) is already a member. Find them in Members."
        case "reactivationRequested":
            return "\(name) used to be a member. We've asked a club administrator to reactivate them."
        default: return "Done.\(booking)"
        }
    }

    /// What was typed into a search that found nobody, split into a first name and the rest.
    static func splitName(_ typed: String) -> (first: String, last: String) {
        let parts = typed.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        return (parts.first ?? "", parts.dropFirst().joined(separator: " "))
    }

    static func emailLooksValid(_ email: String) -> Bool {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
            .range(of: #"^\S+@\S+\.\S+$"#, options: .regularExpression) != nil
    }

    /// The server words limits and the club's setting for a person to read.
    static func errorMessage(_ error: Error) -> String {
        let appError = ErrorMapper.toAppError(error)
        switch appError.code {
        case "failed-precondition", "resource-exhausted": return appError.message
        case "invalid-argument": return "Check the name and email address and try again."
        case "permission-denied": return "You can't do that."
        default: return "Something went wrong. Please try again."
        }
    }
}

// MARK: - "Invite a member"

struct InviteMemberSheet: View {
    /// Given when opened from a session: offers "Book them as my partner".
    struct SessionRef: Hashable {
        var year: Int
        var sessionId: String
        var label: String
    }

    let session: SessionRef?
    let clubName: String?
    /// Called on "Done" in place of dismissing, when a sheet underneath should close too.
    let onDone: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @State private var firstName: String
    @State private var lastName: String
    @State private var email = ""
    @State private var book: Bool
    @State private var busy = false
    @State private var errorMessage: String?
    @State private var done: String?

    init(session: SessionRef? = nil, initialName: String = "", clubName: String?, onDone: (() -> Void)? = nil) {
        self.session = session
        self.clubName = clubName
        self.onDone = onDone
        let typed = MemberInvitationLogic.splitName(initialName)
        _firstName = State(initialValue: typed.first)
        _lastName = State(initialValue: typed.last)
        _book = State(initialValue: session != nil)
    }

    private var trimmedFirst: String { firstName.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedLast: String { lastName.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSend: Bool {
        !trimmedFirst.isEmpty && !trimmedLast.isEmpty && MemberInvitationLogic.emailLooksValid(email) && !busy
    }

    var body: some View {
        NavigationStack {
            Form {
                if let done {
                    Section { Text(done) }
                    Section {
                        Button("Done") { finish() }
                    }
                } else {
                    if let errorMessage {
                        Section { Text(errorMessage).foregroundStyle(.red) }
                    }
                    Section {
                        TextField("First name", text: $firstName)
                            .textContentType(.givenName)
                        TextField("Last name", text: $lastName)
                            .textContentType(.familyName)
                        TextField("Email address", text: $email)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                    if let session {
                        Section {
                            Toggle("Book them as my partner for \(session.label)", isOn: $book)
                        }
                    }
                    Section {
                        Button(busy ? "Sending…" : "Send invite") { Task { await send() } }
                            .disabled(!canSend)
                    } footer: {
                        Text("We'll email them an invitation to join \(clubName ?? "the club") here. "
                             + "A club administrator confirms each new member. "
                             + "Only invite people who are members of the club.")
                    }
                }
            }
            .navigationTitle("Invite a member")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if done == nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }.disabled(busy)
                    }
                }
            }
        }
    }

    private func finish() {
        if let onDone { onDone() } else { dismiss() }
    }

    private func send() async {
        busy = true
        errorMessage = nil
        do {
            let result = try await Api.inviteMember(
                firstName: trimmedFirst,
                lastName: trimmedLast,
                email: email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
                book: (book ? session : nil).map { (year: $0.year, sessionId: $0.sessionId) }
            )
            done = MemberInvitationLogic.resultMessage(result, name: "\(trimmedFirst) \(trimmedLast)")
        } catch {
            errorMessage = MemberInvitationLogic.errorMessage(error)
        }
        busy = false
    }
}

// MARK: - "People you've invited"

struct MemberInvitationsView: View {
    @EnvironmentObject private var store: MemberInvitationsStore

    @State private var inviting = false
    @State private var busyId: String?
    @State private var errorMessage: String?

    private var listed: [MemberInvitation] { MemberInvitationLogic.listed(store.invitations) }

    var body: some View {
        List {
            if store.invitesOn {
                Section {
                    Button("Invite a member") { inviting = true }
                } footer: {
                    Text("Once invited, you can book sessions with them straight away: search for them as you would a member.")
                }
            }
            if let error = store.error {
                Section { Text(error.message).foregroundStyle(.secondary) }
            }
            if let errorMessage {
                Section { Text(errorMessage).foregroundStyle(.red) }
            }
            Section("People you've invited") {
                if listed.isEmpty {
                    Text("Nobody yet.").foregroundStyle(.secondary)
                }
                ForEach(listed) { invitation in
                    row(invitation)
                }
            }
        }
        .navigationTitle("Invite a member")
        .sheet(isPresented: $inviting) {
            InviteMemberSheet(clubName: store.clubName)
        }
    }

    @ViewBuilder
    private func row(_ invitation: MemberInvitation) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(invitation.firstName) \(invitation.lastName)").font(.body.weight(.semibold))
            Text(invitation.emailLower).font(.subheadline).foregroundStyle(.secondary)
            Text(MemberInvitationLogic.statusText(invitation)).font(.subheadline)
            if MemberInvitationLogic.isStillOpen(invitation) {
                Button(busyId == invitation.id ? "Withdrawing…" : "Withdraw") {
                    Task { await withdraw(invitation) }
                }
                .buttonStyle(.bordered)
                .disabled(busyId == invitation.id)
                .accessibilityLabel("Withdraw your invitation to \(invitation.firstName) \(invitation.lastName)")
            }
        }
        .padding(.vertical, 4)
    }

    private func withdraw(_ invitation: MemberInvitation) async {
        busyId = invitation.id
        errorMessage = nil
        do {
            try await Api.withdrawMemberInvitation(invitationId: invitation.id)
        } catch {
            errorMessage = ErrorMapper.action(error)
        }
        busyId = nil
    }
}
