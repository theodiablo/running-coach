import Foundation

// What the app and the widget extension share (docs/home-widget.md, "iPhone"): the App Group
// store and the tap link. Enums mirror src/utils/homeWidgetTypes.ts.
enum HomeWidgetShared {
    static let group = "group.solutions.camboulive.run"
    static let payloadKey = "home_widget_payload"
    static let kind = "HomeWidget"

    private static let scheme = "solutions.camboulive.run"
    private static let host = "widget"
    private static let states: Set<String> = ["run", "race", "rest", "done", "open", "skipped", "small", "comeback", "preplan", "noplan", "stale"]
    private static let lines: Set<String> = ["tenMinutes", "nothingToCatchUp", "got15", "reason", "stillYourPlan", "shoesOn", "fiveOutFiveBack",
        "slowWelcome", "slowCounts", "planFits", "oneRun", "tooMuchPlan"]
    private static let targets: Set<String> = ["home", "start", "changePlan"]

    // nil when the App Group is missing from the build's entitlements (the suite alone would not say).
    static var defaults: UserDefaults? {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil else { return nil }
        return UserDefaults(suiteName: group)
    }

    static func readPayload() -> String? { defaults?.string(forKey: payloadKey) }

    // Path only, no query: a query would be read as an auth callback by the app's deep-link classifier.
    static func tapURL(state: String, target: String, line: String?) -> URL? {
        var path = "/\(state)/\(target)"
        if let line = line, lines.contains(line) { path += "/\(line)" }
        return URL(string: "\(scheme)://\(host)\(path)")
    }

    static func isTap(_ url: URL) -> Bool { url.scheme == scheme && url.host == host }

    // The event the JS seam expects, or nil for a link that is not a valid widget tap.
    static func tap(from url: URL) -> [String: Any]? {
        guard isTap(url) else { return nil }
        let parts = url.path.split(separator: "/").map(String.init)
        guard parts.count >= 2, states.contains(parts[0]), targets.contains(parts[1]) else { return nil }
        var event: [String: Any] = ["state": parts[0], "target": parts[1], "at": Int(Date().timeIntervalSince1970 * 1000)]
        if parts.count >= 3, lines.contains(parts[2]) { event["line"] = parts[2] }
        return event
    }
}
