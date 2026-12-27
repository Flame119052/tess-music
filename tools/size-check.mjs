// Measures every visible control against the size and spacing rules (#268). Used by tools/test-page.mjs on the
// stand-in page, and on a running Spotify: node tools/size-check.mjs <view> (home|playlist|artist|full), which only
// reads the page. Sizes are CSS points.

// What has to be there, per view. A name that matches nothing fails, so a check can never pass on an empty page.
const TOP = {
  back: '#global-nav-bar button[aria-label="Go back"]', forward: '#global-nav-bar button[aria-label="Go forward"]',
  home: '#global-nav-bar button[aria-label="Home"]', search: '#global-nav-bar form[role="search"]',
  news: '#global-nav-bar button[aria-label="What\'s New"]', friends: '#global-nav-bar button[aria-label*="ctivity"]',
  me: '#global-nav-bar [data-testid="user-widget-link"]',
  create: '~.Root__nav-bar button[aria-label="Create"]', expand: '~.Root__nav-bar button[aria-label="Expand Your Library"]',
  libSearch: '~#tess-timeline .tt-search', show: '~#tess-timeline .tt-filter',
  tabQueue: '^.Root__right-sidebar [data-encore-id="tabItem"]:nth-of-type(1)', tabRecent: '^.Root__right-sidebar [data-encore-id="tabItem"]:nth-of-type(2)',
  close: '^.Root__right-sidebar [data-testid="PanelHeader_CloseButton"] button',
  jamClose: '?#queue-panel button[aria-label="Close"]', jam: '?#queue-panel [data-encore-id="buttonPrimary"]',
};
const BAR = {
  shuffle: '#tess-bar .tb-shuffle', prev: '#tess-bar .tb-prev', play: '#tess-bar .tb-play', next: '#tess-bar .tb-next', repeat: '#tess-bar .tb-repeat',
  song: '#tess-bar .tb-now', art: '#tess-bar .tb-art', heart: '#tess-bar .tb-heart',
  lyrics: '?#tess-bar .tb-lyrics', queue: '?#tess-bar .tb-queue', devices: '?#tess-bar .tb-devices', mini: '?#tess-bar .tb-mini',
  vol: '?#tess-bar .tb-vol', more: '?#tess-bar .tb-more', quality: '?#tess-bar .tb-quality', bar: '#tess-bar',
};
const ROW = '#main-view [data-testid="action-bar-row"]';
const PAGE_PLAY = `${ROW} button:is([aria-label="Play"], [aria-label="Pause"], [aria-label^="Play "], [aria-label^="Pause "])`;
const VIEWS = {
  home: {
    need: { ...TOP, ...BAR, chip1: '#main-view :is([data-encore-id="chip"], [data-testid="chip"])', greet: '#tess-home-masthead .thm-title' },
    groups: [['back', 'forward'], ['home', 'search'], ['news', 'friends', 'me'], ['create', 'expand'], ['tabQueue', 'tabRecent'],
      ['shuffle', 'prev', 'play', 'next', 'repeat', 4], ['lyrics', 'queue', 'devices', 'mini', 'vol', 'more', 4]],
    margins: [['greet', 'left', 'page'], ['chip1', 'left', 'page']],
  },
  playlist: {
    need: { ...BAR, pagePlay: PAGE_PLAY, cover: '#main-view .main-entityHeader-imageContainer', card: '?#tess-dna', rowMore: `${ROW} button[aria-label^="More options"]` },
    groups: [['shuffle', 'prev', 'play', 'next', 'repeat', 4]],
    row: true,
    margins: [['cover', 'left', 'page'], ['pagePlay', 'left', 'page']],
  },
  artist: { need: { ...BAR, pagePlay: PAGE_PLAY, rowMore: `${ROW} button[aria-label^="More options"]` }, groups: [], row: true, margins: [] },
  full: {
    need: {
      close: '#tess-np .tn-close', cover: '#tess-np .tn-disc', title: '#tess-np .tn-text', progress: '#tess-np .tn-scrub',
      fShuffle: '#tess-np .tn-btns .tn-shuffle', fPrev: '#tess-np .tn-btns .tn-prev', fPlay: '#tess-np .tn-btns .tn-play', fNext: '#tess-np .tn-btns .tn-next', fRepeat: '#tess-np .tn-btns .tn-repeat',
      lyr: '#tess-np .tn-lyr', q: '#tess-np .tn-q', lyricsCol: '?#tess-np .tn-lyrics',
    },
    groups: [['lyr', 'q']], margins: [],
  },
};
// Controls are looked for in these places. Content (track rows, cards, covers, links, sliders, the Dial's records,
// which are #266's) is not a control and is left out.
const REGIONS = {
  home: '#global-nav-bar, .main-yourLibraryX-header, #tess-timeline .tt-bar, .Root__right-sidebar, #main-view :is([data-encore-id="chip"], [data-testid="chip"]), #tess-bar',
  playlist: '#main-view [data-testid="action-bar"], #tess-bar',
  artist: '#main-view [data-testid="action-bar"], #tess-bar, .tess-hero-switch',
  full: '#tess-np.open',
};

