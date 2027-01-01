// Presses Command V in T3 Code, once. Ends with 1 when T3 Code isn't in front or macOS doesn't let it press keys.
import AppKit

guard CGPreflightPostEventAccess(), NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.hasPrefix("com.t3tools.t3code") == true else { exit(1) }
let keyV: CGKeyCode = 9
for down in [true, false] {
    let press = CGEvent(keyboardEventSource: nil, virtualKey: keyV, keyDown: down)!
    press.flags = .maskCommand
    press.post(tap: .cghidEventTap)
}
usleep(50_000)  // The events are lost if this ends before macOS has taken them.
