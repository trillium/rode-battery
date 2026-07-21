// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "rode-capture",
    platforms: [
        .macOS(.v14) // ScreenCaptureKit SCScreenshotManager requires macOS 14+
    ],
    targets: [
        .executableTarget(
            name: "rode-capture",
            path: "Sources/rode-capture"
        )
    ]
)
