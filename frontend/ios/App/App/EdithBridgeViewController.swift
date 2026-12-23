import UIKit
import Capacitor

/// Registers the local EdithOrb plugin with the Capacitor bridge.
final class EdithBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(EdithOrbPlugin())
    }
}
