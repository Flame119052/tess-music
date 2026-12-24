// Tess must keep working when a part of Spotify is missing, failing or late (#235). Runs the built theme on a stand-in
// Spotify page in headless Chrome, several pages at once. Build first: node tools/build.mjs
// Run: node tools/test-page.mjs   (about 20 s; set CHROME to pick the browser, SHOTS=<folder> to keep screenshots)
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { findChrome, openBrowser } from './page/browser.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = findChrome();
const skip = !chrome && !process.env.CI && 'no Chrome on this Mac; set CHROME to its program file';

test('the theme on a stand-in Spotify', { skip, concurrency: 5 }, async (t) => {
  assert.ok(chrome, 'Chrome is installed');
  const browser = await openBrowser(chrome);
  t.after(() => browser.close());
  const it = (name, scenario, run, { errors = true, first = '' } = {}) => t.test(name, async () => {
    const page = await browser.open(scenario, { first });
    try {
      assert.ok(await page.until('window.__tessReady && document.getElementById("tess-bar")', 14000), `Tess starts; errors: ${page.errors.join('\n')}`);
      await run(page);
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${scenario}.png`), await page.screenshot());
      if (errors) assert.deepEqual(page.errors, [], 'nothing threw');
    } finally { page.close(); }
  });

  const title = 'document.querySelector("#tess-bar .tb-title span").textContent';
  const rows = 'document.querySelectorAll("#tess-timeline .tt-item").length';
  const shown = (what) => `document.querySelector('${what}').checkVisibility()`;
  const lyricLines = 'document.querySelectorAll("#tess-np .tn-line").length';
  const barWatch = `window.__barAt = 0;
    new MutationObserver(() => { if (!window.__barAt && document.getElementById('tess-bar')) window.__barAt = performance.now(); })
      .observe(document, { childList: true, subtree: true });`;
  const openPlayer = async (page) => {
    await page.run('document.querySelector("#tess-bar .tb-lyrics").click()');
    assert.ok(await page.until('document.getElementById("tess-np").classList.contains("open")', 1500), 'the full-screen player opens');
  };

  const parts = ['normal', 'no-playbackapi', 'no-playerapi', 'no-libraryapi', 'fail-LibraryAPI', 'no-graphql', 'fail-GraphQL', 'no-cosmos',
    'fail-CosmosAsync', 'no-queue', 'no-userapi', 'fail-UserAPI', 'no-recentlyplayed', 'late-spicetify', 'late-player', 'late-history'];
  await Promise.all([
    ...parts.map((scenario) => it(`${scenario}: the song, the library and the full-screen player are there`, scenario, async (page) => {
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until(`${rows} > 3`), 'the library lists something');
      await openPlayer(page);
      await wait(2300); // Tess's slowest steady timer
    })),
    ...[['podcast', 'Episode One: A Very Long Podcast'], ['local-file', 'Local Demo'], ['ads', 'Advertisement'], ['missing-artist-album', 'Just A Title'], ['no-art', 'Midnight City Lights']]
      .map(([scenario, name]) => it(`${scenario} plays without an error`, scenario, async (page) => {
        assert.equal(await page.run(title), name);
        await openPlayer(page);
      })),

    it('everything Spotify has late is picked up once it is there', 'late-services', async (page) => {
      assert.ok(await page.until(`${rows} > 3 && ${lyricLines} === 4`, 12000), 'the library and the lyrics fill in');
      assert.ok(await page.until('document.querySelector(".thm-title").textContent.endsWith(", Alex")', 3000), 'the greeting learns the name');
      await page.run('__fake.save("Just Saved")');
      assert.ok(await page.until('document.getElementById("tess-timeline").textContent.includes("Just Saved")', 2000), 'and library changes are followed');
    }),
    it('late services: Tess starts before they arrive', 'late-services', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 1000, `bar appears quickly, not after waiting for services (${Math.round(await page.run('window.__barAt'))} ms)`);
    }, { first: barWatch }),
    it('late CosmosAsync: starts at once and lyrics fill in when it arrives', 'late-cosmos', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 1000, `started before CosmosAsync (${Math.round(await page.run('window.__barAt'))} ms)`);
      assert.ok(await page.until(`${lyricLines} === 4`, 4000), 'lyrics load once CosmosAsync arrives');
    }, { first: barWatch }),
    it('late GraphQL: artist video and a missing cover fill in when it arrives', 'late-graphql', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 1000, `started before GraphQL (${Math.round(await page.run('window.__barAt'))} ms)`);
      await page.run('__fake.setPath("/artist/art1")');
      assert.ok(await page.until('document.querySelector(".tess-hero-switch")', 8000), 'artist video controls appear after GraphQL arrives');
      assert.ok(await page.until('(document.querySelector(".tt-item[data-uri=\\"spotify:album:alb1\\"] .tt-art")?.style.backgroundImage || "").includes("/art/")', 3000), 'the missing cover fills in');
    }, { first: barWatch }),
    it('late LibraryAPI: the library fills in and follows changes', 'late-libraryapi', async (page) => {
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("LibraryAPI.getContents"))', 4000), 'the library is read once LibraryAPI arrives');
      assert.ok(await page.until(`${rows} > 3`, 2000), 'the library lists something');
      await page.run('__fake.save("Just Saved")');
      assert.ok(await page.until('document.getElementById("tess-timeline").textContent.includes("Just Saved")', 2000), 'library changes are followed');
    }),
    it('late UserAPI: the greeting learns the name when it arrives', 'late-userapi', async (page) => {
      assert.ok(await page.until('document.querySelector(".thm-title").textContent.endsWith(", Alex")', 5000), 'the greeting shows the name');
    }),
    it('late PlayerAPI: the open player fills its queue when it arrives', 'late-playerapi', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-flow .tn-card").length > 0', 5000), 'queue cards appear once PlayerAPI arrives');
    }),
    it('late PlaybackAPI: the volume fills in when it arrives', 'late-playbackapi', async (page) => {
      assert.ok(await page.until('Math.abs(parseFloat(document.querySelector("#tess-bar .tb-vol input").value) - 0.7) < 0.01', 5000), 'volume shows once PlaybackAPI arrives');
    }),
    it('late PlaylistAPI: playlist analysis fills in when it arrives', 'late-playlistapi', async (page) => {
      await page.run('__fake.setPath("/playlist/pl1")');
      assert.ok(await page.until('document.getElementById("tess-dna") && document.querySelector(".tp-wall")', 11000), 'playlist DNA and cover wall appear once PlaylistAPI arrives');
    }),
    it('late player bar: Tess works once it arrives', 'late-bar', async (page) => {
      assert.ok(await page.run('!!document.querySelector("[data-testid=\\"now-playing-bar\\"]")'), 'the bar is there when Tess starts');
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until(`${rows} > 3 && ${lyricLines} === 4`, 4000), 'library and lyrics fill in');
    }),
    it('very late player bar: Tess starts without it and picks it up when it arrives', 'very-late-bar', async (page) => {
      assert.ok(await page.until('!!document.querySelector("[data-testid=\\"now-playing-bar\\"]")', 4000), 'the bar arrives');
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until('!!document.querySelector("[data-testid=\\"now-playing-bar\\"] .dj-stock").style.transform', 3000), 'Spotify’s DJ button is moved behind Tess’s');
    }),

    ...['library-down', 'empty-library-both'].map((scenario) => it(`${scenario}: Spotify's own library shows when Tess has nothing to list`, scenario, async (page) => {
      assert.ok(await page.until(`${shown('.lib-list')} && !${shown('#tess-timeline')}`), "Spotify's list is not hidden behind an empty one");
    })),
    it('a library that never answers', 'library-hangs', async (page) => {
      assert.ok(await page.run(`${shown('.lib-list')} && !${shown('#tess-timeline')}`), "Spotify's list shows while Tess waits");
      assert.ok(await page.until(`${rows} > 3`, 12000), 'the playlists show instead');
      assert.ok(await page.run(`!${shown('.lib-list')} && ${shown('#tess-timeline')}`), 'and take its place');
    }),
    it('one failed read keeps the library on screen', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const before = await page.run(rows);
      await page.run('__fake.libraryDown = true; __fake.emitLibEvent("update")');
      await wait(300);
      assert.equal(await page.run(rows), before);
      assert.ok(await page.run(`${shown('#tess-timeline')} && !${shown('.lib-list')}`));
    }),

    it('the miniplayer button asks Spotify once when there is no floating window', 'normal', async (page) => {
      await page.run(`Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true });
        document.querySelector('#tess-bar .tb-mini').click()`);
      await wait(400);
      assert.equal(await page.run('__fake.pipClicks'), 1, 'one click, not a loop');
      assert.ok(await page.run('__fake.logs.includes("spotify-miniplayer")'), "Spotify's own miniplayer gets it");
    }),
    it("Spotify's miniplayer button still opens Tess's", 'normal', async (page) => {
      await page.run(`window.asked = 0;
        Object.defineProperty(window, 'documentPictureInPicture', { value: { requestWindow: () => { asked++; return new Promise(() => {}); } }, configurable: true });
        document.querySelector('[data-testid="pip-toggle-button"]').click()`);
      assert.ok(await page.until('asked === 1', 1500));
      assert.ok(!await page.run('__fake.logs.includes("spotify-miniplayer")'));
    }),

    it('lyrics go when the music is cleared', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run('__fake.setTrack(null, { context: null })');
      assert.ok(await page.until(`${lyricLines} === 0 && !document.querySelector(".tess-side-lyrics:not([hidden])")`, 2500));
    }),
    it('lyrics stay when the player looks empty for a moment', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run(`window.fewest = 4; setInterval(() => { fewest = Math.min(fewest, ${lyricLines}); }, 20);
        __fake.setTrack(null); setTimeout(() => __fake.setTrack(__fake.tracks.t1), 300)`);
      await wait(1700);
      assert.equal(await page.run('fewest'), 4);
    }),
    it('two short gaps in a row do not add up to a cleared player', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run(`window.fewest = 4; setInterval(() => { fewest = Math.min(fewest, ${lyricLines}); }, 20);
        const gap = (at) => { setTimeout(() => __fake.setTrack(null), at); setTimeout(() => __fake.setTrack(__fake.tracks.t1), at + 600); };
        gap(0); gap(800)`);
      await wait(2800);
      assert.equal(await page.run('fewest'), 4);
    }),
    it('nothing playing: the player opens with its no-lyrics layout', 'nothing-playing', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("no-lyrics")', 2000));
    }),

    it('the welcome keeps the keyboard inside and Escape skips it', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      const inside = 'document.getElementById("tess-welcome").contains(document.activeElement)';
      assert.ok(await page.run(inside), 'it has the keyboard from the start');
      const seen = new Set();
      for (let step = 0; step < 4; step++) {
        for (let n = 0; n < 7; n++) {
          await page.press('Tab', n === 6);
          assert.ok(await page.run(inside), `Tab ${n} on step ${step} stays inside`);
          seen.add(await page.run('document.activeElement.className || document.activeElement.dataset.v || document.activeElement.dataset.key'));
        }
        if (step < 3) await page.run('document.querySelector("#tess-welcome .tw-next").click()');
      }
      for (const control of ['tw-skip', 'tw-next', 'vinyl', 'sideLyrics']) assert.ok(seen.has(control), `Tab reaches ${control}`);
      await page.run('document.querySelector("#tess-welcome .tw-skip").focus()');
      await page.press('Escape');
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
      assert.equal(await page.run('localStorage.getItem("tess:onboarded")'), '1');
    }),

    it('unloading Tess ends its wait for the account name', 'no-userapi', async (page) => {
      await page.run(`window.asked = 0; __tessHome.dispose();
        Spicetify.Platform.UserAPI = { getUser: async () => { asked++; return { displayName: 'Alex Test', username: 'alex_test' }; } }`);
      await wait(1200);
      assert.equal(await page.run('asked'), 0);
    }),
    // The two answers Tess can be left waiting for the longest: an artist's video, and Tess Support.
    ...[
      ['artist-video', '/artist/art1', '.tess-hero-switch', '.tess-hero-switch, .tess-hero-video, .tess-hero-made, .tess-hero-bg'],
      ['support-invited', '/', '#tess-sup-invite', '#tess-sup-btn, #tess-sup-invite, #tess-sup-chat'],
    ].flatMap(([scenario, path, piece, pieces]) => {
      const there = `document.querySelectorAll('${pieces}').length`;
      const unload = '__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()';
      const open = async (page) => {
        await page.run(`__fake.setPath('${path}')`);
        assert.ok(await page.until('__fake.waiting() > 0'), 'Tess asks');
        await wait(1500);
      };
      return [
        it(`${scenario}: shows once answered, and unloading Tess removes it`, scenario, async (page) => {
          await open(page);
          await page.run('__fake.answer()');
          assert.ok(await page.until(`document.querySelector('${piece}')`), 'it shows');
          await page.run(unload);
          assert.equal(await page.run(there), 0);
        }),
        it(`${scenario}: an answer after Tess is unloaded changes nothing`, scenario, async (page) => {
          await open(page);
          await page.run(unload);
          await page.run('__fake.answer()');
          await wait(1500);
          assert.equal(await page.run(there), 0);
          assert.equal(await page.run('document.documentElement.className'), '');
        }),
      ];
    }),
    // Unloaded at the worst moment: a page change, a new song and a library read have all just started.
    ...['/', '/playlist/pl1', '/artist/art1'].map((path) => it(`unloading Tess while ${path} opens leaves nothing of it`, 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const onPage = `[document.documentElement.className, ...[...document.querySelectorAll('#tess-bar, #tess-np, #tess-timeline, #tess-dial, #tess-dna, .tess-side-lyrics')].map((n) => n.id || n.className)].join(' ').trim()`;
      await page.run('__fake.setPath("/preferences")');
      await wait(200);
      const left = await page.run(`(async () => {
        __fake.setPath('${path}'); __fake.setTrack(__fake.tracks.t2); __fake.emitLibEvent('update');
        document.querySelector('#tess-bar .tb-shuffle').click();
        await Promise.resolve();
        __tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose(); __fake.logs.length = 0;
        return ${onPage};
      })()`);
      assert.equal(left, '');
      await wait(3400);
      assert.equal(await page.run(onPage), '', 'nothing comes back');
      assert.deepEqual(await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI"))'), [], 'and it asks Spotify nothing more');
    })),
  ]);
});
