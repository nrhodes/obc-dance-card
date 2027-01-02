//
//  CalendarView.swift
//  Calendar overview — the counterpart of `web/src/screens/CalendarScreen.tsx`
//  (plan §21 B4), plus the B2 "Set availability…" bulk action. Three modes —
//  List (default), Month, Year — all built from the same two live sources
//  every other screen uses: `ProgrammeStore` (published sessions across the
//  loaded years) and `MyEntriesStore` (the member's own entries, shared with
//  My Card). The Month and especially Year views exist to make `open` days —
//  a bookable session the member has no relationship with yet — easy to spot.
//
//  Every day cell's status is colour *and* a letter glyph (never colour
//  alone, WCAG 1.4.1), and the legend spells each one out in words. The
//  colours are the web's validated palette (`styles.css`
//  `--color-status-*`), so the two clients read identically.
//
//  Year-view cells are deliberately smaller than the app's usual 44pt
//  target — twelve Mon–Fri months don't otherwise fit on a phone. A conscious
//  exception for this one dense "spot the pattern" view; the Month view keeps
//  full-size cells.
//

import SwiftUI

// MARK: - Palette (web `styles.css` --color-status-*, contrast-validated)

private extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

private struct DayStatusMeta {
    let label: String
    let glyph: String
    let background: Color
    let foreground: Color
}

private func meta(for status: DayStatus) -> DayStatusMeta {
    switch status {
    case .none:        return DayStatusMeta(label: "No session", glyph: "", background: Color(.systemBackground), foreground: .secondary)
    case .booked:      return DayStatusMeta(label: "Booked", glyph: "B", background: Color(hex: 0x52b788), foreground: Color(hex: 0x03301c))
    case .partly:      return DayStatusMeta(label: "Partly booked", glyph: "P", background: Color(hex: 0xd8f3dc), foreground: Color(hex: 0x1b4332))
    case .seeking:     return DayStatusMeta(label: "Seeking a partner", glyph: "S", background: Color(hex: 0xb197fc), foreground: Color(hex: 0x2a1058))
    case .unavailable: return DayStatusMeta(label: "Unavailable", glyph: "U", background: Color(hex: 0x3f3f46), foreground: Color(hex: 0xf4f4f5))
    case .open:        return DayStatusMeta(label: "Open—you could book", glyph: "O", background: Color(hex: 0xff9838), foreground: Color(hex: 0x4a2500))
    }
}

private func meta(for status: SessionMemberStatus) -> DayStatusMeta {
    switch status {
    case .booked: return meta(for: DayStatus.booked)
    case .seeking: return meta(for: DayStatus.seeking)
    case .unavailable: return meta(for: DayStatus.unavailable)
    case .open: return meta(for: DayStatus.open)
    }
}

private let legendStatuses: [DayStatus] = [.booked, .partly, .seeking, .open, .unavailable]
private let shortMonthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
private let monthNames = ["January", "February", "March", "April", "May", "June",
                          "July", "August", "September", "October", "November", "December"]
/// Monday first; the grid shows the first five, or all seven for a club that plays at a weekend.
private let weekdayHeader = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

// MARK: - Screen

