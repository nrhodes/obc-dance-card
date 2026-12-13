#!/bin/sh
# Renders web/icon-src/icon.svg to every size the web app and the iOS app use.
# Needs ImageMagick 7 (`magick`). Run from anywhere.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
svg="$here/icon.svg"
web="$here/../public"
ios="$here/../../ios/OBCDanceCard/Assets.xcassets/AppIcon.appiconset"
# 8-bit RGB, no alpha: App Store Connect rejects an app icon with an alpha channel.
render() { magick -density 400 "$svg" -resize "$1x$1" -alpha off -depth 8 -strip "$2"; }
render 1024 "$ios/icon-1024.png"
render 512  "$web/pwa-512x512.png"
render 512  "$web/maskable-512x512.png"
render 192  "$web/pwa-192x192.png"
render 180  "$web/apple-touch-icon.png"
magick -density 400 "$svg" -resize 32x32 -alpha off -depth 8 -strip "$web/favicon.ico"
