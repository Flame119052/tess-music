# Startup and live updates

Measured 27 December 2026 on Linux with Chrome 159 and a stand-in Spotify page. Compare `next/all`
at `26241e2` and `next/speed` at `dae9e17` using the same scripts, one browser at a time. Both timed runs
used the same two CPU cores without a quota. The full page suite ran separately under a quota.
No Spotify account, real music history or production keys were used.

## Method

The loader verifies a cache at revision 5, a delayed signed update to revision 6
and the matching installed stylesheet. The fixture asks for the Spotify bar and Home after 120 ms.
The first Tess paint is Chrome's first Paint after the populated bar mounts with a stylesheet active.
It includes waiting for Spotify. The sampler counts Tess stacks up to bar insertion with its existing
2 ms tolerance. It joins samples less than 2.5 ms apart, even across a yield. A sampled burst can
therefore include multiple tasks. Main-thread totals combine the renderer's RunTask intervals, clipped
to the measurement window. They include Spotify, test instrumentation, rendering and time waiting
inside a task. Phase timings overlap. A Paint event is a proxy for display latency.

Use the same harness on both builds. Keep browser runs sequential and use an exclusive test runner for
timings. The following commands show what the runner executes.

```sh
node tools/build.mjs
node tools/test-startup.mjs --trace --runs=3 --json
IDLE_RUNS=3 node tools/test-activity.mjs
node tools/test-activity.mjs --soak
ONLY='1000 playlists: one change' TIMINGS=1 node tools/test-page.mjs
```

## Cached launch

Three runs per branch and speed. Each cell gives the median and worst in milliseconds unless marked.

| Phase | Before | After | Before at 4× | After at 4× |
|---|---:|---:|---:|---:|
| Read the cached text | 0.5 / 0.6 | 0.4 / 0.5 | 2.3 / 3.2 | 1.6 / 2.3 |
| Parse cached JSON | 4.1 / 8.6 | 2.5 / 3.1 | 17.1 / 22.3 | 10.6 / 12.6 |
| Encoding through verified marker, elapsed | 15.5 / 15.5 | 14.7 / 15.9 | 60 / 63.2 | 55.2 / 67.1 |
| Initial loader evaluation | 36.9 / 38.2 | 6.7 / 8.2 | 126.1 / 130.7 | 29.7 / 39.6 |
| Background theme parse and compile | 36.4 / 37.4 | 41.6 / 49.2 | 36.7 / 37.9 | 31.1 / 34.8 |
| Main thread parse | 4.9 / 5.9 | 5.1 / 5.2 | 17.4 / 21.7 | 19.2 / 21.6 |
| Main thread compile including parse | 19.4 / 20.8 | 21 / 23.2 | 68 / 77.9 | 65.6 / 71.2 |
| Theme evaluation | 7.9 / 10.1 | 11.2 / 14.2 | 101.9 / 113.1 | 105.3 / 107 |
| Stylesheet parsing | 3.4 / 3.6 | 6.8 / 8.4 | 15.3 / 19.2 | 13.5 / 14.4 |
| Style before paint | 27.2 / 28.4 | 28.6 / 37.4 | 97.1 / 121.1 | 95.6 / 113.4 |
| Layout before paint | 23.8 / 38.8 | 24.1 / 34.8 | 114.9 / 145.1 | 127.7 / 139.8 |
| Sampled Tess work through bar mount | 56.4 / 57.2 | 59.1 / 72.4 | 201.8 / 221.4 | 204 / 237.7 |
| Longest sampled Tess burst | 26.5 / 32.8 | 31.7 / 32.9 | 55.6 / 76.8 | 72.6 / 75.4 |
| Gap between the two bars mounting | 15.1 / 22.7 | 16 / 18.8 | 225.8 / 265.4 | 259.9 / 347 |
| Loader to first Tess paint | 201.9 / 217.6 | 203.2 / 206.1 | 646.9 / 736.8 | 669.5 / 773.2 |
| Renderer busy in the first 3 s from loader start | 918 / 961.3 | 968.2 / 970.6 | 2696.4 / 2711.4 | 2813.9 / 2820.3 |
| Renderer busy in the 3 s from first paint | 776.8 / 835.4 | 800.3 / 832.6 | 2281.2 / 2326.9 | 2349.5 / 2422.1 |
| Script in the 3 s from first paint | 269.7 / 272.5 | 245.6 / 255.3 | 850.8 / 896.1 | 814 / 872.5 |
| Style in the 3 s from first paint | 133 / 156.1 | 155 / 164.2 | 363 / 384.7 | 392.1 / 414.9 |
| Layout in the 3 s from first paint | 30.4 / 42.1 | 37.9 / 38.2 | 86.7 / 92.3 | 73.8 / 77.4 |
| Paint in the 3 s from first paint | 26.9 / 29.7 | 32.4 / 36.2 | 93.2 / 94 | 87.9 / 91.9 |
| Long tasks starting over 1 s after mount, count | 0 / 0 | 0 / 0 | 3 / 5 | 1 / 5 |

