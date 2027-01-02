//
//  ClubsShown.swift
//  "Clubs shown" on My card and Calendar (plan §21 B14.6) — the counterpart
//  of `web/src/components/ClubFilter.tsx`. Offered only to someone in more
//  than one club. The choice is saved on the person's account, so it is the
//  same on every device; a hidden club stays reachable through the switcher.
//

import SwiftUI

/// The row that says which clubs are in view and opens the chooser.
struct ClubsShownRow: View {
    @EnvironmentObject private var clubs: ClubsModel
    @State private var choosing = false

    var body: some View {
        Button {
            choosing = true
        } label: {
            HStack {
                Text("Clubs shown")
                Spacer()
                Text(ClubChoice.describeShown(clubs: clubs.clubs, shownClubIds: clubs.shownClubIds))
                    .foregroundStyle(.secondary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Chooses which of your clubs appear here")
        .sheet(isPresented: $choosing) { ClubsShownSheet() }
    }
}

struct ClubsShownSheet: View {
    @EnvironmentObject private var clubs: ClubsModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(clubs.clubs) { club in
                        Toggle(club.name, isOn: Binding(
                            get: { clubs.shownClubIds.contains(club.id) },
                            set: { on in
                                let shown = on
                                    ? clubs.shownClubIds + [club.id]
                                    : clubs.shownClubIds.filter { $0 != club.id }
                                clubs.setShown(shown)
                            }
                        ))
                        // At least one club always stays shown.
                        .disabled(clubs.shownClubIds == [club.id])
                    }
                } footer: {
                    Text("My card and Calendar show these clubs together. A club you hide is still there: switch to it at the top of the screen.")
                }
            }
            .navigationTitle("Clubs shown")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }
}
