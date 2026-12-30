import WidgetKit
import SwiftUI

// The home-screen and lock-screen widget (docs/home-widget.md, "iPhone"). The app bakes every
// day's text into a payload (src/utils/homeWidgetTypes.ts); this only picks a day and draws it.

struct HomeWidgetStat: Decodable {
    let value: String
    let caption: String?
}

struct HomeWidgetUpcoming: Decodable {
    let day: String
    let text: String
    let tint: String?
}

struct HomeWidgetDay: Decodable {
    let date: String?
    let state: String?
    let line: String?
    let tint: String?
    let label: String
    let amber: Bool?
    let title: String
    let kind: String?
    let stats: [HomeWidgetStat]?
    let effort: Int?
    let phrase: String?
    let cta: String?
    let ctaTarget: String?
    let upcoming: [HomeWidgetUpcoming]?
    let footer: String?
    let runsLeft: Int?
    let target: String?

    var isRun: Bool { stats?.isEmpty == false || effort != nil }
    var url: URL? { HomeWidgetShared.tapURL(state: state ?? "stale", target: target ?? "home", line: line) }
    var ctaURL: URL? { HomeWidgetShared.tapURL(state: state ?? "stale", target: ctaTarget ?? target ?? "home", line: line) }
}

struct HomeWidgetPayload: Decodable {
    let v: Int
    let days: [HomeWidgetDay]?
    let afterFrom: String?
    let after: [HomeWidgetDay]?
}

enum HomeWidgetPick {
    static let version = 1

    static func dayString(_ date: Date, _ calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func date(_ day: String, _ calendar: Calendar = .current) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    static func payload(_ json: String?) -> HomeWidgetPayload? {
        guard let data = json?.data(using: .utf8),
              let payload = try? JSONDecoder().decode(HomeWidgetPayload.self, from: data),
              payload.v == version else { return nil }
        return payload
    }

    // The baked day for `date`, else the `after` rotation, else nil. Mirrors HomeWidgetStore.kt.
    static func entry(_ payload: HomeWidgetPayload?, on date: Date, _ calendar: Calendar = .current) -> HomeWidgetDay? {
        guard let payload = payload else { return nil }
        let day = dayString(date, calendar)
        if let baked = payload.days?.first(where: { $0.date == day }) { return baked }
        guard let after = payload.after, !after.isEmpty else { return nil }
        var index = 0
        if let from = payload.afterFrom.flatMap({ self.date($0, calendar) }) {
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: from), to: calendar.startOfDay(for: date)).day ?? 0
            index = max(0, days) % after.count
        }
        return after[index]
    }

    static var neutral: HomeWidgetDay {
        let language = String(Locale.preferredLanguages.first?.prefix(2) ?? "en")
        let title = language == "fr" ? "Ouvre Running Coach" : language == "es" ? "Abre Running Coach" : "Open Running Coach"
        return HomeWidgetDay(date: nil, state: "stale", line: nil, tint: "rest", label: "Running Coach", amber: nil, title: title,
            kind: nil, stats: nil, effort: nil, phrase: nil, cta: nil, ctaTarget: nil, upcoming: nil, footer: nil, runsLeft: nil, target: "home")
    }
}

struct HomeWidgetTimelineEntry: TimelineEntry {
    let date: Date
    let day: HomeWidgetDay
}

struct HomeWidgetProvider: TimelineProvider {
    private static let daysAhead = 14

    func placeholder(in context: Context) -> HomeWidgetTimelineEntry {
        HomeWidgetTimelineEntry(date: Date(), day: HomeWidgetPick.neutral)
    }

    func getSnapshot(in context: Context, completion: @escaping (HomeWidgetTimelineEntry) -> Void) {
        let payload = HomeWidgetPick.payload(HomeWidgetShared.readPayload())
        completion(HomeWidgetTimelineEntry(date: Date(), day: HomeWidgetPick.entry(payload, on: Date()) ?? HomeWidgetPick.neutral))
    }