struct CalendarView: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    private enum Mode: String, CaseIterable, Identifiable {
        case list = "List", month = "Month", year = "Year"
        var id: String { rawValue }
    }

    private static let listPageDays = 14

    @EnvironmentObject private var programme: ProgrammeStore
    @EnvironmentObject private var myEntries: MyEntriesStore
    @EnvironmentObject private var router: Router
    @EnvironmentObject private var clubs: ClubsModel
    @EnvironmentObject private var otherClubs: OtherClubsDataStore
    @EnvironmentObject private var invites: InvitesStore
    @EnvironmentObject private var otherInvites: OtherClubsInvitesStore

    @State private var mode: Mode = .list
    @State private var daysShown = listPageDays
    @State private var anchorDate: String?
    @State private var viewYear: Int = 0
    @State private var viewMonth: Int = 0
    @State private var yearViewYear: Int = 0
    @State private var showingBulk = false
    @State private var bulkNotice: String?

    private var today: String { NZDate.today() }
    private var currentYear: Int { Int(today.prefix(4)) ?? 0 }
    private var currentMonth: Int { Int(today.dropFirst(5).prefix(2)) ?? 1 }
    /// Every year any club in view has published, so Month and Year can reach them all.
    private var years: [Int] {
        Set(programme.years + slices.flatMap { $0.sessions.map(\.year) }).sorted()
    }
    private var minYear: Int { years.first ?? currentYear }
    private var maxYear: Int { years.last ?? currentYear }
    private var horizonEnd: String { "\(maxYear)-12-31" }
    private var loading: Bool { programme.loading || myEntries.loading || waiting }

    // MARK: The clubs in view (plan §21 B14.6)

    /// The clubs being shown, in the person's club order. For a one-club
    /// person that is the current club alone, exactly as before clubs existed.
    private var shownIds: [ClubId] {
        clubs.shownClubIds.isEmpty ? [clubs.currentClubId] : clubs.shownClubIds
    }

    private var currentSlice: ClubSlice {
        ClubSlice(
            clubId: clubs.currentClubId,
            weekdays: programme.weekdays,
            series: programme.series,
            sessions: programme.sessions,
            entries: myEntries.entries,
            // Only wanted to name a team in a day cell's label; the Calendar
            // does not read the current club's teams (nor does the web).
            teams: []
        )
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

    /// A shown club whose first data has not arrived yet.
    private var waiting: Bool {
        shownIds.contains { $0 != clubs.currentClubId && otherClubs.slice($0) == nil }
    }

    /// True when sessions need to say which club they are at.
    private var multi: Bool { shownIds != [clubs.currentClubId] }

    private var clashes: Clashes { MergedLogic.findClashes(slices) }

    private func club(_ clubId: ClubId) -> ClubSummary {
        clubs.clubs.first { $0.id == clubId } ?? ClubSummary(id: clubId, name: clubId, shortName: clubId)
    }

    /// A session at another club opens in that club: it becomes the club in view.
    private func open(_ session: Session, at clubId: ClubId) {
        if clubId != clubs.currentClubId {
            router.popToRoots()
            clubs.select(clubId)
        }
        router.openSession(year: session.year, sessionId: session.id, from: .calendar)
    }

    /// "Set availability…" acts on one club at a time (a club-scoped
    /// callable). With several clubs in view the sheet asks which; otherwise
    /// it is the one in view.
    private var availabilityClubs: [SetAvailabilitySheet.ClubOption] {
        slices.map { SetAvailabilitySheet.ClubOption(id: $0.clubId, name: club($0.clubId).name, sessions: $0.sessions, entries: $0.entries) }
    }

    var body: some View {
        Group {
            if loading {
                ProgressView("Loading…")
            } else {
                content
            }
        }
        .navigationTitle("Calendar")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Set availability…") { showingBulk = true }
            }
        }
        .onAppear(perform: correctYears)
        .onChange(of: programme.years) { _, _ in correctYears() }
        .sheet(isPresented: $showingBulk) {
            SetAvailabilitySheet(
                clubs: availabilityClubs,
                defaultClubId: clubs.currentClubId,
                // The person belongs to several clubs but only one is in view: say which.
                namesTheClub: clubs.clubs.count > 1,
                defaultToDate: horizonEnd
            ) { notice in
                bulkNotice = notice
            }
        }
    }

    /// Once the published years load, make sure Month/Year point at a loaded year.
    private func correctYears() {
        guard !years.isEmpty else { return }
        let preferred = years.contains(currentYear) ? currentYear : years[0]
        if !years.contains(viewYear) { viewYear = preferred; viewMonth = viewYear == currentYear ? currentMonth : 1 }
        if !years.contains(yearViewYear) { yearViewYear = preferred }
    }

    private var content: some View {
        VStack(spacing: 0) {
            Picker("Calendar view", selection: $mode) {
                ForEach(Mode.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
            .padding(.bottom, 8)

            List {
                if let error = programme.error ?? myEntries.error {
                    Section { Text(error.message).foregroundStyle(.secondary) }
                }
                if clubs.clubs.count > 1 {
                    Section { ClubsShownRow() }
                }
                if !clashes.dates.isEmpty {
                    Section {
                        Text("You are booked at two clubs at the same time on "
                             + clashes.dates.sorted().map(Fmt.date).joined(separator: ", ") + ".")
                            .foregroundStyle(.red)
                    }
                }
                if let bulkNotice {
                    Section { Text(bulkNotice).foregroundStyle(.green) }
                }
                switch mode {
                case .list: listSections
                case .month: monthSections
                case .year: yearSections
                }
            }
            .listStyle(.insetGrouped)
        }
    }

    // MARK: List

    @ViewBuilder
    private var listSections: some View {
        let from = anchorDate ?? today
        let agenda = MergedLogic.mergeAgenda(slices, from: from, days: daysShown, clashes: clashes)
        let lastShown = NZDate.addingDays(daysShown - 1, to: from)

        if let anchorDate {
            Section {
                HStack {
                    Text("Showing from \(Fmt.date(anchorDate)).").foregroundStyle(.secondary)
                    Spacer()
                    Button("Back to today") { self.anchorDate = nil }
                }
            }
        }
        if agenda.isEmpty {
            Section { Text("No sessions in the next \(daysShown) days.").foregroundStyle(.secondary) }
        }
        ForEach(agenda) { day in
            Section(Fmt.date(day.date)) {
                ForEach(day.sessions) { merged in
                    let item = merged.item
                    Button {
                        open(item.session, at: merged.clubId)
                    } label: {
                        HStack {
                            Text(item.session.title).layoutPriority(1)
                            if multi { Badge(text: club(merged.clubId).shortName) }
                            Spacer()
                            if merged.clash { ClashPill() }
                            StatusPill(meta: meta(for: item.status))
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        if lastShown < horizonEnd {
            Section {
                Button("Show more") { daysShown += Self.listPageDays }
            }
        }
    }

    // MARK: Month

    @ViewBuilder
    private var monthSections: some View {
        let grid = MergedLogic.mergeMonthGrid(slices, year: viewYear, month: viewMonth, today: today, clashes: clashes)
        Section {
            HStack {
                Button { prevMonth() } label: { Label("Previous month", systemImage: "chevron.left").labelStyle(.iconOnly) }
                    .disabled(viewYear == minYear && viewMonth == 1)
                Spacer()
                Text("\(monthNames[max(0, min(11, viewMonth - 1))]) \(String(viewYear))")
                    .font(.headline)
                    .minimumScaleFactor(0.7)
                Spacer()
                Button { nextMonth() } label: { Label("Next month", systemImage: "chevron.right").labelStyle(.iconOnly) }
                    .disabled(viewYear == maxYear && viewMonth == 12)
            }
            .buttonStyle(.bordered)

            MonthGrid(weeks: grid.weeks, today: today, compact: false, clubShortName: clubShortName, onSelect: handleDayCell)
        }
        if !grid.seriesKey.isEmpty {
            // The web's "Series this month" key: one row per series with a
            // session in the displayed month, first-date order, with its
            // dates — the sighted decode ring for the spine. Year view has
            // no equivalent (too dense); its cells' labels carry the name.
            Section("Series this month") {
                ForEach(grid.seriesKey) { keyed in
                    HStack(alignment: .center, spacing: 10) {
                        SeriesKeySwatch()
                        Text("\(keyed.entry.name)—\(Self.keyDates(keyed.entry.dates))")
                            .font(.subheadline)
                        if multi { Badge(text: club(keyed.clubId).shortName) }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        Section("Legend") { Legend() }
    }

    /// "5, 12, 19 Jan" — the day numbers then the month, as on the web.
    private static func keyDates(_ dates: [String]) -> String {
        guard let first = dates.first, let month = Int(first.dropFirst(5).prefix(2)) else { return "" }
        let days = dates.compactMap { Int($0.suffix(2)) }.map(String.init).joined(separator: ", ")
        return "\(days) \(shortMonthNames[max(0, min(11, month - 1))])"
    }

    private func prevMonth() {
        if viewYear == minYear && viewMonth == 1 { return }
        if viewMonth == 1 { viewYear -= 1; viewMonth = 12 } else { viewMonth -= 1 }
    }

    private func nextMonth() {
        if viewYear == maxYear && viewMonth == 12 { return }
        if viewMonth == 12 { viewYear += 1; viewMonth = 1 } else { viewMonth += 1 }
    }

    // MARK: Year

    @ViewBuilder
    private var yearSections: some View {
        let overview = MergedLogic.mergeYearOverview(slices, year: yearViewYear, today: today, clashes: clashes)
        Section {
            Picker("Year", selection: $yearViewYear) {
                ForEach(years, id: \.self) { Text(String($0)).tag($0) }
            }
            .pickerStyle(.segmented)
        }
        Section {
            // Not a LazyVGrid: inside a List a lazy grid under-measures its
            // first row and clips it (January lost its title and weekday
            // header), and `.adaptive(minimum: 170)` collapsed to ONE column
            // on iPhone because an inset-grouped section is only ~320pt wide,
            // not the ~360 assumed. Twelve months is small enough for an
            // eager `Grid`, with the column count from the size class:
            // 2 on iPhone, 4 on iPad.
            let perRow = horizontalSizeClass == .regular ? 4 : 2
            let rows = stride(from: 0, to: overview.count, by: perRow).map { Array(overview[$0 ..< min($0 + perRow, overview.count)]) }
            Grid(alignment: .top, horizontalSpacing: 12, verticalSpacing: 16) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(row) { month in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(monthNames[month.month - 1]).font(.subheadline.weight(.semibold))
                                MonthGrid(weeks: month.weeks, today: today, compact: true, clubShortName: clubShortName, onSelect: handleDayCell)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        // Pad a short last row so the columns keep their width.
                        ForEach(0 ..< max(0, perRow - row.count), id: \.self) { _ in Color.clear.gridCellUnsizedAxes(.vertical) }
                    }
                }
            }
            .padding(.vertical, 4)
        }
        Section("Legend") { Legend() }
    }

    /// For a day cell's label: the club's short name, only when several clubs are in view.
    private var clubShortName: ((ClubId) -> String)? {
        multi ? { club($0).shortName } : nil
    }

    /// A single-session day opens that session; a multi-session day (or any
    /// Year-view cell) jumps to List anchored at that date.
    private func handleDayCell(_ cell: Overview.MonthDayCell) {
        guard !cell.sessions.isEmpty else { return }
        if cell.sessions.count == 1, mode == .month, let session = cell.sessions.first {
            open(session, at: cell.clubSessions.first?.clubId ?? clubs.currentClubId)
            return
        }
        anchorDate = cell.date
        daysShown = Self.listPageDays
        mode = .list
    }
}

// MARK: - Pieces

private struct StatusPill: View {
    let meta: DayStatusMeta
    var body: some View {
        HStack(spacing: 4) {
            Text(meta.glyph).bold().accessibilityHidden(true)
            Text(meta.label)
        }
        .font(.caption)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(meta.background, in: Capsule())
        .foregroundStyle(meta.foreground)
        .accessibilityLabel(meta.label)
    }
}

/// Booked at another club at an overlapping time.
private struct ClashPill: View {
    var body: some View {
        Text("Clash")
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(.white)
            .background(Color.red, in: Capsule())
    }
}

private struct MonthGrid: View {
    let weeks: [Overview.MonthWeek]
    let today: String
    let compact: Bool
    let clubShortName: ((ClubId) -> String)?
    let onSelect: (Overview.MonthDayCell) -> Void

    /// The row gap doubles as the spine's canvas (web: 8px in both views):
    /// between two weeks of one series it's filled by the spine, between
    /// different series it's plain — that contrast is the whole signal.
    private var spacing: CGFloat { compact ? 4 : 8 }

    var body: some View {
        // An eager `Grid`, not a LazyVGrid: inside a List a lazy grid reports
        // a smaller height than it draws, so the row came out too short and
        // its first/last rows were clipped (month titles lost off the top of
        // the Year view). A month is at most 6×7 cells — nothing to be lazy about.
        Grid(horizontalSpacing: spacing, verticalSpacing: spacing) {
            GridRow {
                ForEach(Array(weekdayHeader.prefix(weeks.first?.count ?? 5)), id: \.self) { label in
                    // Semibold so the header row reads as labels, not as
                    // another row of day numbers (Neil, 2026-09-11).
                    Text(compact ? String(label.prefix(1)) : label)
                        .font((compact ? Font.caption2 : Font.caption).weight(.semibold))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .accessibilityHidden(true)
                }
            }
            ForEach(Array(weeks.enumerated()), id: \.offset) { _, week in
                GridRow {
                    ForEach(Array(week.enumerated()), id: \.offset) { _, cell in
                        DayCell(cell: cell, today: today, compact: compact, rowGap: spacing, clubShortName: clubShortName, onSelect: onSelect)
                    }
                }
            }
        }
    }
}

private struct DayCell: View {
    let cell: Overview.MonthDayCell?
    let today: String
    let compact: Bool
    /// The grid's vertical spacing — exactly what the spine has to bridge.
    let rowGap: CGFloat
    let clubShortName: ((ClubId) -> String)?
    let onSelect: (Overview.MonthDayCell) -> Void

    /// `start`/`middle` cells extend a spine down into the next week's cell.
    private var hasSpineBelow: Bool {
        cell?.seriesRun == .start || cell?.seriesRun == .middle
    }

    var body: some View {
        if let cell {
            let m = meta(for: cell.status)
            let isToday = cell.date == today
            let seriesSuffix = cell.seriesNames.isEmpty ? "" : "—\(cell.seriesNames.joined(separator: ", "))"
            let clashSuffix = cell.clash ? "—booked at two clubs at once" : ""
            // Who the member is playing with that day, and at which club when more than one is in view.
            let arrangements = MergedLogic.describeDayArrangements(cell, clubShortName: clubShortName)
            let arrangementSuffix = arrangements.isEmpty ? "" : "—\(arrangements)"
            Button { onSelect(cell) } label: {
                VStack(spacing: 0) {
                    Text(String(cell.dayOfMonth)).font(compact ? .caption2 : .body)
                    if !compact {
                        // A clash is flagged with "!" as well as the dashed outline — never colour or shape alone.
                        Text(cell.clash ? "!" : (m.glyph.isEmpty ? " " : m.glyph)).font(.caption.bold())
                    }
                }
                .frame(maxWidth: .infinity, minHeight: compact ? 22 : 48)
                .background(m.background, in: RoundedRectangle(cornerRadius: compact ? 3 : 6))
                .foregroundStyle(m.foreground)
                .overlay(
                    RoundedRectangle(cornerRadius: compact ? 3 : 6)
                        .strokeBorder(isToday ? Color.accentColor : .clear, lineWidth: 2)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: compact ? 3 : 6)
                        .strokeBorder(cell.clash ? Color.red : .clear,
                                      style: StrokeStyle(lineWidth: compact ? 1.5 : 2, dash: [4, 3]))
                )
                // The series spine (plan §21 "Calendar series visibility",
                // the web's third design): a short, narrow, centred bar in the
                // accent colour filling the row gap below a `start`/`middle`
                // cell, so consecutive weeks of one series read as a single
                // vertical run down their weekday column. It lives entirely in
                // the gap — never over either cell's status fill — and the
                // plain gap around a one-off or between series is the boundary.
                .overlay(alignment: .bottom) {
                    if hasSpineBelow {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(Color.accentColor)
                            .frame(width: compact ? 6 : 14, height: rowGap)
                            .offset(y: rowGap)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                // The compact (Year view) cell is only 22pt tall, below the
                // usual 44pt hit-target (a documented exception — see the
                // file header). This doesn't grow the cell, but it does make
                // the whole cell rect tappable rather than just its drawn
                // background, which is as much of the target as we can
                // safely recover without changing the grid's visuals.
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(cell.sessions.isEmpty)
            .accessibilityLabel("\(Fmt.date(cell.date))\(isToday ? ", today" : "")—\(m.label)\(clashSuffix)\(seriesSuffix)\(arrangementSuffix)")
        } else {
            Color.clear.frame(maxWidth: .infinity, minHeight: compact ? 22 : 48)
                .accessibilityHidden(true)
        }
    }
}

private struct Legend: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(legendStatuses, id: \.self) { status in
                let m = meta(for: status)
                HStack(spacing: 8) {
                    Text(m.glyph)
                        .font(.caption.bold())
                        .frame(width: 24, height: 24)
                        .background(m.background, in: RoundedRectangle(cornerRadius: 4))
                        .foregroundStyle(m.foreground)
                        .accessibilityHidden(true)
                    Text(m.label)
                }
            }
        }
    }
}

// MARK: - Set availability (plan §21 B2)

/// Mark yourself available/unavailable — or clear either — across every
/// matching session in one go, filtered by weekday and a date range. The
/// live preview mirrors the server's filtering (weekday, range clamped to
/// today, bookable, booked-never-touched) but not its lock check or 200-cap,
/// so it says "about N". Copy is word-for-word with the web dialog.
struct SetAvailabilitySheet: View {
    /// One club the sheet can act on, with what the preview needs from it.
    struct ClubOption: Identifiable {
        var id: ClubId
        var name: String
        var sessions: [Session]
        var entries: [Entry]
    }

    /// The clubs in view. With more than one, the sheet has a Club picker
    /// (plan §21 B14.6); it acts on, and previews against, the chosen club.
    let clubs: [ClubOption]
    let defaultClubId: ClubId
    /// The person belongs to several clubs: with only one in view the title names it.
    let namesTheClub: Bool
    let defaultToDate: String
    let onDone: (String) -> Void

    @State private var clubId: ClubId = ""

    private var chosen: ClubOption? {
        clubs.first { $0.id == clubId } ?? clubs.first { $0.id == defaultClubId } ?? clubs.first
    }
    private var sessions: [Session] { chosen?.sessions ?? [] }
    private var entries: [Entry] { chosen?.entries ?? [] }
    private var choosing: Bool { clubs.count > 1 }

    @Environment(\.dismiss) private var dismiss
    @State private var status: BulkAvailabilityStatus = .available
    @State private var weekdays: Set<Weekday> = []
    @State private var fromDate: Date = Date()
    @State private var toDate: Date = Date()
    @State private var busy = false
    @State private var errorMessage: String?

    private static let options: [(BulkAvailabilityStatus, String, String)] = [
        (.available, "Available", "Show me as free on the noticeboard—anyone can invite me."),
        (.unavailable, "Unavailable", "Don't show me as free and don't let others invite me."),
        (.clear, "Clear", "Remove any noticeboard listing or unavailable marker—back to nothing set."),
    ]

    private var fromIso: String { Self.iso(fromDate) }
    private var toIso: String { Self.iso(toDate) }
    private var rangeValid: Bool { fromIso <= toIso }
    private var canConfirm: Bool { !weekdays.isEmpty && rangeValid && !busy }
    private var statusLabel: String { status == .clear ? "cleared" : status.rawValue }

    private var preview: BulkAvailabilityPreview? {
        guard !weekdays.isEmpty, rangeValid else { return nil }
        return BulkAvailability.preview(
            sessions: sessions, entries: entries,
            filter: BulkAvailabilityFilter(weekdays: weekdays, fromDate: fromIso, toDate: toIso)
        )
    }

    var body: some View {
        NavigationStack {
            Form {
                if let errorMessage {
                    Section { Text(errorMessage).foregroundStyle(.red) }
                }
                if choosing {
                    Section {
                        Picker("Club", selection: $clubId) {
                            ForEach(clubs) { Text($0.name).tag($0.id) }
                        }
                        .disabled(busy)
                    }
                }
                Section("Status") {
                    ForEach(Self.options, id: \.0) { value, label, blurb in
                        Button {
                            status = value
                        } label: {
                            HStack(alignment: .top) {
                                Image(systemName: status == value ? "largecircle.fill.circle" : "circle")
                                    .foregroundStyle(status == value ? Color.accentColor : .secondary)
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading) {
                                    Text(label).font(.body.weight(.semibold))
                                    Text(blurb).font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(status == value ? .isSelected : [])
                    }
                }
                Section("Weekdays") {
                    ForEach(Weekday.offered(usedBy: sessions.map(\.weekday)), id: \.self) { wd in
                        Toggle(wd.rawValue.capitalized, isOn: Binding(
                            get: { weekdays.contains(wd) },
                            set: { on in if on { weekdays.insert(wd) } else { weekdays.remove(wd) } }
                        ))
                    }
                }
                Section {
                    DatePicker("From", selection: $fromDate, displayedComponents: .date)
                    DatePicker("To", selection: $toDate, displayedComponents: .date)
                    if !rangeValid {
                        Text("The from date must be on or before the to date.").foregroundStyle(.red)
                    }
                }
                Section {
                    Text(previewText).foregroundStyle(.secondary)
                }
                Section {
                    Button(busy ? "Working…" : "Confirm") { Task { await confirm() } }
                        .disabled(!canConfirm)
                }
            }
            .environment(\.timeZone, NZDate.timeZone)
            .navigationTitle(namesTheClub && !choosing && chosen != nil
                ? "Set availability for \(chosen?.name ?? "")"
                : "Set availability")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
            }
            .onAppear {
                clubId = chosen?.id ?? defaultClubId
                fromDate = Self.date(NZDate.today()) ?? Date()
                toDate = Self.date(defaultToDate) ?? Date()
            }
        }
    }

    private var previewText: String {
        if weekdays.isEmpty { return "Choose at least one weekday to see a preview." }
        if !rangeValid { return "" }
        guard let p = preview else { return "" }
        if p.bookedSkipped > 0 {
            return "This will mark about \(Fmt.pluralised(p.toUpdate, "session")) as \(statusLabel). "
                + "\(Fmt.pluralised(p.bookedSkipped, "booked session")) will not be changed."
        }
        return "This will mark about \(Fmt.pluralised(p.toUpdate, "session")) as \(statusLabel)."
    }

    private func confirm() async {
        busy = true
        errorMessage = nil
        do {
            let target = chosen
            let result = try await Api.setBulkSoloStatus(
                status: status, weekdays: Weekday.allCases.filter { weekdays.contains($0) },
                fromDate: fromIso, toDate: toIso,
                club: ClubPaths(clubId: target?.id ?? defaultClubId)
            )
            let place = choosing ? " at \(target?.name ?? "")" : ""
            var summary = "Marked \(Fmt.pluralised(result.updated, "session"))\(place) as \(statusLabel)."
            if !result.skipped.isEmpty {
                summary += " Kept your bookings on: " + result.skipped.map { Fmt.date($0.date) }.joined(separator: ", ") + "."
            }
            busy = false
            onDone(summary)
            dismiss()
        } catch {
            errorMessage = ErrorMapper.action(error)
            busy = false
        }
    }

    // NZ-local calendar date <-> ISO, so a picker set on any device shows the
    // same day the server will act on.
    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = NZDate.timeZone
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    private static func iso(_ d: Date) -> String { formatter.string(from: d) }
    private static func date(_ iso: String) -> Date? { formatter.date(from: iso) }
}

/// The key's swatch: two tiny cells joined by a spine — the shape a series'
/// run renders as on the grid (colour plays no part in the grouping).
private struct SeriesKeySwatch: View {
    var body: some View {
        VStack(spacing: 0) {
            RoundedRectangle(cornerRadius: 2).fill(Color.secondary.opacity(0.35)).frame(width: 14, height: 7)
            RoundedRectangle(cornerRadius: 1).fill(Color.accentColor).frame(width: 4, height: 4)
            RoundedRectangle(cornerRadius: 2).fill(Color.secondary.opacity(0.35)).frame(width: 14, height: 7)
        }
        .accessibilityHidden(true)
    }
}
