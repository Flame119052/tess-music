# Every Spotify screen, and what Tess does with it

The goal, in Krish's words: every screen gets its own Tess rework. Open anything in Spotify and it is a Tess screen, not
Spotify's screen in Tess's colours.

How the list was made: read from the interface files of Spotify 1.3.12 for Linux (103 address patterns and 412 test
ids). Krish's Mac runs 1.3.14, and Spotify turns some screens on per account or country, so a few may never appear on
his Mac and a few may be missing here. Nothing from Spotify's files is copied into this repo.

**Today** means:

- **Own**: Tess has rules or code written for this screen.
- **General**: only the shared colours, bar and sidebar reach it. Nobody has checked the screen itself.
- **Proof** is a separate matter. Only Home, playlist, album, artist, settings and search exist on the stand-in page
  (`tools/page/spotify.js`), so every other row is unproven until it gets a stand-in page and a picture from the real app.

## The eight page families

Designing 103 screens one by one would give 103 slightly different apps. Every screen belongs to one family, and a
family is designed once, then checked on each of its members.

| Family | What it is | Shape |
| --- | --- | --- |
| **A. Collection** | A list of songs or episodes with a cover | One composition: cover, full title, facts and actions; then the list with a quiet header |
| **B. Mix studio** | Making or tuning a mix | The songs as one continuous set, joins between songs visible and easy to change |
| **C. Person or place** | Artist, profile, venue, label | A wide picture that belongs to the subject, then shelves |
| **D. Shelves** | Rows of covers | Same cover size, gap and title size as Home |
| **E. Grid** | "See all" and tile pages | Even columns, two-line titles, no jump while loading |
| **F. Plain list** | Rows without a hero | One title, then rows with the same height as the queue |
| **G. Reading and forms** | Settings, account, long text | One narrow column, grouped rows |
| **H. Pop-ups and small states** | Dialogs, menus, panels, empty, loading, offline, errors | One glass surface, one main button, words that say what to do next |