Breaking up the original block brought the first loader turn below 10 ms. The largest normal-speed
burst still contained 25.6 ms preparing and inserting the verified files, 3.6 ms in the digest path
and 2.4 ms in the signature path. A separate burst spent 22.1 ms finding the side artist line, where
reading computed styles can trigger layout. The worst burst is 22.9 ms above budget and the worst
sampled pre-paint total is 62.4 ms above budget. The browser still has to verify both files, compile
the single signed script and insert the bar. No end-to-end startup improvement is established.

An earlier three-run comparison on the same cores, before the Home listener cleanup, gave 57.6 / 65.2
versus 46 / 53.4 ms of sampled blocking work and 30.6 / 31.8 versus 26.4 / 31 ms for the longest burst.
The final run reversed that median improvement. Both comparisons had zero stock or blank frames at
normal speed. At 4× the final comparison showed up to one stock frame before and two after. Every
run kept the Dial's selection and nodes on refresh and staged revision 6.

The separate 200-iteration Node benchmark measured 95th percentiles of 4.37 and 4.12 ms for the two
signatures. The full check took 7.92 and 6.66 ms respectively, over the 5 ms budget on both builds.
The native check alone takes much of a 10 ms budget here, though its asynchronous elapsed time
cannot be added to the sampled main-thread total.

| Built file | Before, bytes | After, bytes |
|---|---:|---:|
| theme.js | 458,964 | 462,654 |
| user.css | 167,320 | 167,477 |

## Activity after startup

Three 3.4 s samples of renderer task time per state, in ms. Both builds had zero JavaScript frame
callbacks and zero paints while paused or hidden. The hidden test fires the visibility event with
`document.hidden` set, leaving Chrome awake to expose stray work. This measures the whole renderer,
including tracing overhead. It does not measure operating-system CPU or the GPU.

| State | Before, median / worst | After, median / worst |
|---|---:|---:|
| Visible, paused | 18.7 / 20.9 | 20.7 / 23.8 |
| Visible, playing | 86.4 / 107 | 117.1 / 118 |
| Hidden, playing | 20 / 91.4 | 23.4 / 143.3 |

One trace per branch for each interaction. Time to first subsequent page Paint can include other
visible changes and is especially approximate during compositor scrolling. The counts come from
actual player reads, Layout events and animation frame callbacks.

| Workload | Before | After |
|---|---:|---:|
| 5 play/pause clicks, worst to Paint | 30.3 ms | 39.9 ms |
| 10 song changes, player reads | 20 | 10 |
| 10 song changes, layouts | 82 | 32 |
| 10 song changes, worst to Paint | 34.7 ms | 67.8 ms |
| Navigate to Search, time to Paint | 46.5 ms | 70 ms |
| Type 11 letters, worst to Paint | 6.8 ms | 20.3 ms |
| 6 side panel changes, worst to Paint | 11.5 ms | 12.8 ms |
| 1,000 songs, 20 scrolls, total style work | 141.5 ms | 14.1 ms |
| 1,000 songs, longest task above 50 ms | 144 ms | None |
| 1,000 playlists, 20 scrolls, frame callbacks including driver | 39 | 19 |
| 1,000 playlists, worst to Paint | 83.3 ms | 74.4 ms |