    // One entry per day, switching at local midnight; the app reloads it whenever the plan changes.
    func getTimeline(in context: Context, completion: @escaping (Timeline<HomeWidgetTimelineEntry>) -> Void) {
        let calendar = Calendar.current
        let payload = HomeWidgetPick.payload(HomeWidgetShared.readPayload())
        let now = Date()
        let today = calendar.startOfDay(for: now)
        var entries: [HomeWidgetTimelineEntry] = []
        for offset in 0..<HomeWidgetProvider.daysAhead {
            guard let start = calendar.date(byAdding: .day, value: offset, to: today) else { continue }
            let day = HomeWidgetPick.entry(payload, on: start, calendar) ?? HomeWidgetPick.neutral
            entries.append(HomeWidgetTimelineEntry(date: offset == 0 ? now : start, day: day))
        }
        let next = calendar.date(byAdding: .day, value: HomeWidgetProvider.daysAhead, to: today) ?? now.addingTimeInterval(86_400)
        completion(Timeline(entries: entries, policy: .after(next)))
    }
}

// The fixed palette (docs/home-widget.md): ground and label per kind of day.
enum HomeWidgetPalette {
    private static let colors: [String: (UInt32, UInt32)] = [
        "easy": (0x073b2e, 0x6ee7b7), "long": (0x0b2b47, 0x7dd3fc), "tempo": (0x3a2c05, 0xfde047),
        "intervals": (0x4a1d0b, 0xfdba74), "race": (0x4c0f14, 0xfca5a5), "walk": (0x073a44, 0x67e8f9),
        "other": (0x2a1a52, 0xc4b5fd), "plum": (0x45123a, 0xf9a8d4), "rest": (0x1e293b, 0xcbd5e1),
    ]
    static let amber = color(0xfbbf24)
    static let cta = color(0xf97316)
    static let ctaText = color(0x0f172a)

    static func color(_ hex: UInt32) -> Color {
        Color(red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }
    static func ground(_ tint: String?) -> Color { color((colors[tint ?? "rest"] ?? colors["rest"]!).0) }
    static func label(_ tint: String?) -> Color { color((colors[tint ?? "rest"] ?? colors["rest"]!).1) }
}

private extension View {
    // iOS 17 draws the background itself and adds the margins; before it, the view does both.
    @ViewBuilder func homeWidgetGround(_ color: Color?) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            containerBackground(for: .widget) {
                if let color = color { color } else { Color.clear }
            }
        } else if let color = color {
            padding(16).background(color)
        } else {
            self
        }
    }
}

