import UIKit
import Capacitor

// The window comes from Main.storyboard (UISceneStoryboardFile), so MainViewController keeps registering the local plugins.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // A widget tap that launched the app; Capacitor also sees the link, which the JS classifier ignores.
        connectionOptions.urlContexts.forEach { _ = HomeWidgetPlugin.open($0.url) }
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        // Widget taps go to their own plugin, never to Capacitor's appUrlOpen.
        let others = URLContexts.filter { !HomeWidgetPlugin.open($0.url) }
        if !others.isEmpty { SceneDelegateProxy.shared.scene(scene, openURLContexts: others) }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
