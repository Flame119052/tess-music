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
    print("Mini playback tests passed (quit freezes progress, rapid skips discard earlier artwork)")
  }
}
