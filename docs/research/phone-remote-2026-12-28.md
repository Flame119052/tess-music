# Tess on a phone: a remote beside the Spotify app (put off)

Researched 28 December 2026. **Not being built now** (D-255, issue #8). This is where to start when it is picked up.
The earlier study of why the desktop theme cannot be ported is `spotify-mobile-port-2026-11-12.md`.

## The idea

Keep the real Spotify app open on the phone and press play there. Switch to a Tess web page on the same phone, and
control that playback from it: a Tess-looking player and lyrics on top of Spotify's own app.

**It can work.** This is Spotify Connect through the Web API: the Spotify app plays the sound, and the page only sends
"pause", "next", "seek" and reads what is playing. The same page would control the Mac or a speaker.

## Limits

- **Premium.** The playback commands only work for Premium accounts
  ([start playback](https://developer.spotify.com/documentation/web-api/reference/start-a-users-playback)), and a
  development-mode app needs its owner to have Premium
  ([migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)).
- **Five people.** A development-mode app serves at most five users, each added by name (same guide). The wider
  quota is for registered organisations with a large audience, so this cannot ship to everyone.
- **A paused phone drops off.** While music plays, the phone stays controllable. Developers report that iOS suspends
  a paused Spotify app after a while and it leaves the device list, so the fix is to open Spotify and press play again
  ([report](https://github.com/digitaleraluhut/homelab-apps/pull/191),
  [report](https://github.com/spotify/web-api/issues/990)). Community reports, not tested by us: **test this first.**
- **No lyrics from the public API.** The old prototype called Spotify's private lyrics address, which may refuse a
  web page. Plan on LRCLIB (the desktop theme's fallback) and check how many songs it covers.
- **Policy.** Spotify's [developer policy](https://developer.spotify.com/policy) forbids apps that replace a core
  Spotify experience. A remote and lyrics screen adds to the app; a full copy of its library and browsing would not.
- **No restyling the Spotify app itself.** It is a signed native app with nothing to inject into.

## Features that only make sense on a phone

Ideas, none tested:

| Idea | What to check |
| --- | --- |
| Swipe the record to skip, drag it to scrub | Feels good next to iOS edge gestures |
| Turn the phone sideways: full-screen vinyl with the clock, for a bedside or desk | Screen Wake Lock in a home-screen app |
| Lyrics held large, tap a line to jump there | Timing accuracy over the Connect delay |
| Share a lyric card from the share sheet | Spotify's and the lyric source's rules on reuse |
| "Play it on the Mac instead" in one tap | Device list reliability |
| Lock-screen controls | iOS shows them only for a page making sound; the old prototype looped silence to get them, which iOS can stop honouring at any time |

Vibration on tap is not available to web pages on iPhone.

## When it is picked up

1. One-day test on a real phone: play in Spotify, switch to a bare page, pause, wait 1, 5 and 30 minutes, press play.
2. If that holds up, build remote plus lyrics only, from today's Tess look.
3. Needs from Krish: a Spotify developer app (its Client ID) and an OK to publish the page.

**Listening history across devices** was raised at the same time. It is a separate decision: today the history never
leaves the Mac. The option suggested was a one-time pairing code with end-to-end encryption.

## The old prototype

`companion/`, `tools/companion.mjs` and `tools/companion-icons.mjs` were removed on 28 December 2026. It was never
published and predates the current look. To read it: `git show dace1d9:companion/src/app.js`.
