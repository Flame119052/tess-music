import AppKit
import Foundation

@main
enum MiniPlaybackTest {
  static func main() {
    var requests: [(NSImage?) -> Void] = []
    let spotify = Spotify(loadArtwork: { _, done in requests.append(done) })
    let a = Track(id: "a", artURL: "https://example.invalid/a", duration: 60, position: 4, playing: true)
    let b = Track(id: "b", artURL: "https://example.invalid/b", duration: 60, position: 7, playing: true)

    spotify.acceptSample(running: true, track: a)
    spotify.acceptSample(running: false, track: nil)
    precondition(!spotify.running)
    if spotify.track.playing { fatalError("Spotify quit but Mini still says it is playing") }
    let frozen = spotify.livePosition
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(spotify.livePosition == frozen, "progress moved after Spotify quit")

    spotify.acceptSample(running: true, track: b)
    precondition(requests.count == 2)
    let oldImage = NSImage(size: NSSize(width: 1, height: 1))
    let newImage = NSImage(size: NSSize(width: 2, height: 2))
    requests[1](newImage)
    requests[0](oldImage)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(spotify.art === newImage, "an earlier artwork request replaced the current song's artwork")
    spotify.acceptSample(running: true, track: a)
    spotify.acceptSample(running: true, track: b)
    precondition(spotify.art == nil, "new track keeps the previous cover while it loads")
    precondition(requests.count == 4)
    requests[2](oldImage)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(spotify.art == nil, "old artwork appears while the new track is loading")
    requests[3](newImage)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(spotify.art === newImage)

    // A failed artwork download retries after a growing wait, then stops after a few attempts.
    var now = Date(timeIntervalSince1970: 1000)
    var retries: [(NSImage?) -> Void] = []
    let retrying = Spotify(loadArtwork: { _, done in retries.append(done) }, now: { now })
    let c = Track(id: "c", artURL: "https://example.invalid/c", duration: 60, position: 1, playing: true)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 1)
    retries[0](nil)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(retrying.art == nil)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 1, "failed artwork retried immediately")
    now = now.addingTimeInterval(2)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 2, "failed artwork did not wait before its first retry")
    retries[1](nil)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    now = now.addingTimeInterval(3.9)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 2, "second artwork retry did not wait longer")
    now = now.addingTimeInterval(0.2)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 3)
    retries[2](nil)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    now = now.addingTimeInterval(8)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 4)
    retries[3](nil)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    now = now.addingTimeInterval(3600)
    retrying.acceptSample(running: true, track: c)
    precondition(retries.count == 4, "failed artwork kept retrying for ever")
    let d = Track(id: "d", artURL: "https://example.invalid/d", duration: 60, position: 1, playing: true)
    retrying.acceptSample(running: true, track: d)
    precondition(retries.count == 5, "a new track did not try its artwork")
    let freshImage = NSImage(size: NSSize(width: 3, height: 3))
    retries[4](freshImage)
    RunLoop.main.run(until: Date().addingTimeInterval(0.03))
    precondition(retrying.art === freshImage)

    // Controls do nothing while Spotify is closed, so they cannot start another copy.
    var scripts: [String] = []
    let controls = Spotify(spotifyRunning: { false }, runScript: { source in scripts.append(source); return nil })
    controls.playPause()
    controls.next()
    controls.previous()
    controls.seek(10)
    precondition(scripts.isEmpty, "a control sent AppleScript while Spotify was closed")

    // openSpotify prefers the configured SPOTIFY path from updater.env when it is Spotify's own app.
    let box = FileManager.default.temporaryDirectory.appendingPathComponent("tess-mini-test-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: box) }
    let app = box.appendingPathComponent("Configured Spotify.app")
    let contents = app.appendingPathComponent("Contents")
    try! FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
    let plist = """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.spotify.client</string></dict></plist>
    """
    try! plist.write(to: contents.appendingPathComponent("Info.plist"), atomically: true, encoding: .utf8)
    let env = box.appendingPathComponent("updater.env")
    try! "SPOTIFY='\(app.path)'\n".write(to: env, atomically: true, encoding: .utf8)
    var opened: [URL] = []
    let fallback = URL(fileURLWithPath: "/Applications/Fallback Spotify.app")
    let opener = Spotify(spotifyRunning: { false }, openURL: { opened.append($0) }, fallbackSpotify: { fallback }, envPath: env.path)
    opener.openSpotify()
    precondition(opened.count == 1 && opened[0].path == app.path, "the configured SPOTIFY app was not opened")
    try! FileManager.default.removeItem(at: app)
    opened = []
    opener.openSpotify()
    precondition(opened.count == 1 && opened[0].path == fallback.path, "a missing configured app did not fall back")
    let otherApp = box.appendingPathComponent("Other.app")
    let otherContents = otherApp.appendingPathComponent("Contents")
    try! FileManager.default.createDirectory(at: otherContents, withIntermediateDirectories: true)
    try! plist.replacingOccurrences(of: "com.spotify.client", with: "com.example.other")
      .write(to: otherContents.appendingPathComponent("Info.plist"), atomically: true, encoding: .utf8)
    try! "SPOTIFY='\(otherApp.path)'\n".write(to: env, atomically: true, encoding: .utf8)
    opened = []
    opener.openSpotify()
    precondition(opened.count == 1 && opened[0].path == fallback.path, "an app with another bundle id was opened")

    print("Mini playback tests passed (quit freezes progress, rapid skips discard earlier artwork, failed artwork retries with a growing wait and stops, controls stay quiet while Spotify is closed, openSpotify prefers the configured app)")
  }
}
