//
//  OBCDanceCardApp.swift
//  Entry point. Configures Firebase before anything else touches it, owns the
//  long-lived stores, and swaps the root view on auth state.
//
//  The app delegate exists only for APNs: Firebase Messaging needs the raw
//  APNs token handed to it, and `UIApplicationDelegateAdaptor` is the only
//  way to get it in a SwiftUI lifecycle app.
//

import FirebaseCore
import FirebaseMessaging
import SwiftUI
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        FirebaseService.configure()
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        // Never logged: an APNs token identifies a device (plan §3.7).
        Messaging.messaging().apnsToken = deviceToken
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        // Push simply stays off; nothing else in the app depends on it.
        #if DEBUG
        print("apns_registration_failed \((error as NSError).code)")
        #endif
    }
}

@main
struct OBCDanceCardApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    @StateObject private var auth = AuthModel()
    @StateObject private var clubs = ClubsModel()
    @StateObject private var router = Router()
    @StateObject private var push = PushManager()
    @StateObject private var appLock = AppLock()

    @StateObject private var programme = ProgrammeStore()
    @StateObject private var directory = MembersDirectoryStore()
    @StateObject private var invites = InvitesStore()
    @StateObject private var otherInvites = OtherClubsInvitesStore()
    @StateObject private var otherClubs = OtherClubsDataStore()
    @StateObject private var notifications = NotificationsStore()
    @StateObject private var teams = TeamsStore()
    @StateObject private var visitors = VisitorsStore()
    @StateObject private var myEntries = MyEntriesStore()
    @StateObject private var memberInvitations = MemberInvitationsStore()

    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(auth)
                .environmentObject(clubs)
                .environmentObject(router)
                .environmentObject(push)
                .environmentObject(appLock)
                .environmentObject(programme)
                .environmentObject(directory)
                .environmentObject(invites)
                .environmentObject(otherInvites)
                .environmentObject(otherClubs)
                .environmentObject(notifications)
                .environmentObject(teams)
                .environmentObject(visitors)
                .environmentObject(myEntries)
                .environmentObject(memberInvitations)
                .task { start() }
                .onChange(of: auth.member?.cohort) { _, _ in
                    // The cohort-scoped stores (plan §8.1) can only subscribe
                    // once the member doc — and so the cohort — has arrived.
                    bindMemberScopedStores(to: auth.memberId)
                }
                .onChange(of: auth.memberPrivate?.devices.map(\.token)) { _, tokens in
                    guard let tokens else { return }
                    Task { await push.reconcile(registeredTokens: tokens) }
                }
                .onChange(of: auth.memberId) { _, memberId in
                    bindMemberScopedStores(to: memberId)
                }
                .onChange(of: clubs.clubs.map(\.id)) { _, _ in
                    // Joined or left a club: its invites join or leave the inbox.
                    bindOtherClubsInvites(to: auth.memberId)
                }
                .onChange(of: clubs.shownClubIds) { _, _ in
                    // "Clubs shown" changed: My card and Calendar read a different set.
                    bindOtherClubsData(to: auth.memberId)
                }
                .onChange(of: clubs.currentClubId) { _, _ in
                    // Another club: nothing subscribed to the previous one
                    // may survive. Everything stops, then starts again for
                    // whoever is signed in (now, or when their membership of
                    // the new club arrives).
                    bindMemberScopedStores(to: nil)
                    bindMemberScopedStores(to: auth.memberId)
                }
                .onChange(of: scenePhase) { _, phase in
                    switch phase {
                    case .background, .inactive:
                        appLock.lockIfEnabled()
                    case .active:
                        if appLock.isLocked { Task { await appLock.unlock() } }
                    @unknown default:
                        break
                    }
                }
        }
    }

    private func start() {
        auth.onSignOut = { await push.unregisterOnSignOut() }
        auth.clubs = clubs
        auth.start()
        push.configure()
        push.onDeepLink = { link, clubId in
            // A notification opens its own club's page, not whichever club is in view.
            if let clubId, clubs.isMine(clubId), clubId != clubs.currentClubId {
                router.popToRoots()
                clubs.select(clubId)
            }
            router.open(link)
        }
        bindMemberScopedStores(to: auth.memberId)
    }

    /// The Invites inbox covers every club the person belongs to; this is
    /// the part that is not the club in view.
    private func bindOtherClubsInvites(to memberId: String?) {
        otherInvites.start(
            uid: memberId,
            clubIds: clubs.clubs.map(\.id).filter { $0 != clubs.currentClubId }
        )
    }

    /// My card and Calendar merge the clubs the person has chosen to show;
    /// this reads the ones that are not the club in view.
    private func bindOtherClubsData(to memberId: String?) {
        otherClubs.start(
            uid: memberId,
            clubIds: clubs.shownClubIds.filter { $0 != clubs.currentClubId }
        )
    }

    /// Programme, members and teams are club-wide; invites, notifications and
    /// visitors are per-member and must be torn down and rebuilt when the
    /// signed-in member changes (including to nil on sign-out) so one
    /// member's data can never linger on a shared device.
    private func bindMemberScopedStores(to memberId: String?) {
        if memberId != nil {
            programme.start()
            if let cohort = auth.member?.cohort {
                directory.start(cohort: cohort)
                teams.start(selfId: memberId, cohort: cohort)
            }
        } else {
            programme.stop()
            directory.stop()
            teams.stop()
        }
        invites.start(uid: memberId)
        bindOtherClubsInvites(to: memberId)
        bindOtherClubsData(to: memberId)
        notifications.start(uid: memberId)
        visitors.start(uid: memberId)
        myEntries.start(uid: memberId)
        // Not offered to the App Store review cohort (the server refuses it too).
        memberInvitations.start(uid: auth.member?.cohort == .club ? memberId : nil)
    }
}

