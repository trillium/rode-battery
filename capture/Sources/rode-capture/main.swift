// rode-capture — the ONE Screen-Recording-permission target.
//
// Finds the RØDE Connect window and captures it window-scoped (so it works even
// if the window is occluded), then emits a single JSON object on stdout:
//
//   { "status": "ok", "pngBase64": "<base64 RGBA PNG of the window>",
//     "windowBounds": { "x":.., "y":.., "w":.., "h":.. }, "scale": 2.0 }
//   { "status": "permission-denied" | "app-not-running" | "window-missing"
//     | "read-error", "detail": "..." }
//
// The TypeScript layer decodes the PNG and runs the deterministic pixel reader,
// so ALL battery logic lives in TS and is testable offline against fixtures.
// This binary does no pixel interpretation — capture only.
//
// Non-ok states are ALWAYS distinct — never a false 0%.

import Foundation
import AppKit
import CoreGraphics
import ScreenCaptureKit
import UniformTypeIdentifiers
import ImageIO

// Bare CLI executables have no WindowServer connection, which crashes
// SCContentFilter(desktopIndependentWindow:) deep inside SkyLight
// (CGS_REQUIRE_INIT). Touching NSApplication.shared forces AppKit to
// establish that connection before any CGS-backed API runs.
_ = NSApplication.shared

// RØDE Connect's process owner name as reported by the window server.
// Verify the exact string on the live machine with:
//   /usr/bin/log or a debug dump; the value below matches "RODE Connect".
// If capture returns window-missing while the app is clearly running, dump
// candidate owner names via the --list flag below.
let RODE_OWNER_CANDIDATES = ["RODE Connect", "RØDE Connect", "RODE Central", "RODECaster"]

struct OutJSON {
    static func emit(_ dict: [String: Any]) {
        if let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
           let s = String(data: data, encoding: .utf8) {
            print(s)
        } else {
            print("{\"status\":\"read-error\",\"detail\":\"json serialize failed\"}")
        }
    }
    static func fail(_ status: String, _ detail: String) -> Never {
        emit(["status": status, "detail": detail])
        exit(0) // exit 0: the JSON status carries the error, not the exit code
    }
}

// MARK: - main capture via ScreenCaptureKit

let sema = DispatchSemaphore(value: 0)

// MARK: - list mode (debug: dump SCK-visible app names)

if CommandLine.arguments.contains("--list-sck") || CommandLine.arguments.contains("--list") {
    Task {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            var appNames: [String: Int] = [:]
            for w in content.windows {
                if let app = w.owningApplication {
                    let name = app.applicationName
                    appNames[name] = (appNames[name] ?? 0) + 1
                }
            }
            OutJSON.emit(["status": "ok", "sck_app_names": appNames])
        } catch {
            OutJSON.fail("permission-denied", "SCShareableContent failed: \(error.localizedDescription)")
        }
        sema.signal()
    }
    sema.wait()
    exit(0)
}

func pngBase64(from cgImage: CGImage) -> String? {
    let data = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
        return nil
    }
    CGImageDestinationAddImage(dest, cgImage, nil)
    guard CGImageDestinationFinalize(dest) else { return nil }
    return (data as Data).base64EncodedString()
}

Task {
    // 1. Enumerate shareable content. Empty content => Screen-Recording not granted.
    let content: SCShareableContent
    do {
        content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    } catch {
        OutJSON.fail("permission-denied", "SCShareableContent failed: \(error.localizedDescription)")
    }

    if content.windows.isEmpty {
        OutJSON.fail("permission-denied", "SCShareableContent has no windows (Screen-Recording TCC likely not granted)")
    }

    // 2. Find the RØDE Connect SCWindow by owning application name.
    let rodeWindows = content.windows.filter { w in
        guard let app = w.owningApplication else { return false }
        return RODE_OWNER_CANDIDATES.contains(app.applicationName)
            && w.frame.width > 100 && w.frame.height > 100
    }

    guard let window = rodeWindows.max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }) else {
        OutJSON.fail("app-not-running", "no RODE Connect window in \(content.windows.count) SCK windows; run with --list-sck to see app names")
    }

    // 3. Window-scoped filter — captures even if occluded.
    let filter = SCContentFilter(desktopIndependentWindow: window)

    let config = SCStreamConfiguration()
    let scale = filter.pointPixelScale // retina factor
    config.width = Int(window.frame.width * CGFloat(scale))
    config.height = Int(window.frame.height * CGFloat(scale))
    config.showsCursor = false
    config.scalesToFit = true

    do {
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard let b64 = pngBase64(from: image) else {
            OutJSON.fail("read-error", "PNG encode failed")
        }
        OutJSON.emit([
            "status": "ok",
            "pngBase64": b64,
            "windowBounds": [
                "x": window.frame.origin.x, "y": window.frame.origin.y,
                "w": window.frame.width, "h": window.frame.height
            ],
            "scale": Double(scale)
        ])
        sema.signal()
    } catch {
        OutJSON.fail("read-error", "SCScreenshotManager failed: \(error.localizedDescription)")
    }
}

sema.wait()