function measure(view, spec, region) {
  const shown = (e) => e && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 1;
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const named = {};
  // '?' may be absent; '~' only with the library open; '^' only with the side panel docked
  const rail = (document.querySelector('.Root__nav-bar')?.offsetWidth || 0) < 160;
  // a floating panel counts as away only while its sheet is closed
  const floats = document.documentElement.dataset.tessLayout === 'float' && document.documentElement.dataset.tessSheet !== 'open';
  for (const [name, raw] of Object.entries(spec.need)) {
    const e = [...document.querySelectorAll(raw.replace(/^[?~^]/, ''))].find(shown);
    if (!e) { if (!(raw.startsWith('?') || (raw.startsWith('~') && rail) || (raw.startsWith('^') && floats))) named[name] = null; continue; }
    const glyph = e.matches('button') && !e.innerText.trim() && e.querySelector('svg');
    named[name] = { ...box(e), glyph: glyph && shown(glyph) ? box(glyph) : null };
  }
  const own = '#tess-bar .tb-now, .tt-search, form[role="search"]';
  const controls = [];
  const exempt = 'input[type="range"], a:not([data-testid="user-widget-link"]), [role="row"], .tt-list, .tn-lines, .tn-qlist, .tn-scrub';
  const all = new Set();
  for (const root of document.querySelectorAll(region)) {
    for (const e of [root, ...root.querySelectorAll('button, input, [role="button"], [role="tab"], .tt-search, form[role="search"]')]) {
      if (e.matches('button, input, [role="button"], [role="tab"], .tt-search, form[role="search"]')) all.add(e);
    }
  }
  for (const e of all) {
    if (!shown(e) || e.closest(exempt) || (e.matches('input') && e.closest(own)) || e.parentElement?.closest('button')) continue;
    const r = box(e);
    if (r.b < 0 || r.y > innerHeight) continue;
    const text = (e.innerText || '').trim();
    const small = '[data-testid="PanelHeader_CloseButton"] button, [data-encore-id="chip"], [data-testid="chip"], [role="tab"], .tt-filter, .tn-look button, .tess-side-look button, .tn-sync button, .tess-hero-switch button, .Root__right-sidebar-peek [data-encore-id="buttonPrimary"]';
    // the full-screen player's transport is larger than the rest: it is the stage
    const want = e.matches('#global-nav-bar :is([aria-label="Home"], form[role="search"])') ? 44 : e.matches(small) ? 28
      : e.matches('#tess-np .tn-play') ? 68 : e.matches('#tess-np :is(.tn-prev, .tn-next)') ? 56 : e.matches('#tess-np :is(.tn-shuffle, .tn-repeat)') ? 36
      : e.matches('#tess-bar .tb-art') ? 72 : e.matches('#tess-bar .tb-play') ? 46 : e.matches('#tess-bar button') ? 34
        : e.matches('.tn-play') || (e.closest('[data-testid="action-bar-row"]') && /^(Play|Pause)\b/.test(e.getAttribute('aria-label') || '')) ? 40
          : 32;
    const worded = e.querySelector(':scope > span') && getComputedStyle(e.querySelector(':scope > span'), '::after').content !== 'none';
    const icon = !text && !worded && !e.matches('input, .tt-search, form, [data-testid="user-widget-link"]');
    controls.push({ name: (e.getAttribute('aria-label') || text || e.className || e.tagName).toString().replace(/\s+/g, ' ').slice(0, 34), ...r, want, icon });
  }
  const row = [...document.querySelectorAll('[data-testid="action-bar-row"] button')].filter(shown).filter((e) => !e.closest('[data-testid="action-bar-row-trailing"]')).map(box).sort((a, b) => a.x - b.x);
  const trailing = [...document.querySelectorAll('[data-testid="action-bar-row-trailing"] :is(button, [role="search"])')].filter(shown).filter((e) => !e.parentElement.closest('[role="search"]')).map(box);
  const column = (s) => { const e = document.querySelector(s); return e && box(e); };
  return {
    view, named, controls, row, trailing, narrow: document.documentElement.hasAttribute('data-tess-narrow'),
    main: column('.Root__main-view') || column('#main-view'), lib: column('.Root__nav-bar'), side: column('.Root__right-sidebar'),
    floating: floats, content: column('#main-view'),
  };
}

