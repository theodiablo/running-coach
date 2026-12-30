import WidgetKit
import SwiftUI

// Widget-extension entry point. Its deployment target matches the app's (16.4), past the
// Live Activities floor (16.2), so no availability gating is needed inside it.
@main
struct LiveActivityWidgetBundle: WidgetBundle {
    var body: some Widget {
        RunLiveActivityWidget()
        HomeWidget()
    }
}