struct HomeWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let day: HomeWidgetDay

    var body: some View {
        switch family {
        case .accessoryInline: inline.homeWidgetGround(nil)
        case .accessoryCircular: circular.homeWidgetGround(nil)
        case .accessoryRectangular: rectangular.homeWidgetGround(nil)
        default:
            home
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .homeWidgetGround(HomeWidgetPalette.ground(day.tint))
        }
    }

    // Lock screen: the system draws these in one colour, so nothing rests on colour.
    private var inline: some View {
        Text(day.isRun ? runLine : day.title)
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let left = day.runsLeft, left > 0 {
                VStack(spacing: 0) {
                    Text("\(left)").font(.system(size: 22, weight: .bold, design: .rounded)).minimumScaleFactor(0.6)
                    Image(systemName: "figure.run").font(.system(size: 11, weight: .semibold))
                }
            } else {
                Image(systemName: "figure.run").font(.system(size: 22, weight: .semibold))
            }
        }
        .widgetAccentable()
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(day.label).font(.system(size: 12, weight: .semibold)).widgetAccentable().lineLimit(1)
            if day.isRun {
                Text(runLine).font(.system(size: 15, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
                if let stat = day.stats?.first {
                    Text(stat.value).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.8)
                } else if let phrase = day.phrase {
                    Text(phrase).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.8)
                }
            } else {
                Text(day.title).font(.system(size: 14, weight: .bold)).lineLimit(2).minimumScaleFactor(0.7)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private var runLine: String {
        if let kind = day.kind { return "\(day.title) · \(kind)" }
        return day.title
    }

    @ViewBuilder private var home: some View {
        let large = family == .systemLarge
        let small = family == .systemSmall
        VStack(alignment: .leading, spacing: 3) {
            Text(day.label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundColor(day.amber == true ? HomeWidgetPalette.amber : HomeWidgetPalette.label(day.tint))
                .lineLimit(1)
            Spacer(minLength: 0)
            Text(day.title)
                .font(.system(size: day.isRun ? (large ? 40 : 32) : (small ? 17 : 22), weight: .bold))
                .foregroundColor(.white)
                .lineLimit(day.isRun ? 1 : 3)
                .minimumScaleFactor(0.6)
            if let kind = day.kind {
                Text(kind).font(.system(size: 14)).foregroundColor(.white).lineLimit(small ? 2 : 1).minimumScaleFactor(0.8)
            }
            ForEach(Array((day.stats ?? []).prefix(small ? 1 : 2).enumerated()), id: \.offset) { _, stat in
                statLine(stat, small: small)
            }
            if let effort = day.effort, (1...5).contains(effort) { dots(effort) }
            if !small, let phrase = day.phrase {
                Text(phrase).font(.system(size: 13)).foregroundColor(.white.opacity(0.85)).lineLimit(2).minimumScaleFactor(0.85)
            }
            if !small, let cta = day.cta, let url = day.ctaURL {
                Link(destination: url) {
                    Text(cta)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundColor(HomeWidgetPalette.ctaText)
                        .lineLimit(1)
                        .padding(.vertical, 7)
                        .padding(.horizontal, 14)
                        .frame(maxWidth: large ? .infinity : nil)
                        .background(Capsule().fill(HomeWidgetPalette.cta))
                }
                .frame(maxWidth: .infinity, alignment: large ? .center : .trailing)
                .padding(.top, 2)
            }
            if large {
                ForEach(Array((day.upcoming ?? []).prefix(2).enumerated()), id: \.offset) { _, next in
                    HStack(spacing: 6) {
                        Circle().fill(HomeWidgetPalette.label(next.tint)).frame(width: 7, height: 7)
                        Text(next.day).font(.system(size: 13)).foregroundColor(.white.opacity(0.7))
                        Text(next.text).font(.system(size: 13)).foregroundColor(.white).lineLimit(1)
                    }
                    .padding(.top, 2)
                }
                if let footer = day.footer {
                    Text(footer).font(.system(size: 12)).foregroundColor(.white.opacity(0.7)).lineLimit(1).padding(.top, 2)
                }
            }
        }
    }

    private func statLine(_ stat: HomeWidgetStat, small: Bool) -> some View {
        var text = Text(stat.value).font(.system(size: small ? 14 : 15, weight: .bold)).foregroundColor(.white)
        if let caption = stat.caption, !small {
            text = text + Text(" " + caption).font(.system(size: 12)).foregroundColor(.white.opacity(0.7))
        }
        return text.lineLimit(1).minimumScaleFactor(0.75)
    }

    private func dots(_ effort: Int) -> some View {
        HStack(spacing: 4) {
            ForEach(1...5, id: \.self) { n in
                Circle()
                    .fill(n <= effort ? HomeWidgetPalette.label(day.tint) : Color.white.opacity(0.25))
                    .frame(width: 7, height: 7)
            }
        }
        .accessibilityLabel(Text("\(effort)/5"))
    }
}

struct HomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetShared.kind, provider: HomeWidgetProvider()) { entry in
            HomeWidgetView(day: entry.day).widgetURL(entry.day.url)
        }
        .configurationDisplayName(HomeWidgetCopy.name)
        .description(HomeWidgetCopy.description)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

// The gallery's two strings, in the app's three languages (the extension has no string catalog).
enum HomeWidgetCopy {
    private static var language: String { String(Locale.preferredLanguages.first?.prefix(2) ?? "en") }
    static var name: String {
        language == "fr" ? "Prochaine sortie" : language == "es" ? "Próximo entrenamiento" : "Next run"
    }
    static var description: String {
        language == "fr" ? "Ta prochaine sortie, sur ton écran d'accueil ou verrouillé."
            : language == "es" ? "Tu próximo entrenamiento, en tu pantalla de inicio o de bloqueo."
            : "Your next run, on your home or lock screen."
    }
}
