# Status

What's true right now, what's open, and what's waiting on whom. Update this when something user-visible changes.

## macOS permission guidance, 28 Dec 2026

A pull request for #28 asks on a schedule when macOS blocks Tess, covers theme updates, and makes `tess status` show
three versions. It passes sandbox tests only. The real App Management prompt, list entry and card still need a Mac.

## Welcome and What's New, 27 Dec 2026

Both are now a record with two sides: side A teaches by doing, side B walks round the real controls (D-244). The room
is near black, the controls are white, and the only colour is the covers' own pixels. Krish
approved the design for now (#319). With Tess 3 every existing listener gets the whole of it once (D-252). Checked on the stand-in page only. Still to check in real Spotify: the
window's own buttons over side A, side B on the real pages, a real song's video, and CPU on a Mac.

## Tess DJ card and Home's light, 27 Dec 2026

The playing song owns the window's light and the Dial only tints itself while browsed; Tess DJ has its own card on
Home (D-229, D-230). Checked on the stand-in page only. Still to judge in real Spotify: the look and the cost.
## Buttons that did the wrong thing (27 Dec 2026, in review)

The plus could press Spotify's "Hide in this playlist" and skip the song; full-screen Shuffle and Repeat never looked
switched on; a quick second click on the Dial could play a different cover; Previous and Next sat off-centre.
Fixed and tested on the stand-in page; not yet checked in real Spotify.

## Pop-ups, 27 Dec 2026

Menus, dialogs, "Add to playlist", pop-overs, tooltips and small messages share one glass lit by the playing cover
(D-222; coverage in [screens.md](screens.md) section 7). Checked on the stand-in page only, not yet seen in real Spotify.
## The player and the song's colour, 27 Dec 2026

After Krish's MacBook pass: the app takes its colour from the playing cover again, the bar begins at the cover, the
full-screen controls are larger, lyrics are timed to the singing and fill word by word, and the queue goes back to the
start of the list (D-224 to D-226). The side panel's lyrics card now fills the same way (D-243). Checked on the stand-in page only. Still to judge in real Spotify: whether the two
late songs are now in time, how the queue reaches back on a real playlist or album, and the cost of the drifting light.

## Five layout fixes, 27 Dec 2026

Home's list rows with linked descriptions, the empty playlist page, the artist's About pop-up, the size of the top
search field and Home, and faded artist names in side-panel lists are fixed on the stand-in page. None has been
checked in the real Spotify app yet, and nothing here has been released.

## Sign-in screen, 27 Dec 2026

Spotify's sign-in gets the Tess look (#293, D-219, D-220). Checked on a stand-in that runs Spotify's own sign-in code with
no network: 800 to 1440 wide, 600 high, German and Arabic, keyboard, reduced motion. Never seen on a Mac or in a real
Spotify: the Mac build of the sign-in app, the real fonts and a real sign-in are still to check. In a draft PR; not merged.

## The new look, 27 Dec 2026

`next/look` joins the earlier drafts and restyles every page: one dark window lit by a cover, a long Home, a simpler
playlist page, the calm library and the 3D record in full screen (D-184, D-193 to D-201). It also removes the style rule that made
Spotify restyle everything on each small change (D-200, [#294](https://github.com/Flame119052/tess-music/pull/294)
carries that fix alone). It has been looked at in the real app once, by hot-loading it. Open: a before and after of the
speed on a real Mac, Tess's section in Spotify's Settings, which does not appear in the real app, and a full pass over
the dialogs. Not merged, not released.

## Listening record in the library, 26 Dec 2026

The sidebar draft on `next/sidebar` (#181, #187, #189) shows this account’s week on this Mac, with a record you
can explore by day, past weeks, and a separate sort on each library shelf. Settings can erase the record.
Checks use generated art and listening on a stand-in page. Real Spotify, VoiceOver and Mac performance remain
open. This draft has not shipped.

## Playlist run and library panel, 27 Dec 2026

On a branch awaiting review: the playlist shelf is now a still strip of the whole playlist to drag through, and the
library shows Spotify's own recent and top listening under Tess's record. Checked on the stand-in page only. The public
Web API refused on a real Mac (429) and was dropped; the in-app sources that replaced it are unconfirmed (D-231, D-232).

## Broken on purpose, 28 Dec 2026

Saved settings of the wrong shape, or Spicetify's menu failing, no longer stop Tess half way through starting, and
unloading a rejected release now removes Home too. `tools/test-break.mjs` covers these on the stand-in page. Nothing
has run in the real Spotify app.

## Listening on Home, 27 Dec 2026

The `next/taste` draft on top of `next/all` adds a current-song shortcut, distinct covers, lasting Home
hides and an optional Tess DJ (#191, #181). It offers one ordering API to the sidebar. The sidebar
branch supplies the account and the shared listening tracker. Until those arrive, this branch uses
Spotify's own choices and session-only feedback. See [the synthetic replay](algorithms.md#predicting-the-next-play).
Real Mac timing, Spotify's queue transitions and the availability of related music are still open.
Nothing here has been released.

## Tess DJ history and continuing sets, 27 Dec 2026

The #310 branch keeps the whole DJ session available through Previous,
Next and the full-screen queue. Home previews the next song. The picker
spaces out artists and learns from skips, replays and artist transitions.
It also learns which discoveries work and brings promising tracks back over
the next few days. See the [generated comparison](algorithms.md#tess-dj). The built theme ran
on a stand-in Spotify page. Mac media keys, live metadata and song changes
still need checking. This change has not shipped.

## Startup and live updates, 27 Dec 2026

[Draft #290](https://github.com/Flame119052/tess-music/pull/290) brings the playing bar up with working controls
and shares the work of handling simultaneous song and player updates. The [Linux measurements](startup-profile.md)
still miss the 10 ms startup goal. A heavily slowed launch can show Spotify's own bar first. The real Mac
launch, visible playback, idle CPU and memory still need checking. This work has not shipped.

## Theme integration, 26 Dec 2026

[Draft #287](https://github.com/Flame119052/tess-music/pull/287) combines the verified cached start, live Spotify
events and the neutral layout on `next/theme`. Full-screen queue browsing, word highlights, Video, artist pages,
the miniplayer, sticky columns and the responsive Dial are in that draft. Playlist and artist pictures have their
own space above or beside their labels. The expanded library centres its player on the shelf.

[Draft #289](https://github.com/Flame119052/tess-music/pull/289) (`next/stage`) builds on it: the 3D record and a
tonearm you can pick up in full screen and the side panel, the queue as covers in one space, and opening,
closing and changing looks as one continuous move that can be interrupted (D-184). Not merged, not on any Mac yet.

Chrome checks use a stand-in Spotify page. Real macOS layout, event delivery and startup speed still need checking.
The Linux startup and Dial performance budgets remain open. Nothing in this draft has been released.
## Install and recovery, 26 Dec 2026

[Draft #285](https://github.com/Flame119052/tess-music/pull/285) combines the first-launch, permission, sleep,
health check and Mini fixes. It keeps a complete interface in place during patching and checks for a usable loader
before switching. The draft has not shipped. The runner simulates a permission denial on a copy of Spotify.
The actual App Management prompt, a different owner's files and Mini's behaviour during playback still need a test
Mac (#28, #231). The optional blank-player field requires approval and a database migration. No Mac sends it here.

Support chat is retired (#256). The older setup notes below record earlier work. Health reports, rescue, the
wake check and the doctor remain in use.

## Earlier updates

Player update, 24 Dec 2026. A fix for #220 (a song plays but its title, artwork and lyrics stay blank after a slow start) passes local tests. It has not run in the real Spotify app yet. Speed update, 24 Dec 2026. Tess no longer waits for Spotify's slower services before it appears, and does about a tenth of the work while scrolling on the stand-in page (#200, #58). Not yet measured in the real app. Layout update, 12 Dec 2026. A fix for #200 restores the library and page on four-row layouts in local tests. Confirmation on the affected Mac is pending. Other issue entries below are from 23 Nov 2026.

## Releases

| Channel | Who follows it | Version |
| --- | --- | --- |
| `dev` | Krish's Mac (internal) | follows every push to `main` |
| `beta` | beta testers | [Current beta](https://github.com/Flame119052/tess-music/blob/beta/dist/manifest.json) |
| `stable` | everyone else | [Current stable](https://github.com/Flame119052/tess-music/blob/stable/dist/manifest.json) |

Merging a release change after the [required checks and reviews](workflow.md) builds it on `dev`.
The owner approves each public step in GitHub’s `release` environment. Use `declare` to copy the dev build
to beta. After testing beta, use `promote` to copy that same build to stable.
Installs on record (health inbox): the owner's Mac (dev) and one user's Mac (stable, repaired 13 Nov after the 0.1.0
helper blanked its Spotify).

The Spotify navigation crash, Support page-check timeout, and Discography layout fixes passed a local Spotify run on
the owner's Mac. They await merge into `main` (#161, #162, #163, D-118).

## Support bot

PR #167 updates the daily chat caps and fixes stale replies on open, reset, and Mini restart (#165, #166, #168).
The Screen Recording instructions now explain how to reopen Tess Mini and reconnect. The macOS window lookup
was checked locally. Capture after a live permission change still needs verification.

Built and tested in `support/` (#70, D-76, D-77, D-95, D-102): **one isolated Hermes bot (`tess-support`) on Krish's VPS**,
on OpenCode Go (`opencode-go/deepseek-v4.1-flash`) with a hard daily cap (40 shared replies/day, 20/person/day), that
Krish and a trusted tester message. It works out what broke from Tess's own doctor report and their screenshots and
**posts it to the inbox** — `POST /v1/support`, token-authenticated, stored beside the health reports. Krish's side
reads it with `tools/reports.mjs support list` and files the issue with its P0–P3 and area labels; **the bot itself
never files, and has no GitHub token or `gh` at all**. Access is an allowlist only Krish can change, on the server
over SSH (D-79).

A Mac profile lives in `support/mac/` (D-104, D-105, D-106, D-110, #121). It has no Telegram and no gateway. The model base is
`${TESS_INBOX}/v1/support` (Hermes posts to `/chat/completions` under it) and the bearer is the per-person support token.
The model has no shell. A visit is a fixed set of tools: doctor, a still of the Spotify window after the person says yes, or a short silent clip of just that window after its own separate yes (D-115, #128), then the scrubbed text and the evidence posted to the inbox. It cannot record the whole screen, another window, or the microphone.
`support/mac/install.sh` is the one command that installs that profile, a pinned Node.js for the visit, and Tess Support in the Dock (D-105).
Uninstall removes the profile, including that Node, the icon, and the Dock tile. The checks run it in a scratch home with fake disk tools.
They do not touch a real Mac. The VPS unit files are unchanged.
A real chat turn from that profile has been run against the real Worker under `wrangler dev --local` and a fake model:
the reply streams, the key stays on the Worker, the turn is counted, and a revoked code is refused with "This support
code is not active" before the model is called (`node tools/test-support-mac-chat.mjs`, D-108). Krish's steps (make a
code, send it, watch use, revoke, daily limits, Extra Usage off) are in [`support/RUNBOOK-mac.md`](../support/RUNBOOK-mac.md).
A Mac can also be invited instead (#137, D-114): `node tools/reports.mjs support invite add <install id> "<label>"`
stores only the SHA-256 of that Mac's install id, and the Mac's updater shows one native `Not now` / `Install` dialog
when it next checks. Install verifies the signed `dist/support-install.sh` before it claims a one-time token, and
`Not now` is remembered for that invite for good. Nothing about Tess Support is downloaded, shown or mentioned on a
Mac that was not invited, and no plaintext token is ever stored in D1.

**Not deployed, and not part of a release.** Before it can work: `inbox/schema.sql` applied to D1, the Worker deployed,
and the R2 bucket created — all Krish's, none done here — plus a machine, a Telegram bot and a posting token. What can be
run now: `node tools/test-inbox-support.mjs`, `node tools/test-session.mjs`, `node tools/test-reports.mjs`,
`node tools/test-support.mjs`, `node tools/test-support-mac.mjs`, `node tools/test-support-mac-install.mjs`, `node tools/test-support-mac-chat.mjs`.
The private invite (#137, D-114) also needs the new `support_invites` table applied and the Worker deployed before a Mac
can see one; `node tools/test-updater.mjs` runs the consent, signature-before-claim and claim path in a sandbox.

## Open issues (GitHub, sorted by priority — see [`triage.md`](triage.md))

| # | Priority | Area | What | State / next step |
| --- | --- | --- | --- | --- |
| #56 | `P0` | `installer`, `release-ci` | Security audit (DeepSeek V4.1 via OpenCode Go): 25 findings, 2 Critical, 4 High | Open. Releases B and C are on main (#76, #106), with #109, #110, #114 and #117. The loader refuses a part name that leaves `dist/`, an install without the pinned verifier stops, a piped uninstall from `main` does not run, and Tess Mini ignores other websites (D-98 to D-101). Still Krish: a new rescue key (SEC-06), 2FA and branch protection (SEC-12), rewriting history (#54, SEC-21), deleting `stable`'s root `install.sh` on the next promote (SEC-22), and signing the channel name plus a rev floor the page cannot rewrite (#92). |
| #68 | `P1` | `installer`, `release-ci` | Rescue line: start a new order within a minute instead of waiting up to six hours | Shipped to every Mac as the 5-minute wake check (D-63, #75): it reads two public files and starts the updater or the rescue line, which can only run its five actions (#69). Users can turn the rescue line off with `tess rescue off` (#53). |
| #53 | `P1` | `installer` | Tell users about the rescue line; `tess rescue off`, `tess status` | PR #75 review fixes implemented; sandbox checks cover persistent opt-out, older channel installs, separate wake reads, and the older-script notice. The #91 follow-ups landed too: an offline `rescue on` keeps an already-on line on, `rescue off` stops an order that has already started, a Mac without the line no longer reads the rescue branch, `tess status` says the job is loaded and whether an order is running, and an existing Mac sees the notice once after its next update (D-93). The #116 follow-ups are fixed too: the one-time notice waits for a line that is on and installed, `rescue off` no longer spends 40 s on a stop file nobody will read, and `status`/`rescue off` still see an order whose group leader has exited. Awaiting CI and reviewer acceptance; not released. |
| #54 | `P1` | `docs`, `release-ci` | Purge old issue revisions and commit messages with personal details | Waiting on Krish (Phase 1). |
| #71 | `P1` | `installer`, `release-ci` | Issue → approach → PR → dev → beta → stable, with reviewer agents | PR checks, staged releases, wake checks, and updater rollback are in place. The shared review hub owns hosted reviews (D-120). Hosted reviews are paused. See the [workflow](workflow.md) for the review gates and machine watcher requirements. |
| #148 | `P1` | `mini`, `installer`, `release-ci` | Tess Support invite as a native Liquid Glass card, not a grey dialog | Built and tested in a sandbox (D-116): `mini/TessInvite.swift` ships as the signed `invite` part to `Tess/bin/tess-invite` (and `support/mac/AppIcon.icns` gives `Tess Support.app` its matching Dock icon); `node tools/test-updater.mjs` covers the part install and rollback, exit codes 0/1/2, progress/done/failed, no token to the card, and the plain-dialog fallback. Live `NSVisualEffectView` window screenshots of invite, installing, and done states (plus offscreen snapshots) were captured and checked on macOS. |
| #137 | `P1` | `installer`, `release-ci` | Private Tess Support invite: one native Install dialog, nothing to paste | Built and tested in a sandbox (#137, D-114): `node tools/test-inbox-support.mjs`, `node tools/test-reports.mjs`, `node tools/test-updater.mjs`, `tools/check-safety.sh`. Waiting on Krish to merge, apply `inbox/schema.sql`, deploy the Worker, then promote a release whose updater knows about invites. |
| #28 | `P1` | `installer`, `patcher` | macOS App Management: ask once, never loop, approval survives updates | Shipped; `status: verify` on a real blocked Mac at next Spotify update. |
| #7 | `P1` | `patcher`, `installer` | Survive Spotify updates | Done; waiting on Krish to confirm and close. |
| #9 | `P1` | `installer`, `release-ci` | Ship Tess to any Premium Mac user | Done in practice; waiting on Krish to confirm and close. |
| #57 | `P1` | `theme` | Animations & sleep: keep vinyls and motion running when any part is visible; sleep only when hidden | Open (Phase 2, reverses #35 cutoff). |
| #58 | `P1` | `theme` | Performance & craft: keep rich Liquid Glass feel first (revisit layer/shelf-arrow trade-offs) | Open (Phase 2). |
| #60 | `P1` | `theme` | Artist page: fix Photo/Video switch being reversed, snapping back to Video, and forgetting choice | Open bug (Phase 2). |
| #63 | `P1` | `theme` | Vinyl player: fix tonearm start/end position, proportional tracking, and playback sync | Open bug (Phase 2). |
| #65 | `P1` | `theme` | Full-screen player: right side stays blank instead of filling the page when a song has no lyrics | Open bug (Phase 2). |
| #59 | `P1` | `patcher`, `release-ci` | Spicetify fork: fix Spotify button lookups directly and watch upstream for new updates | Open (Phase 2). |
| #51 | `P1` | `installer` | Installer: warn users if Spotify was dragged from a DMG (macOS blocks patching it) | Fix ready: the installer refuses a quarantined Spotify copy before reading, opening or changing anything, leaves the flag alone, and names Spotify's own installer; `node tools/test-install.mjs` and `tools/check-safety.sh` cover it (D-22). Awaiting CI and reviewer acceptance; not released. |
| #61 | `P2` | `theme` | Library: separate Blends and Playlists in the expanded view and filter | Open (Phase 2). |
| #45 | `P2` | `theme` | Library (full size): final decision on Glass Shelves | Waiting on Krish (Phase 2). |
| #4 | `P2` | `theme` | Album and playlist pages: review round with Krish | Waiting on Krish's review (Phase 2). |
| #49 | `P2` | `theme`, `mini` | Visual check: verify About/Credits dialogs, tooltips, library expand animation, and Tess Mini | Open testing (Phase 2). |
| #50 | `P2` | `installer`, `patcher` | Compatibility testing: test on Intel Macs, macOS 12–14, `~/Applications`, and fresh setups | Open testing (Phase 2). |
| #128 | `P2` | `mini`, `installer` | Record only the Spotify window for a support visit | Done. `mini/TessRecord.swift` ships as the signed `record` part to `runtime/bin/tess-record`; `tess_record` takes a silent ≤10s clip of the Spotify window only, under its own separate consent. Branch `feat/support-window-rec`, awaiting PR. |
| #108 | `P2` | `installer`, `patcher` | A background theme update logged "checked Spotify swap failed" (macOS App Management denied the helper's `ditto`) | Fixed: the swap runs inside `tess-patcher swap-apps`, which opens Spotify's folder while it validates it and does every step relative to that descriptor, so a path replaced mid-copy — or a real folder moved into `Resources` during the plist read — stops the swap instead of redirecting it; Go and sandbox tests cover a blocked write, a failure partway through, a kill mid-swap, `Resources` swapped for a symlink during the copy, and `Resources`/`Contents` swapped for another real folder during the check. PR #110 pending review. |
| #47 | `P2` | `theme` | Liquid Glass: Apple-level polish | Open (Phase 3). |
| #46 | `P2` | `theme` | Library: smoother, more creative animation when expanding from sidebar to full screen | Open (Phase 3). |
| #48 | `P2` | `theme` | Icons: carry Tess's icon set to the rest of Spotify | Open (Phase 3). |
| #64 | `P2` | `theme` | Customization & design: settings for look, motion, Dial, and Library preferences | Waiting on Krish (Phase 3). |
| #3 | `P2` | `theme` | Lyrics when Spotify has none, and fixing them | Open (Phase 4). |
| #5 | `P2` | `theme` | Artist video when no top song has a Canvas | Open (Phase 4). |
| #6 | `P2` | `installer` | Keep downloads off the Mac when the external drive is unplugged | Open (Phase 4). |
| #8 | `P2` | `companion` | Phone companion (PWA in `companion/`) | Waiting on Krish (Phase 5). |
| #2 | `P3` | `theme` | Word-by-word lyric highlight | Paused / deferred by Krish (Phase 4). |
| #70 | `P2` | `docs`, `release-ci`, `installer` | Support bot: a Hermes bot people message, that sends what broke to the inbox for Krish to file | Built in `support/` (D-76, D-77). Waiting on Krish to merge, deploy the Worker and create the bot. |
| #34 | `P3` | `installer`, `patcher`, `theme` | Windows version | Paused by Krish (Phase 5). |
| #1 | `P2` | `theme` | Tess Music v1 | Umbrella `spec`. |

Closed on 13 Nov: #13 (Dial picking), #29 (DJ button), #30 (top bar), #31 (vinyl arm), #32 (no lyrics), #33 (Settings
and account menu), #35 (performance hill climb), #36 (a user's blanked Spotify + safe swap), #37 (doctor, reports,
rescue), #38 (Home bar), #39 (progress line), #40 (queue cut-off), #41 (Back to now), #42 (design skills pass),
#43 (dev channel), #44 (repo setup), #52 (MIT licence). Before that: #10–#26.

## Design asks still open

- **Library (full size):** Glass Shelves built; Krish to give the final decision.
- **Sidebar → full library transition:** a morph exists; a more creative transition was asked for.
- **Liquid Glass:** in place (lens, rim colour split, specular edge, adaptive tint); Krish wants Apple-level polish.
  Keep it cheap (see DESIGN.md → Performance).
- **Icons:** Tess's own set covers the bar, player, Settings and the account menu; the rest of Spotify's icons are
  untouched.
- **Not yet checked on screen:** About/Credits dialogs, tooltips, the library expand/collapse morph, Tess Mini
  controls by hand.

## Testing gaps

- Only tested on Apple silicon with macOS 26–27 and Spotify 1.3.9. Still to test: an Intel Mac, older macOS
  (12–14), Spotify in `~/Applications`, a Mac that never had Spicetify.
- A Spotify copied from a DMG by hand fails Gatekeeper once patched; the installer should detect it and say to
  reinstall with Spotify's own installer.
- The patcher is pinned to Spicetify 2.46.4. When a Spotify update breaks it, rebase `patcher/` on the newer Spicetify
  and ship a new patcher (Macs re-apply by themselves when it arrives).

## Deferred by Krish

Listening stats page (Spotify's endpoints refuse; needs another source) · shareable lyric cards · Apple-style album
pages · word-by-word lyrics (#2) · Spicetify Marketplace listing.

## Ideas parked

- Dial: store source/kind in its history for sharper time-of-day habits; `SOURCE_SHARE` (25%) tunes how many Daily
  Mixes appear (`docs/algorithms.md`).
- Perf: per-frame cost is dominated by compositing ~140 layers on a Retina window; fewer layers would make the
  full-screen player's continuous motion cheaper too.