// Turns one measurement into report lines and the list of what broke a rule.
export function judge(m) {
  const spec = VIEWS[m.view], lines = [], fails = [];
  const n = (v) => Math.round(v * 10) / 10;
  const check = (ok, text) => { lines.push(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) fails.push(text); };
  const near = (a, b) => Math.abs(a - b) <= 1;
  for (const c of m.controls) {
    const size = `${c.name}: x ${n(c.x)}–${n(c.r)}, ${n(c.w)}×${n(c.h)}`;
    check(near(c.h, c.want) && (!c.icon || near(c.w, c.want)), `${size} (want ${c.icon ? c.want + '×' : 'height '}${c.want})`);
  }
  for (const [name, e] of Object.entries(m.named)) {
    // a bar too narrow for shuffle and repeat keeps them in its More menu (core.js MORE)
    if (!e && !(m.named.more && /^(shuffle|repeat)$/.test(name))) check(false, `${name}: missing`);
  }
  for (const group of spec.groups) {
    // a group ends with its own gap when that is not 8
    const gap = typeof group.at(-1) === 'number' ? group.at(-1) : 8;
    const there = group.filter((k) => k !== gap).map((k) => [k, m.named[k]]).filter(([, e]) => e);
    for (let i = 1; i < there.length; i++) check(near(there[i][1].x - there[i - 1][1].r, gap), `gap ${there[i - 1][0]} → ${there[i][0]}: ${n(there[i][1].x - there[i - 1][1].r)} (want ${gap})`);
  }
  if (spec.row && m.row.length > 1) {
    m.row.slice(1).forEach((e, i) => { const g = e.x - m.row[i].r, want = i ? 8 : 16; check(near(g, want), `action row gap ${i + 1}: ${n(g)} (want ${want})`); });
    const t = [...m.trailing].sort((a, b) => a.x - b.x);
    t.slice(1).forEach((e, i) => check(near(e.x - t[i].r, 8), `action row right pair: gap ${n(e.x - t[i].r)} (want 8)`));
  }
  const page = m.narrow ? 16 : 24;
  for (const [name, edge] of spec.margins) {
    const e = m.named[name];
    if (e) check(near(e.x - m.main.x, page), `${name} ${edge} margin in the page: ${n(e.x - m.main.x)} (want ${page})`);
  }
  const N = m.named;
  if (N.card) {
    check(near(N.card.x - m.content.x, page), `playlist card left margin: ${n(N.card.x - m.content.x)} (want ${page})`);
    check(near(m.content.r - N.card.r, page), `playlist card right margin: ${n(m.content.r - N.card.r)} (want ${page})`);
  }
  if (N.bar) {
    // the cover is the glass's left end; Play is on the bar's centre whatever the song is called
    check(near(N.bar.h, 64), `bar height: ${n(N.bar.h)} (want 64)`);
    const first = N.shuffle || N.prev, last = N.vol || N.more || N.mini || N.devices || N.queue;
    check(near(N.art.x - N.bar.x, 0) && near(N.bar.r - last.r, 18), `bar end padding: ${n(N.art.x - N.bar.x)} and ${n(N.bar.r - last.r)} (want 0 and 18)`);
    check(near((N.play.x + N.play.r) / 2, (N.bar.x + N.bar.r) / 2), `Play on the bar's centre: ${n((N.play.x + N.play.r) / 2 - (N.bar.x + N.bar.r) / 2)} away`);
    check(N.heart.r <= first.x - 7, `space between the song and the buttons: ${n(first.x - N.heart.r)} (want at least 8)`);
  }
  if (m.view === 'home') {
    check(N.home.x - N.forward.r >= 15, `space between the history pair and Home: ${n(N.home.x - N.forward.r)} (want at least 16)`);
    check(N.news.x - N.search.r >= 15, `space between search and the right group: ${n(N.news.x - N.search.r)} (want at least 16)`);
    if (N.libSearch) check(near(N.libSearch.x - m.lib.x, 16), `library search left margin: ${n(N.libSearch.x - m.lib.x)} (want 16)`);
    if (N.show && N.libSearch) check(N.show.x > N.libSearch.x && N.show.r <= N.libSearch.r, 'the filter button sits inside the search box');
    if (N.tabQueue && !m.floating) check(near(N.tabQueue.x - m.side.x, 16), `queue tabs left margin: ${n(N.tabQueue.x - m.side.x)} (want 16)`);
    if (N.close?.glyph && !m.floating) check(near(m.side.r - N.close.glyph.r, 16), `panel close glyph right margin: ${n(m.side.r - N.close.glyph.r)} (want 16)`);
    if (N.jamClose?.glyph && !m.floating) check(near(m.side.r - N.jamClose.glyph.r, 16), `Jam close glyph right margin: ${n(m.side.r - N.jamClose.glyph.r)} (want 16)`);
  }
  if (m.view === 'full' && N.cover) {
    for (const k of ['title', 'progress']) if (N[k]) check(near(N[k].x, N.cover.x), `${k} left edge: ${n(N[k].x)} (cover ${n(N.cover.x)})`);
    check(near(N.progress.r, N.cover.r), `progress right edge: ${n(N.progress.r)} (cover ${n(N.cover.r)})`);
    check(near((N.fShuffle.glyph || N.fShuffle).x, N.cover.x), `shuffle glyph left edge: ${n((N.fShuffle.glyph || N.fShuffle).x)} (cover ${n(N.cover.x)})`);
    check(near((N.fRepeat.glyph || N.fRepeat).r, N.cover.r), `repeat glyph right edge: ${n((N.fRepeat.glyph || N.fRepeat).r)} (cover ${n(N.cover.r)})`);
    if (N.lyricsCol) check(N.lyricsCol.b <= N.lyr.y, `lyric column ends at ${n(N.lyricsCol.b)}, the corner buttons start at ${n(N.lyr.y)}`);
  }
  return { lines, fails };
}

export const measureSource = (view) => `(${measure})(${JSON.stringify(view)}, ${JSON.stringify(VIEWS[view])}, ${JSON.stringify(REGIONS[view])})`;

if (process.argv[1]?.endsWith('size-check.mjs')) {
  const { execFileSync } = await import('node:child_process');
  const view = process.argv[2] || 'home';
  const out = execFileSync('node', [new URL('./cdp.mjs', import.meta.url).pathname, 'eval', `JSON.stringify(${measureSource(view)})`], { encoding: 'utf8' });
  const { lines, fails } = judge(JSON.parse(out));
  console.log(lines.join('\n'));
  console.log(fails.length ? `${fails.length} broke a rule` : 'all within the rules');
  process.exitCode = fails.length ? 1 : 0;
}
