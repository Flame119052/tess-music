# DESIGN.md — how Tess looks, moves and performs

The brief: **the real Spotify app, with Apple Music's premium feel, and Tess's own idea where Spotify's screen is plain.**
Quiet, dark, lit by the music and precise; when unsure, remove.
The artwork is the colour; the interface stays out of its way. When a rule below conflicts with Krish's explicit direction, his
direction wins; when an outside guide (Impeccable, Emil Kowalski, Taste) conflicts with this brief, the brief wins.

## Principles

1. **The music is the hero.** Artwork, Canvas video and lyrics get the space; chrome recedes.
2. **One lit surface.** The library, the page and the side panel share one dark surface, lit softly by a cover. They
   are kept apart by space, never by boxes, outlines or a second background. Glass is only for what floats: the player
   bar, open menus, the search field and the floating queue. No metal, wood or other pretend materials.
3. **Familiar, then delightful.** Spotify's features stay where users expect them (Tess restyles, it doesn't hide):
   the DJ button, queue, devices, shuffle/repeat, Settings.
4. **Quiet at rest.** Nothing moves for ever (see Motion). Motion answers the user or marks a moment.
5. **Fast is a feature.** A design that makes clicks slow or the fan spin is a broken design.

## Tokens (`theme/Tess/src/core.css`)

| Token | Value | Use |
| --- | --- | --- |
| `--tess-font` | SF Pro stack (`-apple-system`) | everything |
| `--tess-text` | `#fff` | primary text |
| `--tess-dim` | white 74% | secondary text (meets 4.5:1 on Tess glass) |
| `--tess-faint` | white 38% | only for non-text marks (dividers, inactive dots); never body text |
| `--tess-accent` | the playing cover's own colour, lifted to read on dark; near white for a pale cover, white if it has none | progress and volume lines, what is playing, switched on or selected, lyric tint, focus |
| `--tess-glass-fill` | `rgba(30,30,32,.9)` | fill of what floats |
| `--tess-floor` | `#0f0f11` | the dark the light falls off into; where the page ends |
| `--tess-panel` | white 5.5% | a quiet group on the surface (settings, a floating panel) |
| `--tess-sheet` | `#202023` | menus and dialogs |
| `--tess-hairline` | white 8% | separators inside lists; never an outline round a panel |
| `--tess-pill` | white 12% | pill buttons and chips |
| `--tess-radius` | `20px` | cards and floating panels (covers 6 to 14 by size, pills full) |
| `--tess-spring` | `cubic-bezier(.2,.9,.25,1.04)` | position/size changes that should feel physical |
| `--tess-ease-out` | `cubic-bezier(.23,1,.32,1)` | anything that responds to the user |

Secondary text is never below white 60% on dark glass. Spacing follows the existing 4/8 rhythm: tight inside a group,
generous between groups, more space above a heading than below it.

## Colour

One palette per cover (`paletteOf` in `core.js`, worked out once per song), and **one hue in it**: the colour a person
would name the cover by. It is measured in OKLCH, so hue and strength are what the eye sees: a lavender cover gives
lavender, a dusty one stays dusty. Area, vividness and the ground at the edges count; skin, hair and wood give way to
any other colour. Everything else is that hue, darker or lighter; a second hue is never added (D-264). Only
the full-screen room shows more of the cover, and then where the picture has it.

The window takes its light from one cover: the page you are on (playlist, album, artist), otherwise the playing song;
the full-screen player's room is the song's cover. Browsing Home's Dial tints only the Dial's own patch, which fades
four seconds after the last turn, and only when its hue is close to the window's. With no song at all, the chosen Dial
cover lights the window. The Tess DJ card under the Dial is lit by its current cover only while a set runs. Spotify's own
tiles (Liked Songs, Daily Mix) light nothing. The light is painted once into a tiny picture and stretched, so only the
compositor moves it, and in the window it falls off into `--tess-floor`.