The count reductions survived the slower interaction timings. No claim of faster visible idle or
uniformly sub-50 ms response is warranted. Song updates still forced ten layouts in lyric positioning
and one in the side artist line. The player team should measure those reads against the live
lyrics view. The library still needs a real scroll trace with artwork. Three theme reloads retained
17 Spotify listeners throughout and 207 DOM listeners after each reload on both branches.

## Memory and listeners

One browser per branch, run sequentially. Warm up one cycle, then change page and song once per second
for 120 seconds. Cycle through Search, playlist, artist and Home. Clear the mock activity logs and collect
garbage before each sample on Home. These are individual samples, not process memory.

| Page changes | JS heap before / after, KiB | Nodes before / after | DOM listeners before / after |
|---:|---:|---:|---:|
| 0 | 1,749 / 1,692 | 1,478 / 1,410 | 206 / 205 |
| 24 | 2,096 / 2,055 | 1,885 / 1,409 | 212 / 205 |
| 48 | 2,186 / 2,148 | 2,293 / 1,404 | 218 / 205 |
| 72 | 2,226 / 2,210 | 2,701 / 1,409 | 224 / 205 |
| 96 | 2,267 / 2,227 | 3,104 / 1,409 | 230 / 205 |
| 120 | 2,310 / 2,257 | 3,517 / 1,409 | 236 / 205 |

Each return to Home added one listener to a persistent scroller. The old cleanup lived until theme
unload, keeping the previous Home row alive. Releasing it on page changes stopped both counts growing.
Spotify listeners held at 17 in every sample. The heap still grew by 565 KiB on the draft, with 47 KiB
in the last 48 changes. A longer run would distinguish warm-up from a continuing leak.

## Library budget

With the original test and its 10 ms limit, three alternating runs on each branch passed once on
`next/all` and zero times on `next/speed`. Each attempted operation updated in one frame. The test stops
at the first overrun. Baseline failed on a rename (11.7 ms) and an add (14.9 ms). The draft failed on
pin (14.3 ms), delete (10.9 ms) and rename (10.2 ms). This shows that the baseline can miss the budget,
but does not rule out a draft regression. The sidebar team should isolate the cost of updating the list,
including the membership scan, rendering and cover resolution inside `applyLibraryUpdate`.

## What changed

- Escape non-ASCII text in the generated bundle so V8 can store the JSON as a one-byte string.
  This costs a few KB on disk. Keep source lines, named functions and the single signed file pair.
  Listening, the 3D record and Dial picking expose synchronous APIs on first use.
- Prepare the detached bar as soon as the player is available. Bind its controls before mounting,
  replay early requests for the player, Mini and More, and start the remaining panels after the frame.
- Yield between cache parsing, encoding, verification and insertion. Recheck the revision floor.
  The two files still need their own signatures and hashes and the release envelope still needs its
  signature. Reuse this launch's result only if the stored text and signed manifest still match.
  Defer background serialization to idle time, then yield before the single atomic storage write.
  A failed cache write still removes the old bundle and leaves the good copy available.
- Share reads across simultaneous player events and use observed sizes for progress and DJ alignment.
  Keep the original marquee animation and rewind it in place. Limit title changes on scroll to the header.
  On ordinary lists no river effect runs. Keep active animation and glass rendering intact.
- Existing CI commands run the cache check counts, truncated-cache repair, revision changes while
  yielding, early clicks, lazy APIs, one player read per change, listener counts across hot reload
  and one checked title per changed row. The original timing gates remain in place.

## Scope and alternatives

A dedicated verification worker added startup and message costs without eliminating the delayed
bar in a slowed browser. Directly invoking an identical installed baseline tied the result to the
installed version and increased sampled work. Neither approach ships. A separate critical payload
would need to keep a single verified fallback for older loaders and handle interactions before the
rest arrives. The current build keeps the signed pair intact. No minifier or dependency was added.

Real Spotify on macOS still needs a cold and warm launch recording, a check of the first frame and
bar position across panel widths, process CPU with Spotify visible and fully hidden, and sustained
memory measurements during real playback. The short page test cannot establish hour-long stability.