## 1. Collections (family A)

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| My playlist | `/playlist/:id` | Own | Title, artwork, facts and the "Who's in it" story as one composition (#179, #4) |
| Someone else's playlist | `/playlist/:id` | Own | The same, with its owner and Save in place of editing |
| Shared playlist | `/playlist/:id` | General | The same, with the people in it and who added each song |
| New or empty playlist | `/playlist/:id` | Own | Looks finished: name it, add songs, first suggestions (#185, #186) |
| Made for you: daily mix, daylist, Discover Weekly, Release Radar, On Repeat, Repeat Rewind | `/playlist/:id` by format | General | The same page led by what makes it yours, and when it changes next |
| Artist mix, "This is", editorial, chart, yearly Wrapped lists | `/playlist/:id` by format | General | The same page; charts also show movement up and down |
| Blend | `/playlist/:id`, `/blend/*` | General | Two people's covers meeting; shared songs marked |
| Prompted playlist | `/playlist/:id`, `/create-prompted-playlist` | General | The prompt is shown as the story of the page |
| Liked Songs | `/collection/tracks` | General | A collection page with its own cover, not a default heart square |
| Liked songs by one artist | `/list/liked-songs-artist/:id` | General | As Liked Songs, with the artist |
| Local files | `/collection/local-files` | General | As Liked Songs; missing covers look deliberate |
| Your episodes | `/collection/episodes`, `/collection/your-episodes` | General | Collection with episode rows and time left |
| Album, single, EP | `/album/:id` | Own | Reworked with the new collection composition |
| Album before release | `/prerelease/:albumId` | General | Album page with the date and Save first |
| Song | `/track/:id` | General | Collection with one song: cover, credits, lyrics, then more like it |
| More like this song, playlists with it | `/track/:id/*` | General | Family E |
| Episode | `/episode/:id`, `/episode/:id/more-like-this` | General | Cover, progress, then readable notes |
| Podcast | `/show/:id`, `/show/:id/more-like-this` | General | Collection with episode rows |
| Podcast chapter | podcast chapter page | General | As episode |

## 2. Making and mixing (family B)

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| Mix on a playlist: speed, key and joins between songs | inside `/playlist/:id` | General | The mix studio: joins sit between the rows, tempo and key are quiet columns |
| One join, close up | `/transition/:id/:revision?` | General | Two waveforms meeting, one play button to hear the join |
| New mixed playlist | `/create-mixed-playlist` | General | Same studio, starting empty |
| New prompted playlist | `/create-prompted-playlist` | General | One field, then the songs arriving |
| New playlist | `/new/playlist` | General | Goes straight to the empty playlist |
| Radio, station | `/radio`, `/station` | General | Collection page |
| Blend invitation and taste match | `/blend/invitation`, `/blend/taste-match` | General | One moment, one button |
| Tess DJ | Tess's own | Own | Shares the queue's look |

## 3. People and places (family C)

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| Artist | `/artist/:id` | Own | Reworked in the new look, including every shelf below the top |
| Discography | `/artist/:id/discography`, `/:albumType` | Own | Reworked in the new look |
| Related, appears on, discovered on, featuring, playlists, bibliography | `/artist/:id/*` | General | Family E |
| About, concerts, videos | `/artist/:id/about`, `/concerts`, `/artist-videos` | General | Family C, readable text |
| Author | `/author/:id` | General | As artist |
| My profile, someone's profile | `/user/:name` | General | As artist, with a round picture |
| Followers, following, top artists, top songs, recent artists, playlists, saved releases, folder | `/user/:name/*` | General | Family E or F |
| Label | `/label/:id`, its artists and albums | General | Family C top, family E below |
| Concerts near me | `/concerts`, `/collection/concerts` | General | List by date, place first |
| Concert, venue, concert campaign | `/concert/:id`, `/venue/:id`, `/concert-campaign/:id` | General | Family C with the date and one ticket button |

## 4. Finding music (families D and E)

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| Home and its filters | `/home` | Own | Reworked in the new look |
| Search start (Browse all) | `/search` | General | Colour tiles stay, but in step with Tess's spacing and corners; tiles without a picture must not look broken |
| Search results | `/search/:query` | General | Top result as a small hero, songs beside it, shelves below |
| Results of one kind | `/search/:query/:category` | General | Family E, or F for songs |
| Recent searches | `/recent-searches` | General | Family F |
| Genre, section, view | `/genre/:id`, `/section/:id`, `/view/:id` | General | Family D or E; genre colour stays in the top only |
| Charts, discover, featured, genres, new releases, podcasts | `/browse/*` | General | Family D |
| Playlists of one format | `/playlist-format/:title/:category` | General | Family E |
| Podcast charts | `/podcastcharts/*` | General | Family F with movement |
| Popular in a country, popular everywhere | `/popular-in/:country`, `/popular-all` | General | Family D |
| New Music Friday, The Drop, upcoming releases | their own addresses | General | Family D |
| Cultural moment | `/cultural-moment/hub/:id` | General | Family C top, family D below |
| Content feed, watch feed | `/content-feed`, watch feed | General | One item at a time, Tess's bar stays usable |
| Taste profile, stage page | their own pages | General | Family G and C |

## 5. Playing now

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| Full-screen player | Tess's own | Own | The 3D record work (#289) |
| Lyrics | `/lyrics` | Own (Tess's player) | Spotify's own page must match when reached directly |
| Queue, recently played | `/queue`, `/history`, recents | Own in the panel, General as a page | Family F, same rows as the panel |
| Now Playing panel | right side | Own | Reworked, with credits, tour dates, merch and video cards |
| Mini player window | pop-out | General | Tess Mini replaces it on a Mac |
| Video full screen | video takeover | General | Black, Tess's controls, nothing over the picture |
| Jam | `/jam/*`, `/socialsession/:id` | General | People first, then the shared queue |

## 6. Settings and account (family G)

| Screen | Address | Today | What it should become |
| --- | --- | --- | --- |
| Settings | `/preferences`, `/settings` | Own | One place for Spotify's settings and Tess's: six groups, one at a time, one search (#413) |
| Premium, lossless, downloads | `/premium`, `/lossless-onboarding`, `/music-downloads` | General | Readable and unbroken; Spotify's offer stays as Spotify wrote it |
| Web pages shown inside Spotify | webview, Wrapped clips | General | Left alone inside; the edges and bar are Tess's |

## 7. Pop-ups, panels and small states (family H)

All of these now share **pop-up glass** (dark glass lit from the top by the playing cover). **Glass** means the stand-in
page proves the rules; none has been seen in the real Spotify on a Mac yet. core.js (`markPops`) finds each box by role
and structure, so a new Spotify dialog or menu gets the look without being named.

| Screen | Today | What it should become |
|---|---|---|
| Right-click and "..." menus, submenus, sort and view dropdowns, account menu | Glass | One glass, rounded rows |
| Add to playlist | Glass | No header band or grey footer, pill search, ticked circle in the cover's colour |
| Edit playlist details, who can edit, share, language, save a sound preset, delete and other confirms, song credits, Jam | Glass | One dialog design, one main button, Escape always closes (Spotify's) |
| Pop-overs and nudges | Glass | As menus |
| Tooltips and hover cards (collapsed sidebar rows, library tiles, cards, buttons, cut-off names) | Glass | One box, the whole name, no fade. Text given only as a `title` shows as the Mac's own tooltip, which cannot be styled |
| Small messages ("Added to…") | Glass | One glass pill; where it sits is still Spotify's |
| Tess's own right-click menu, the bar's More menu, search box, What's New card | Glass | The same material |
| Scrollbars inside all of these | Own | Thin pill that shows while you scroll (unchanged) |
| Quick search (Spotify's own) | Glass | Same field as the top bar |
| Device picker | General where Spotify opens it as a side panel; Glass if it opens as a pop-over | Panel with the current device first |
| Listening stats, sound capsule | General | Must agree with Tess's own listening pictures |
| Spotify's What's new, friends' activity | General | Panel with queue-like rows |
| Comments, leaderboard, social prompts | General | Panel; never covers the player |
| Loading | General | The page's own shape, still, no flash of a different layout |
| Offline | General | Says what still plays |
| Page failed, page not found | General | One line, Try again, Home |
| Nothing here yet (empty playlist, no results, no library) | Partly own | One line and one useful action |

## Where that leaves us

Krish turned down the current colours and player bar on 27 Dec 2026, so "Own" does not mean finished: those screens
are reworked too, once he approves the new look.

Five Spotify pages have a design made for them: Home, playlist, album, artist and settings. The sidebar, the bar, the
menus, the queue panel and the full-screen player are Tess's own. The rest is **General** and has never been looked at
screen by screen.

## Order of work

0. **The new look itself**: colour, type, material and the player bar, approved by Krish from pictures.
1. **Collections and the mix studio** (families A and B): most used, and the ones Krish asked for by name.
2. **Dialogs and small states** (H): they appear on top of every page.
3. **Search, shelves and grids** (D, E).
4. **Lists, people and places** (F, C).
5. **Settings-like pages** (G) and rare screens.

## When a row may be called done

1. The stand-in page has that screen, built from Spotify's real test ids and structure with invented names and covers.
2. `tools/test-page.mjs` opens it with normal, long, empty and failed content, at 800, 1100 and 1440 points wide:
   nothing cut off, nothing overlapping, no sideways scroll, every button reachable by keyboard.
3. A person has looked at the picture.
4. It has been seen once in the real Spotify on a Mac. Until then the row says "not yet seen on a Mac".