**The full-screen room is the cover itself** (D-265), seen close up (its middle three fifths) and out of
focus, so each colour stands where it stands in the picture. Then it is lit like a stage: a light behind the artwork, which goes along when the artwork moves
to the middle, a dim one toward the words, and shadow in the corners. It is worked out once per song on a 48x27 canvas
while nothing else goes on, never with a CSS blur, and stands still; a new song crossfades. Blurs turn muddy, so skin and
hair on a cover of another colour take that colour on, greys give only their light, shades near the cover's colour are
drawn together, and strength lost by blending is partly given back.

In the window the light is held to the lightest value at which white at 60% still reads at 4.5:1; the room may be
lighter, held to white at 74%, its quietest words. Waiting lyrics are white with a third of the accent, at least 3:1. A
dark cover gives a darker room than a bright one. Dark yellow leans to amber (kept at its hue it looks olive), dark
violet leans away from blue. A cover without colour gives graphite and a white accent; one with only a trace gives a
hint; no colour is invented. Glass, menus and panels stay neutral and let the light
through. Spotify's green is gone.

**A still cover is shown as the original picture** (the owner's word): no gloss, tint, gradient, filter or recolouring
over it; rounded corners and a shadow outside it are fine. Colours in a playlist's run and labels on records are taken
from the cover, not covers. An artist's photo may melt into the page at its foot. Record colours are calm: one colour a day,
taken from that day's most played cover and darkened like dyed vinyl.

## Sizes and spacing (points, at every window size)

- Controls are 32 high (icon buttons 32×32 with 16–18 glyphs); tabs, chips and Show are 28 with 13px
  text; the bar is 64 with a 72 cover standing out of it, its buttons 34 and 4 apart, Play 46 on the bar's centre; a page's
  play button is 40. The top search field and Home are 44 (a 22 house, 15px text): they are what the
  top of the window is for, and at 32 they read as an afterthought. The full-screen player's transport is larger too,
  because it is the stage: play 68, previous and next 56, shuffle and repeat 36. No other heights.
  A panel header's close button is 28, like the tabs in its row.
- 8 inside a group, 16 or more between groups, measured between button edges.
- One content margin per column: 16 in the side panels, 24 on the page (16 when narrow). Icons align by their glyph.
- Headings are in normal letters. Capitals only for a badge of one or two words. A heading over one or two rows is
  louder than what it names: join it with its neighbour.
- The page fades out behind and below the bar; its last row scrolls clear of the bar.
- `tools/size-check.mjs` measures all of this; `tools/test-page.mjs` runs it on a copy of Spotify's frame.

## Surfaces and components

- **Pop-ups**: menus, dialogs, pickers, pop-overs, tooltips and small messages are one glass (`core.css` → pop-ups),
  lit from the top by the playing cover: menus 14px corners, dialogs 22px, rows 8px, search fields pills, messages pills.
  Nothing inside paints a box, band or footer of its own.
- **Bar** (`#tess-bar`): the cover is the left end of a floating glass bar, and the progress line begins at it; then title and artist, transport, lyrics, queue,
  devices, volume. Progress runs along the top edge in the accent colour; drag it anywhere. Sound quality is in the
  full-screen player and More, not here.
- **Full-screen player** (`#tess-np`): three looks: Artwork, Video (Canvas), Vinyl (with a tonearm that reaches the
  centre exactly at the song's end). Modes: lyrics (time-synced, "Back to now" after scrolling), queue (cover flow),
  none. No lyrics → the visual takes the stage, a small note sits in the corner. It sleeps (out of rendering) when
  closed.
- **Library**: your week as one line (a small record and your hours), one search field with the filter in it, then your
  music. Pointing at the record names a day; a click opens it. A record looks out of its sleeve only while it plays or
  under the pointer. Opened wide, the record is large with the most played beside it, then finished weeks and shelves. Under the record, what
  Spotify itself remembers (top artists and songs, recent plays), always said to be Spotify's and never given minutes;
  beside the narrow library's list only the artists show.
- **Playlist**: cover, title and actions, then its run: every song in order as one still strip, as wide as it is long,
  in its cover's colour, standing as tall as its artist is frequent in this playlist. Drag through it and let go to
  play. Under it, one line for what you point at and the few artists it leans on. Nothing moves under the pointer. A
  disc slides out of the cover only on an album page.
- **Mixed playlist**: the run becomes one wave, each song in its cover's colour and as long as it lasts. The height is
  Spotify's own loudness data; without it a plain even band, never an invented wave. A join opens Spotify's editor.
- **Panels**: the right panel (side cover, live lyrics, queue) sits on the same surface. Its actions are quiet grey.
- **Top strip** on pages: appears together with the page's name once the page title scrolls under it. It is the only
  thing pinned: a song list's column names scroll away with the header.
- **Artist**: the photo fills the header and melts into the page; the name stands on its foot, where it is darkened
  enough to read on any picture. Photo / Video sits small at the top right.
- **Search**: a Browse tile keeps Spotify's colour, calmed, with its cover upright and melting into it from the right.
- **Colour of controls**: no Spotify green. What is on, selected or playing takes the playing cover's colour (chips,
  tabs, look switch, the Dial's Play, with black in them), white with nothing playing.
- **Home**: greeting, the **Dial** (12 covers orbiting a lying record; click the front one to open it, double click to
  play), Spotify's shortcuts, On this day as small tiles, then all of Spotify's rows. The greeting and
  the filters scroll away together: pills floating over covers only get in the way. Rows take three shapes in turn, never two alike
  together: tall cards standing on their cover's own colour (`--card-color`, which Spotify already works out), a
  three-line list, and plain covers. "Hide" shows beside "Show all" only when the row is pointed at.
- **Tess DJ** (`#tess-dj`, under the Dial): one card with a sleeve, its record and the set's next sleeves behind;
  "Playing now", why the song was picked, what is next; Start/Stop and Next. At rest the record is tucked in and
  nothing moves. Starting a set slides the record out and dissolves one sleeve into the next; stopping reverses it. The
  record turns twice per song, never longer.
- **Settings** (`settings.js`): one place for Spotify's settings and Tess's. A few plain groups on the left (above the
  page when it is narrow), one shown at a time; Tess's rows sit in the group they belong to, never in one of their own.
  A row is a name, one short line and **one** control at the end: a switch, a menu or a neutral pill. No row of buttons.
  Spotify's own controls are restyled where they stand, never moved, copied or rebuilt. A section Tess does not know
  shows under "Other". Spotify's search field finds both kinds of row.
- **Switches**: 40 × 24, grey when off; on, the track is the accent and the knob is near black, because the accent can
  be white.
- **Account menu**: glass card with you on top, grouped items with icons.
- **Labels**: no eyebrow/kicker label above a heading. State or reason goes in the line under the title
  ("Playing now · Song · Artist").
- **Icons**: Tess's own set (24-unit grid, 1.75 stroke, round caps, filled transport glyphs); an icon always matches
  its label (Pause shows two bars).

## Motion

- Animate `transform` and `opacity`. Never `transition: all`; list properties.
- Durations: press 100–160 ms; small popovers 125–200 ms; menus 150–250 ms; the player opening 450–600 ms.
- Easing: `--tess-ease-out` for anything responding to you; `--tess-spring` for physical movement; `linear` only for
  constant motion. Never `ease-in` for UI.
- Every pressable Tess control: `:active { transform: scale(.96) }`.
- Never animate from `scale(0)`; start around `.5` with opacity 0.
- **Nothing moves for ever.** On a Retina window any endless motion redraws the whole window every frame (measured:
  about a third of a CPU core). So: records spin for 12 s after a song starts or play is pressed and on hover (the
  library's record, which is drawn afresh for every frame, for 3 s on a new song), then rest, and stop when out of view; the bar subtitle scrolls once per song and on hover; the progress line moves a
  pixel at a time. The window's light drifts for 20 s after a new song or a press of play, then holds. The full-screen
  player is the one place continuous motion is allowed (it's what you're watching): each lyric word fills as it is sung.
  Its room stands still.
- **Physical things have weight.** The record takes 0.9 s to reach speed and 1.1 s to run down; the light on it stays
  put and only rocks with the record; dust turns with it; a jump along the song spins it there. A dragged line follows
  the pointer with no easing, gives a little past its ends and springs into place when let go; the needle drops with a
  small bounce. All of it is transforms on things already drawn, and nothing runs when still or hidden.
- One entrance per page, not the same entrance on every section.
- `prefers-reduced-motion` turns motion off (global rule at the end of `core.css`).

## The welcome (side A and side B)

One record, on screen throughout, becomes each thing it teaches. The words stand at the lower left and never move; the
stage runs off the right edge. Each screen asks for one thing to do with the hand, and answers it with a new headline
and a white Continue; Continue also works without doing it. Nothing plays. On real controls (side B), light one, dim the
rest, and let through only the presses the step names.

The room is `#090808`, words and controls are white, and there is no accent, tint or gradient behind anything. Colour is
only ever a cover, or a cover's own pixels: the record's lit grooves, the bars of a playlist. Never average a cover into
a colour for this screen (thin colour over black turns yellow olive), and check it with a dark, a pale, a warm and a
black-and-white cover. The update card (`#tess-update`) is the same record, small, and follows the same rules. See `src/tour.js`.

## Performance rules (each one measured on this app)

- **Never match part of a class name and then go deeper** (`[class*="x"] *`, `[class*="x"] div`). One such rule makes every
  class change anywhere restyle everything inside that element: 170 ms against 0.6 ms on a page of 6,000 elements. The
  build refuses it. `node tools/class-cost.mjs` measures it on a running Spotify.
- No broad `:has()`. A rule like `div:has(> img)` is checked against every div on every change; with an attribute test
  inside (`[style*=…]`) any inline style change anywhere re-checks up to `<body>`. Mark the element in `markLayout`
  (`core.js`) with a `data-tess-*` attribute and target that.
- No `var()` inside animated keyframes and no per-frame changes to a CSS variable on a parent (every child restyles).
  Write `transform` on the element itself.
- `will-change` only on an element that is animating, never on many. Spotify's own buttons and cards get
  `will-change: auto` from Tess.
- Hidden things cost nothing: closed views leave rendering (`display: none` after their exit animation), videos play
  only while visible, work pauses while the window is hidden.
- Don't run timers faster than the thing changes (the progress line updates when it would move a pixel). Prefer one
  shared timer and draw-triggered placement (`onDraw`) to many intervals.
- Measure first, change after, and never while Spotify is still building a page: a measurement between two changes makes
  the browser lay the whole page out again. Anything that only matters on hover waits for a quiet moment.
- Spotify's DOM is not Tess's: never move Spotify's elements (React owns them); add classes/attributes or order them
  with CSS. Classes Tess adds to Spotify's elements can be wiped when Spotify re-renders; prefer `data-tess-*`
  attributes or structural CSS.
- Budget (window visible, playing, at rest on Home): CPU within ~5 points of Spotify alone; clicks to paint under
  ~100 ms; no long task over 100 ms in normal use. Measure with the tools in `AGENTS.md`.

## Craft floor (from Impeccable, adapted)

- Contrast: text 4.5:1 (large 3:1).
- Browser surfaces are themed: text selection, caret, focus ring, tabular numerals for times.
- States: hover, pressed, focus, disabled, loading, empty, error, for every Tess control and view.
- Copy in the product's own voice: controls say what they do; errors say what happened and what to do.

## Sources

Extracted on 13 Nov 2026 (read, not installed) from [emilkowalski/skill](https://github.com/emilkowalski/skill),
[pbakaus/impeccable](https://github.com/pbakaus/impeccable) and [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill);
measurements from issue #35.
