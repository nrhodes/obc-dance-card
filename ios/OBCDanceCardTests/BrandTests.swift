//
//  BrandTests.swift
//  Port of `web/src/brand.test.ts`: the project file cannot read `Brand`, so
//  it spells the product's short name literally. This keeps the home-screen
//  label in step with `Brand.productShortName` and stops a club's name
//  creeping back in.
//

import XCTest
@testable import OBCDanceCard

final class BrandTests: XCTestCase {
    private func projectFile() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()          // OBCDanceCardTests
            .deletingLastPathComponent()          // ios
            .appendingPathComponent("OBCDanceCard.xcodeproj/project.pbxproj")
        return try String(contentsOf: url, encoding: .utf8)
    }

    func testDisplayNameIsTheProductShortName() throws {
        let pbxproj = try projectFile()
        let expected = "INFOPLIST_KEY_CFBundleDisplayName = \"\(Brand.productShortName)\";"
        XCTAssertTrue(pbxproj.contains(expected), "CFBundleDisplayName must be \(Brand.productShortName)")
        XCTAssertFalse(pbxproj.contains("CFBundleDisplayName = \"Dance Card\""))
    }

    func testNothingNamesAParticularClub() throws {
        XCTAssertFalse(try projectFile().contains("Orewa"))
        XCTAssertFalse(Brand.productName.contains("Orewa"))
    }

    func testMirrorsSharedBrand() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("shared/src/brand.ts")
        let ts = try String(contentsOf: url, encoding: .utf8)
        XCTAssertTrue(ts.contains("PRODUCT_NAME = '\(Brand.productName)'"))
        XCTAssertTrue(ts.contains("PRODUCT_SHORT_NAME = '\(Brand.productShortName)'"))
        XCTAssertTrue(ts.contains("SUPPORT_EMAIL = '\(Brand.supportEmail)'"))
    }
}
