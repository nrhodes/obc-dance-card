//
//  Brand.swift
//  What the product is called — the Swift mirror of `shared/src/brand.ts`
//  (plan §21 B14.8 stage 3). Used wherever no single club is in view: the
//  app's own name in Settings and on the lock screen. Wherever one club IS in
//  view, show its `Club.name` instead — never spell a club's name in code.
//
//  The home-screen label (`CFBundleDisplayName` in the project file) is the
//  short name, as the web's manifest `short_name` is: iOS truncates anything
//  longer than about a dozen characters. The project file cannot read this
//  constant, so `BrandTests` checks the two agree.
//

import Foundation

enum Brand {
    /// `PRODUCT_NAME` in `shared/src/brand.ts`.
    static let productName = "Bridge Programme"

    /// `PRODUCT_SHORT_NAME`: for places with room for about a dozen characters —
    /// the home-screen label, and so the app's name under Settings.
    static let productShortName = "Programme"

    /// `SUPPORT_EMAIL`: help with the programme itself, as opposed to a club matter.
    static let supportEmail = "support@bridgeprogramme.nz"
}
