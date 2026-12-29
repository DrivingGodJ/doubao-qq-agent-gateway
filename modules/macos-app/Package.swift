// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "DoubaoQQGateway",
    defaultLocalization: "zh-Hans",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(
            name: "DoubaoQQGateway",
            targets: ["DoubaoQQGateway"]
        )
    ],
    targets: [
        .executableTarget(
            name: "DoubaoQQGateway",
            path: "Sources/DoubaoQQGateway"
        ),
        .testTarget(
            name: "DoubaoQQGatewayTests",
            dependencies: ["DoubaoQQGateway"],
            path: "Tests/DoubaoQQGatewayTests"
        )
    ]
)
