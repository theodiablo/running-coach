import Foundation
import Capacitor
import WidgetKit

// The iOS half of the home-screen widget seam (src/widget/homeWidget.ts, docs/home-widget.md):
// stores the payload where the widget extension reads it and hands widget taps to JS.
// iOS has no API to place a widget, so requestPin always answers false.
@objc(HomeWidgetPlugin)
public class HomeWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HomeWidgetPlugin"
    public let jsName = "HomeWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setPayload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPin", returnType: CAPPluginReturnPromise),
    ]

    // A tap can arrive before the bridge has loaded this plugin (a cold start).
    private static weak var live: HomeWidgetPlugin?
    private static var waiting: [[String: Any]] = []

    // Called by SceneDelegate, on the main thread. True when the link was a widget tap.
    static func open(_ url: URL) -> Bool {
        guard HomeWidgetShared.isTap(url) else { return false }
        guard let event = HomeWidgetShared.tap(from: url) else { return true }
        if let plugin = live { plugin.notifyListeners("widgetTap", data: event, retainUntilConsumed: true) }
        else { waiting.append(event) }
        return true
    }

    override public func load() {
        HomeWidgetPlugin.live = self
        let events = HomeWidgetPlugin.waiting
        HomeWidgetPlugin.waiting = []
        events.forEach { notifyListeners("widgetTap", data: $0, retainUntilConsumed: true) }
    }

    @objc func setPayload(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { return call.reject("json required") }
        guard let defaults = HomeWidgetShared.defaults else { return call.reject("app group unavailable") }
        defaults.set(json, forKey: HomeWidgetShared.payloadKey)
        WidgetCenter.shared.reloadTimelines(ofKind: HomeWidgetShared.kind)
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        HomeWidgetShared.defaults?.removeObject(forKey: HomeWidgetShared.payloadKey)
        WidgetCenter.shared.reloadTimelines(ofKind: HomeWidgetShared.kind)
        call.resolve()
    }

    @objc func status(_ call: CAPPluginCall) {
        WidgetCenter.shared.getCurrentConfigurations { result in
            let count: Int
            switch result {
            case .success(let widgets): count = widgets.filter { $0.kind == HomeWidgetShared.kind }.count
            case .failure: count = 0
            }
            call.resolve(["pinSupported": false, "count": count])
        }
    }

    @objc func requestPin(_ call: CAPPluginCall) {
        call.resolve(["requested": false])
    }
}