/// Chooses between sign-in, the app, and the "your membership isn't active"
/// dead end, and puts the app lock over the top of all of it.
struct RootView: View {
    @EnvironmentObject private var auth: AuthModel
    @EnvironmentObject private var clubs: ClubsModel
    @EnvironmentObject private var appLock: AppLock

    var body: some View {
        ZStack {
            switch auth.status {
            case .loading:
                ProgressView("Loading…")
                    .controlSize(.large)
            case .signedOut:
                SignInView()
            case .signedIn:
                // Keyed by club: switching rebuilds everything below, so no
                // state from one club (an open sheet, a screen's own
                // listeners) survives into another.
                MainTabView()
                    .id(clubs.currentClubId)
            case .notActive:
                NotActiveView()
            case .unavailable:
                UnavailableView()
            }

            if appLock.isLocked && auth.status == .signedIn {
                // No transition, no animation: iOS takes the app-switcher
                // snapshot as the app resigns active, and a cover that fades
                // in can be captured mid-fade with the card still visible —
                // defeating the lock's one purpose. It must be there in the
                // very first frame.
                AppLockView(lock: appLock)
                    .transition(.identity)
                    .transaction { $0.animation = nil }
                    .zIndex(1)
            }
        }
        .animation(.default, value: auth.status)
    }
}

/// Shown when the member doc can't be read for a reason that isn't
/// membership: the project is refusing this build (App Check) or is
/// unreachable. Deliberately not the "membership isn't active" copy — that
/// sentence must only ever be true.
struct UnavailableView: View {
    @EnvironmentObject private var auth: AuthModel
    @ScaledMetric(relativeTo: .largeTitle) private var iconSize: CGFloat = 44

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: iconSize))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text("Can't reach the club's server")
                .font(.title2.weight(.semibold))
                .multilineTextAlignment(.center)
            Text("Check your connection and try again. If this keeps happening, contact the club.")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            Button("Try again") { auth.retry() }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
            Button("Sign out") { Task { await auth.signOut() } }
                .buttonStyle(.bordered)
        }
        .padding()
    }
}

/// Shown when a member's account exists but has been deactivated. Mirrors the
/// web app's `NotActiveScreen`: no roster, no card, nothing but who to ask.
struct NotActiveView: View {
    @EnvironmentObject private var auth: AuthModel

    var body: some View {
        VStack(spacing: 20) {
            Text("Your membership isn't active")
                .font(.title2.weight(.semibold))
                .multilineTextAlignment(.center)
            Text("Please contact the club if you think this is a mistake.")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            Button("Sign out") { Task { await auth.signOut() } }
                .buttonStyle(.bordered)
                .controlSize(.large)
        }
        .padding()
    }
}
