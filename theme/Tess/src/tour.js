// Tess Music · the welcome and What's New (side A) and the walk round the real controls (side B).
//
// window.TessTour.create(kit) returns { sideA(kind), sideB() }. core.js builds the kit the first time either is opened,
// so nothing here is compiled at start.
//
// Side A is one record. It is there from the first screen to the last, and becomes each thing being taught: you drop
// its needle, it flips into a cover, lies down as the Dial, slides out of the DJ's sleeve.
//
// Colour: the room is near black and everything Tess writes is white. The only colour is the artwork's own pixels,
// shown as covers or wound into the record's grooves, one band for each screen reached, until the side has been played.
// No gradients, no tint over the room, no accent on a button.
// Every screen has one thing to do, and Continue always works without doing it.
//
// Rules both sides keep: nothing is played, paused, sought or saved in the account. Side A plays with its own copies.
// Side B lights the real controls and lets through only the presses a step names. Escape and Skip always leave.
// Motion is transforms on things already drawn. Frames run only while something is held or still settling, and
// closing removes every listener, timer, video and picture.
(function () {
  'use strict';

  const LINES = ['Every line arrives on time', 'word by word, as it plays', 'and if you loved that part', 'one click takes you back'];
  const LINE_SECONDS = 2.4;
  // what Tess DJ really says under a song (taste.js), and what the third pick shows after two skips
  const WHY = ['You saved this', 'You keep coming back to this', 'Two skips, so it changes direction', 'You’ve played these artists together'];
  const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function create(kit) {
    const { el, mount, P, I, item, meta, duration, settings, imageUrl, artUrl, loadArt, setArt, pixels, paletteOf,
      songVideo, playCanvas, releaseCanvas, openNP, closeNP, npLook, waitFor, safe, onDispose, route, go, saved, setLook, news, never } = kit;

    // ---------------------------------------------------------------- side A
    let endA = null, endB = null;
    onDispose(() => { endA?.(true); endB?.(true); });

    // The arm of the full-screen player with the same proportions, drawn plain: at this size steel is a pretend material.
    const ARM = `<svg class="tn-arm" viewBox="0 0 60 250" role="button" tabindex="0" aria-label="Drop the needle on the record">
      <defs><g id="ob-wand"><path d="M30 3V188Q30 198 26 206" stroke="#f5f4f2" stroke-width="5" stroke-linecap="round" fill="none"/>
        <circle cx="30" cy="25" r="12" fill="#f5f4f2"/><circle cx="30" cy="25" r="3.2" fill="#0a0909"/>
        <g transform="rotate(-16 30 233)"><path d="M30 224V233" stroke="#f5f4f2" stroke-width="1.6"/><rect x="22.5" y="199" width="15" height="28" rx="4.5" fill="#f5f4f2"/><path d="M30 206V213" stroke="#0a0909" stroke-width="2.4" stroke-linecap="round"/></g></g></defs>
      <circle cx="30" cy="25" r="19.5" fill="#0a0909" stroke="#fff" stroke-opacity=".2"/>
      <use class="tn-shade" href="#ob-wand"/><use class="tn-wand" href="#ob-wand"/><path d="M30 12V225" stroke="transparent" stroke-width="54"/></svg>`;

    // The colour a cover is remembered by, as it is on the cover: the commonest one, with a little weight for being vivid.
    const inks = new WeakMap();
    function inkOf(img) {
      if (!img) return [150, 150, 150];
      if (inks.has(img)) return inks.get(img);
      const d = safe(() => pixels(img, 24), null), bins = new Map();
      for (let i = 0; d && i < d.length; i += 4) {
        const hi = Math.max(d[i], d[i + 1], d[i + 2]), lo = Math.min(d[i], d[i + 1], d[i + 2]), key = (d[i] >> 5) << 6 | (d[i + 1] >> 5) << 3 | d[i + 2] >> 5;
        const bin = bins.get(key) || { w: 0, n: 0, c: [0, 0, 0] };
        bin.w += 0.1 + (hi - lo) / 255 + hi / 700; bin.n++;
        for (let k = 0; k < 3; k++) bin.c[k] += d[i + k];
        bins.set(key, bin);
      }
      const top = [...bins.values()].sort((a, b) => b.w - a.w)[0];
      const ink = top ? seen(top.c.map((v) => v / top.n), 96) : [150, 150, 150];
      inks.set(img, ink);
      return ink;
    }
    // a colour too dark to tell from the room is lifted just until it can be, keeping its hue
    const seen = (c, floor) => { const hi = Math.max(...c, 1), up = Math.max(1, Math.min(floor / hi, 5)); return c.map((v) => Math.round(v * up)); };

    // Up to twelve songs to build the demonstrations from: what is playing, what surrounds it, then what Home shows.
    const lost = new Set(); // covers that would not load: a song without its picture teaches nothing here
    function songsNearby() {
      const out = [], seen = new Set();
      const add = (art, name, by) => { if (art && !lost.has(art) && !seen.has(art) && out.length < 12) { seen.add(art); out.push({ art, name: name || '', by: by || '' }); } };
      const from = (song) => add(imageUrl(song?.metadata?.image_url || song?.metadata?.image_large_url || song?.album?.images?.[0]?.url),
        song?.metadata?.title || song?.name, song?.metadata?.artist_name || song?.artists?.[0]?.name);
      if (item()) add(artUrl(), meta().title || item().name, meta().artist_name);
      safe(() => { for (const song of [...(P.data?.nextItems || []), ...(P.data?.previousItems || [])]) from(song); });
      for (const cover of document.querySelectorAll('#tess-dial .td-cover:not(.noart)')) add(cover.querySelector('img')?.getAttribute('src'), cover.dataset.name);
      for (const row of document.querySelectorAll('#tess-timeline .tt-item img, #tess-otd img')) add(row.getAttribute('src'), row.closest('[data-name]')?.dataset.name);
      return out;
    }

    function sideA(kind, quiet) {
      if (endA || endB || document.getElementById('tess-welcome')) return;
      const fresh = kind === 'new';
      const words = {
        needle: { title: 'Drop the needle.', text: 'Drag the arm onto the record. Nothing will play. This one is only for show.',
          done: fresh ? ['Welcome to Tess.', 'The colour comes from what you play.'] : [news.title, news.subtitle] },
        look: { title: 'One song, three ways.', text: 'Give it a flip.', under: `<div class="ob-choices" role="radiogroup" aria-label="Full-screen player">${
          [['cover', 'Artwork'], ['canvas', 'Video'], ['vinyl', 'Vinyl']].map(([v, name]) => `<button type="button" role="radio" data-v="${v}">${name}</button>`).join('')}</div>` },
        lyrics: { title: 'Click the line you love.', text: 'Lyrics light up word by word. The song follows your click.', done: ['Right to it.', 'It works in full screen and beside the music.'] },
        dial: { title: 'Turn the Dial.', text: 'Twelve picks on Home, around a record. Drag them round.', done: ['Stop where it feels right.', 'Click the front cover to open it. Double-click to play it.'] },
        run: { title: 'Run a finger along it.', text: 'A playlist, every song in order, as wide as it is long.', done: ['Let go, and it plays from there.', 'You’ll find this at the top of your playlists.'] },
        dj: { title: 'Tess DJ isn’t Spotify’s DJ.', text: 'Skip twice. Watch it change its mind.',
          under: `<div class="ob-versus" role="radiogroup" aria-label="Compare the two DJs">
            <button type="button" role="radio" data-dj="tess"><b>Tess DJ</b><span>Never talks</span><span>Starts from your likes and your listening</span><span>In this app, on this Mac</span></button>
            <button type="button" role="radio" data-dj="spotify"><b>Spotify’s DJ</b><span>Talks between songs</span><span>Spotify’s own picks</span><span>On your phone too</span></button>
          </div><p class="ob-note"><b>Still in development.</b> Some picks will miss. Spotify’s DJ stays right where it was.</p>` },
        mini: { title: 'Take it with you.', text: 'Pick up the little player and put it anywhere.', done: ['It stays on top.', `Open it from the bar: ${I.mini}`] },
        window: { title: 'Make it yours.', text: 'Three switches. Watch the window.', under: `<div class="ob-toggles">${
          [['circadian', 'Dimmer after 8 pm'], ['artistVideo', 'Moving artist pages'], ['sideLyrics', 'Lyrics beside the music']]
            .map(([key, name]) => `<label><span>${name}</span><input type="checkbox" role="switch" data-key="${key}"></label>`).join('')}</div>` },
        done: { title: 'That’s side A.', text: 'Side B walks you round the real thing: Home, your library, the player. About a minute, and you can leave any time.',
          under: `<button type="button" class="ob-flipside">Flip to side B</button><p class="ob-note">${fresh ? '' : news.also + ' '}Both sides stay in search: press <kbd>⌘</kbd> <kbd>K</kbd> and type “tess”.</p>` },
      };
      const names = ['needle', 'look', 'lyrics', 'dial', 'run', 'dj', 'mini', ...(fresh ? ['window'] : []), 'done'];
      const ART = '<img class="ob-art" alt="" draggable="false">';
      const sheet = mount(el(`
        <div id="tess-welcome" class="dark" data-kind="${kind}" role="dialog" aria-modal="true" aria-label="${fresh ? 'Welcome to Tess' : 'What’s new in Tess'}">
          <div class="ob-stage">
            <div class="ob-obj"><div class="ob-turn">
              <div class="ob-disc" aria-hidden="true"><div class="tn-wax"></div>
                <div class="tn-rotor"><canvas class="ob-grooves"></canvas><canvas class="ob-grooves"></canvas><i class="tn-dust"></i><canvas class="tn-runout" width="0" height="0"></canvas>${ART}</div>
                <i class="tn-sheen"></i><i class="tn-pin"></i><i class="ob-hush"></i><b class="ob-b">B</b></div>
              <div class="ob-still">${ART}<video muted playsinline aria-hidden="true"></video></div>
            </div>${ARM}</div>
            <section class="ob-scene" data-page="lyrics"><div class="ob-lyrics">${LINES.map((line, i) => `<button type="button" data-line="${i}">${
              line.split(' ').map((word, w, all) => `<span style="--at:${(i * LINE_SECONDS + (w / all.length) * 1.9).toFixed(2)}s">${word}</span>`).join(' ')}</button>`).join('')}</div></section>
            <section class="ob-scene" data-page="dial"><div class="ob-ring" role="slider" tabindex="0" aria-label="Turn the Dial" aria-valuemin="1"></div><p class="ob-cap"><b></b><span></span></p></section>
            <section class="ob-scene" data-page="run"><div class="ob-strip" role="slider" tabindex="0" aria-label="Move along the playlist" aria-valuemin="1" aria-valuemax="44">${'<i></i>'.repeat(44)}<b class="ob-at"></b></div>
              <div class="ob-lift" aria-hidden="true">${'<img alt="" draggable="false">'}<p><b></b><span></span></p></div></section>
            <section class="ob-scene" data-page="dj"><div class="ob-crate" aria-hidden="true">${'<img alt="" draggable="false">'.repeat(5)}<span class="ob-voice"><i></i><i></i><i></i><i></i><i></i>Talking</span></div>
              <div class="ob-djbar"><p role="status"></p><button type="button" class="ob-dj-skip">${I.next}<span>Skip</span></button></div></section>
            <section class="ob-scene" data-page="mini"><div class="ob-win" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><div class="ob-win" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
              <button type="button" class="ob-mini" aria-label="Move the little player">${ART}<span class="ob-mglass"><b class="ob-name"></b><small class="ob-by"></small><em></em><span class="ob-keys">${I.prev}${I.pause}${I.next}</span></span></button></section>
            ${fresh ? `<section class="ob-scene" data-page="window" aria-hidden="true"><div class="ob-app"><div class="ob-lib">${'<span><img alt="" draggable="false"><i></i></span>'.repeat(6)}</div>
              <div class="ob-page"><span class="ob-pic">${ART}</span><b></b>${'<i></i>'.repeat(4)}</div><div class="ob-panel">${ART}${LINES.map((line) => `<b>${line}</b>`).join('')}</div><u>${ART}<i></i></u></div></section>` : ''}
            <div class="ob-song" aria-hidden="true"><i></i><span></span></div>
          </div>
          <div class="ob-words" tabindex="-1">
            <div class="ob-copy"><h1></h1><p class="ob-text"></p></div>
            <div class="ob-under"></div>
            <div class="ob-go"><button type="button" class="ob-next"></button><button type="button" class="ob-back">Back</button></div>
          </div>
          <span class="ob-line" aria-hidden="true">${'<i></i>'.repeat(names.length)}</span>
          <button type="button" class="ob-skip">Skip</button>
          ${quiet ? '<button type="button" class="ob-never">Never show again</button>' : ''}
          <p class="ob-say" role="status"></p>
        </div>`));
      const one = (sel) => sheet.querySelector(sel), all = (sel) => [...sheet.querySelectorAll(sel)];
      const obj = one('.ob-obj'), turner = one('.ob-turn'), rotor = one('.tn-rotor'), arm = one('.tn-arm'), video = one('.ob-still video');
      const ring = one('.ob-ring'), strip = one('.ob-strip'), lift = one('.ob-lift'), crate = one('.ob-crate'), mini = one('.ob-mini');
      const done = new Set(), timers = new Set();
      const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
      let step = 0, closing = false, dropped = false, stale = false, songs = [], unit = 1;
      const page = () => names[step];
      const measure = () => { unit = obj.offsetWidth || 1; };

      // ---- grooves: the cover's pixels wound round the record. A ring is one row of the picture, there and back, so it
      // has no seam. Screens already reached are lit from the outside in. Drawn when the song or the screen changes, on
      // the canvas that is not showing, and faded over by the compositor.
      const RINGS = 72, STOPS = RINGS, OUT = 0.4335, IN = 0.186;
      // The picture on a coarse grid. Each square keeps the one real pixel that stands out most from its neighbours: an
      // average would dissolve a thin line, and would mix colours the cover does not have.
      const grids = new WeakMap();
      function gridOf(img) {
        if (!img) return null;
        if (grids.has(img)) return grids.get(img);
        const fine = STOPS * 3, d = safe(() => pixels(img, fine), null), grid = d && [];
        for (let row = 0; d && row < STOPS; row++) for (let col = 0; col < STOPS; col++) {
          const cell = [];
          for (let j = 0; j < 9; j++) { const at = ((row * 3 + (j / 3 | 0)) * fine + col * 3 + j % 3) * 4; cell.push([d[at], d[at + 1], d[at + 2]]); }
          const mean = [0, 1, 2].map((k) => cell.reduce((sum, c) => sum + c[k], 0) / 9), off = (c) => Math.abs(c[0] - mean[0]) + Math.abs(c[1] - mean[1]) + Math.abs(c[2] - mean[2]);
          const c = cell.reduce((best, one) => (off(one) > off(best) ? one : best));
          // black stays black on the record: that groove only catches a little light
          grid.push(Math.max(...c) < 44 ? 'rgb(33 32 32)' : `rgb(${c.join(' ')})`);
        }
        grids.set(img, grid);
        return grid;
      }
      const vividest = (cells) => {
        const spread = (c) => { const v = c.match(/\d+/g).map(Number); return Math.max(...v) - Math.min(...v) + Math.max(...v) / 4; };
        return cells.reduce((best, c) => (spread(c) > spread(best) ? c : best));
      };
      // Drawn small, as beside the DJ's sleeves, the gaps between grooves are finer than the screen's dots and would shimmer.
      const gaps = () => (page() === 'dj' ? 1.04 : 0.8);
      const grooves = all('.ob-grooves');
      let lit = null, reached = 0, facing = 0, grooveTimer = 0, sweeping = 0, wound = '';
      function wind(canvas, img, rings, from = 0, turn = 1) {
        const size = Math.min(1400, Math.round(unit * Math.min(2, devicePixelRatio))), ctx = canvas.getContext('2d');
        if (canvas.width !== size) canvas.width = canvas.height = size; else ctx.clearRect(0, 0, size, size);
        const grid = gridOf(img);
        ctx.lineWidth = size * (OUT - IN) / RINGS * gaps();
        for (let i = 0; i < rings; i++) {
          const row = i, paint = ctx.createConicGradient(0, size / 2, size / 2), n = STOPS * 2 - 1;
          for (let k = 0; k <= n; k++) {
            paint.addColorStop(k / n, grid ? grid[row * STOPS + (k < STOPS ? k : n - k)] : 'rgb(33 32 32)');
          }
          ctx.strokeStyle = paint;
          ctx.beginPath();
          ctx.arc(size / 2, size / 2, size * (OUT - (OUT - IN) * (i + 0.5) / RINGS), from, from - Math.PI * 2 * turn, true);
          ctx.stroke();
        }
      }
      const ringsLit = () => Math.round(RINGS * Math.min(1, reached / (names.length - 1)));
      function light(url, wait = 0) {
        lit = url;
        clearTimeout(grooveTimer);
        timers.delete(grooveTimer);
        grooveTimer = later(wait, () => loadArt(url).then((img) => {
          const rings = ringsLit(), what = [url, rings, unit, gaps()].join(' ');
          if (closing || lit !== url || sweeping || !rings || wound === what) return;
          wound = what;
          facing ^= 1;
          wind(grooves[facing], img, rings);
          grooves[facing].classList.add('on');
          grooves[facing ^ 1].classList.remove('on');
        }));
      }
      // The first band is lit by the needle itself: it starts where the needle is and runs back along the turning groove.
      function sweep() {
        const url = lit;
        loadArt(url).then((img) => {
          if (closing || sweeping || lit !== url) return;
          const canvas = grooves[facing], rings = ringsLit(), a = swing / deg, x = 0.4 - reach * Math.sin(a), y = -0.4 + reach * Math.cos(a);
          const from = Math.atan2(y, x) - readAngle() / deg, began = performance.now();
          canvas.classList.add('on');
          sweeping = requestAnimationFrame(function follow(now) {
            const t = between((now - began) / 2100, 0, 1), turn = t * t * (3 - 2 * t);
            wind(canvas, img, rings, from, Math.max(0.002, turn));
            sweeping = t < 1 ? requestAnimationFrame(follow) : 0;
            if (!sweeping) { wound = [url, rings, unit, gaps()].join(' '); light(lit); }
          });
          // and the sound leaves the record: rings of the same colours, once
          const grid = gridOf(img);
          for (let i = 0; i < 5; i++) {
            const wave = el('<i class="ob-wave" aria-hidden="true"></i>');
            wave.style.borderColor = grid ? vividest(grid.slice(Math.floor(STOPS * i / 5) * STOPS, Math.floor(STOPS * (i + 1) / 5) * STOPS)) : 'rgb(255 255 255 / .2)';
            obj.prepend(wave);
            wave.animate([{ transform: 'scale(.86)', opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { transform: 'scale(2.3)', opacity: 0 }], { duration: 2400, delay: i * 130, easing: 'cubic-bezier(.16,.6,.3,1)', fill: 'backwards' }).onfinish = () => wave.remove();
          }
        });
      }

      // ---- the record: Tess's own, drawn once and kept as a picture
      let pressing = null;
      function press() {
        const dpr = Math.min(2, devicePixelRatio), size = Math.min(900, Math.round(unit)), draft = document.createElement('canvas');
        const holder = one('.tn-wax');
        if (!window.TessRecord3D || !size) return;
        draft.className = 'ob-draft';
        holder.append(draft);
        pressing = window.TessRecord3D.create(draft, { kind: 'vinyl', size, dpr, onDraw() {
          if (closing || !pressing) return;
          const kept = document.createElement('canvas'), n = Math.round(draft.width * 0.346), inset = (draft.width - n) / 2, middle = one('.tn-runout');
          kept.width = draft.width; kept.height = draft.height;
          kept.getContext('2d').drawImage(draft, 0, 0);
          middle.width = middle.height = n;
          middle.getContext('2d').drawImage(draft, inset, inset, n, n, 0, 0, n, n);
          holder.replaceChildren(kept);
          one('.ob-disc').classList.add('pressed');
          const spent = pressing;
          pressing = null;
          // not inside its own drawing call
          later(0, () => spent.dispose());
        } });
      }
      // It has weight: 0.9 s to reach speed, 1.1 s to run down, then it rests.
      let motor = null, angle = 0;
      const readAngle = () => { const m = new DOMMatrixReadOnly(getComputedStyle(rotor).transform); return Math.atan2(m.b, m.a) * 180 / Math.PI; };
      function spin(seconds, speed = 70) {
        if (reduced()) return;
        angle = readAngle();
        motor?.cancel();
        const up = 0.9, down = 1.1, total = up + seconds + down, at = (deg) => ({ transform: `rotate(${(angle + deg).toFixed(1)}deg)` });
        const a = speed * up / 2, b = a + speed * seconds, c = b + speed * down / 2;
        const run = motor = rotor.animate([{ ...at(0), easing: 'cubic-bezier(.33,0,.67,.33)' }, { ...at(a), offset: up / total }, { ...at(b), offset: (up + seconds) / total, easing: 'cubic-bezier(.33,.67,.67,1)' }, at(c)], { duration: total * 1000 });
        rotor.style.transform = at(c).transform;
        run.onfinish = () => { if (motor === run) motor = null; };
      }

      // ---- the arm: the same triangle of bearing, centre and tip as the player's (core.js, createArm)
      const outer = 0.455 * 0.956, inner = 0.455 * 0.399, bearing = Math.hypot(0.4, 0.4), reach = 208 * 0.003, deg = 180 / Math.PI;
      const angleAt = (r) => 45 - deg * Math.acos((bearing ** 2 + reach ** 2 - r ** 2) / (2 * bearing * reach));
      const radiusAt = (a) => Math.sqrt(bearing ** 2 + reach ** 2 - 2 * bearing * reach * Math.cos((45 - a) / deg));
      const REST = -6, START = angleAt(outer), END = angleAt(inner);
      let swing = REST, held = null;
      const setArm = (a) => { swing = a; arm.style.transform = `rotate(${a.toFixed(2)}deg)`; };
      const pointer = (e) => { const r = obj.getBoundingClientRect(); return Math.atan2(r.left + 0.9 * r.width - e.clientX, e.clientY - r.top - 0.1 * r.height) * deg; };
      arm.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || held) return;
        e.preventDefault();
        try { arm.setPointerCapture(e.pointerId); } catch {}
        held = { id: e.pointerId, off: swing - pointer(e), moved: false, x: e.clientX, y: e.clientY };
        arm.classList.add('held');
        sheet.classList.add('seeking');
      });
      arm.addEventListener('pointermove', (e) => {
        if (held?.id !== e.pointerId) return;
        if (Math.hypot(e.clientX - held.x, e.clientY - held.y) > 4) held.moved = true;
        const a = pointer(e) + held.off;
        setArm(between(a + 360 * Math.round((swing - a) / 360), REST, END));
        if (page() === 'look') songAt((outer - radiusAt(swing)) / (outer - inner));
      });
      const release = (e) => {
        if (held?.id !== e.pointerId) return;
        const { moved } = held;
        held = null;
        arm.classList.remove('held');
        sheet.classList.remove('seeking');
        if (page() === 'needle' && !dropped) return !moved || swing > START - 4 ? drop(moved ? swing : START) : setArm(REST);
        if (swing < START) setArm(START);
        if (page() === 'look') spin(2);
      };
      arm.addEventListener('pointerup', release);
      arm.addEventListener('pointercancel', release);

      function drop(at = START) {
        if (dropped || closing) return;
        dropped = true;
        const far = Math.abs(swing - Math.max(START, at)) > 2;
        setArm(Math.max(START, at));
        arm.classList.add('down');
        for (const [name, value] of [['tabindex', '-1'], ['aria-hidden', 'true']]) arm.setAttribute(name, value);
        later(far && !reduced() ? 430 : 60, () => {
          sheet.classList.remove('dark');
          sheet.classList.add('lit');
          reached = Math.max(1, reached);
          spin(9);
          mark('needle');
          if (reduced()) light(lit); else sweep();
        });
      }

      // ---- the line the song moves along, under the lyrics and under the Vinyl arm
      const songAt = (f) => {
        f = between(f, 0, 1);
        const total = duration() || 204000;
        one('.ob-song i').style.transform = `scaleX(${f})`;
        one('.ob-song span').textContent = `${clock(total * f)} / ${clock(total)}`;
      };

      // ---- three looks, by flipping what is in front of you
      const LOOKS = ['cover', 'canvas', 'vinyl'];
      let filmFor = '', turning = null;
      const stopFilm = () => { filmFor = ''; video.onended = null; releaseCanvas(video); obj.classList.remove('has-film'); };
      function film() {
        const uri = item()?.uri;
        if (closing || page() !== 'look' || obj.dataset.look !== 'canvas' || reduced() || !uri) return stopFilm();
        if (filmFor === uri) return;
        stopFilm();
        filmFor = uri;
        songVideo(uri).then((id) => {
          if (filmFor !== uri || !id) return;
          let plays = 0;
          video.onended = () => { if (++plays < 2) video.play().catch(() => {}); };
          playCanvas(video, id, (ok) => {
            if (!ok || filmFor !== uri) return;
            video.loop = false;
            video.play().catch(() => {});
            obj.classList.add('has-film');
          });
        }).catch(() => {});
      }
      function showLook(look = npLook()) {
        obj.dataset.look = page() === 'look' ? look : 'vinyl';
        for (const b of all('.ob-choices button')) {
          const on = b.dataset.v === look;
          b.setAttribute('aria-checked', String(on));
          b.tabIndex = on ? 0 : -1;
        }
        if (page() === 'look') {
          one('.ob-song').classList.toggle('on', look === 'vinyl');
          if (done.has('look')) say(...{ cover: ['The artwork, just as it was made.', 'Your full-screen player will open like this.'], canvas: ['The song’s own moving picture.', 'When it has one. Otherwise, the artwork.'], vinyl: ['Needle and all.', 'Drag the arm to move through the song.'] }[look]);
        }
        film();
      }
      // Turn away, change while edge-on, turn back in. `from` is how far a drag has already turned it.
      function flip(look, way = 1, from = 0) {
        if (turning) { turning.cancel(); turning = null; }
        setLook(look);
        done.add('look');
        ready();
        turner.style.transform = '';
        if (reduced()) return showLook(look);
        const at = (a) => ({ transform: `perspective(1800px) rotateY(${a}deg)` });
        turning = turner.animate([at(from), at(90 * way)], { duration: 260 * (1 - Math.min(0.8, Math.abs(from) / 90)), easing: 'cubic-bezier(.4,0,.9,.6)', fill: 'forwards' });
        turning.onfinish = () => {
          showLook(look);
          turning.cancel();
          turning = turner.animate([at(-90 * way), at(8 * way), at(0)], { duration: 620, easing: 'cubic-bezier(.2,.8,.3,1)' });
          turning.onfinish = () => { turning = null; };
          if (look === 'vinyl') spin(4);
        };
      }
      const nextLook = (way) => LOOKS[(LOOKS.indexOf(npLook()) + way + 3) % 3];
      let flipping = null;
      turner.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || page() !== 'look' && !(page() === 'needle' && !dropped)) return;
        e.preventDefault();
        if (page() === 'needle') return drop();
        try { turner.setPointerCapture(e.pointerId); } catch {}
        flipping = { id: e.pointerId, x: e.clientX, by: 0 };
        turning?.cancel();
        turning = null;
      });
      turner.addEventListener('pointermove', (e) => {
        if (flipping?.id !== e.pointerId) return;
        flipping.by = between((e.clientX - flipping.x) / unit * 200, -88, 88);
        turner.style.transform = `perspective(1800px) rotateY(${flipping.by.toFixed(1)}deg)`;
      });
      const unhand = (e) => {
        if (flipping?.id !== e.pointerId) return;
        const { by } = flipping;
        flipping = null;
        if (e.type === 'pointercancel' || (Math.abs(by) > 3 && Math.abs(by) < 24)) {
          turner.style.transform = '';
          if (!reduced()) turning = turner.animate([{ transform: `perspective(1800px) rotateY(${by}deg)` }, { transform: 'perspective(1800px) rotateY(0deg)' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1.04)' });
          return;
        }
        const way = by < 0 ? -1 : 1;
        flip(nextLook(way), way, by);
      };
      turner.addEventListener('pointerup', unhand);
      turner.addEventListener('pointercancel', unhand);

      // ---- lyrics: the demonstration sings from any line that is clicked
      const lyricBox = one('.ob-lyrics');
      function sing(from) {
        lyricBox.classList.remove('singing');
        void lyricBox.offsetWidth;
        lyricBox.style.setProperty('--from', `${from * LINE_SECONDS}s`);
        lyricBox.classList.add('singing');
        songAt([0.12, 0.31, 0.52, 0.74][from]);
      }
      const lyric = (b) => { sing(+b.dataset.line); b.animate?.(reduced() ? [] : [{ transform: 'scale(1.025)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.04)' }); mark('lyrics'); spin(3); };

      // ---- the Dial: the same ring as Home's (home.js, put), round the record lying down
      let at = 0, turns = 0, speed = 0, frame = 0, last = 0, drag = null, ringWidth = 1;
      const front = () => ((turns % songs.length) + songs.length) % songs.length;
      function put() {
        const n = ring.children.length || 1, r = ringWidth * 0.46;
        [...ring.children].forEach((c, i) => {
          const a = ((i - at) / n) * Math.PI * 2, z = Math.cos(a), near = (z + 1) / 2;
          c.style.transform = `translate(${(Math.sin(a) * r).toFixed(1)}px, ${(z * r * 0.2).toFixed(1)}px) scale(${(0.4 + 0.6 * near ** 1.7).toFixed(3)})`;
          const layer = String(z > -0.15 ? 20 + Math.round(z * 50) : 1 + Math.round((z + 1) * 8));
          if (c.style.zIndex !== layer) c.style.zIndex = layer;
        });
      }
      function chase(now) {
        const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
        last = now;
        speed += ((turns - at) * 120 - speed * 19) * dt;
        at += speed * dt;
        if (Math.abs(turns - at) + Math.abs(speed) < 0.002) { frame = 0; speed = 0; at = turns; return put(); }
        put();
        frame = requestAnimationFrame(chase);
      }
      const settleRing = () => {
        if (reduced()) { at = turns; return put(); }
        if (!frame) { last = performance.now(); frame = requestAnimationFrame(chase); }
      };
      function faced(user = true) {
        const song = songs[front()];
        if (!song) return;
        one('.ob-cap b').textContent = song.name || 'Your music';
        one('.ob-cap span').textContent = song.by;
        ring.setAttribute('aria-valuenow', String(front() + 1));
        ring.setAttribute('aria-valuetext', [song.name, song.by].filter(Boolean).join(', ') || `Cover ${front() + 1}`);
        setArt(one('.tn-rotor img'), song.art);
        light(song.art, 110);
        if (user) mark('dial');
      }
      const turnBy = (d) => { turns += d; faced(); settleRing(); };
      ring.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        try { ring.setPointerCapture(e.pointerId); } catch {}
        drag = { id: e.pointerId, x: e.clientX, from: at, moved: false, on: e.target.closest('.ob-cover') };
      });
      ring.addEventListener('pointermove', (e) => {
        if (drag?.id !== e.pointerId) return;
        const by = e.clientX - drag.x;
        if (!drag.moved && Math.abs(by) < 5) return;
        if (!drag.moved) { drag.moved = true; cancelAnimationFrame(frame); frame = 0; speed = 0; }
        at = drag.from - by / (ringWidth * 0.19);
        put();
        if (Math.round(at) !== turns) { turns = Math.round(at); faced(); }
      });
      const dropRing = (e) => {
        if (drag?.id !== e.pointerId) return;
        const { moved, on } = drag;
        drag = null;
        if (!moved && on) {
          let d = [...ring.children].indexOf(on) - front();
          const n = songs.length;
          if (d > n / 2) d -= n; else if (d < -n / 2) d += n;
          if (d) turnBy(d);
        }
        settleRing();
      };
      ring.addEventListener('pointerup', dropRing);
      ring.addEventListener('pointercancel', dropRing);
      let wheeled = 0;
      ring.addEventListener('wheel', (e) => {
        e.preventDefault();
        wheeled += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        while (Math.abs(wheeled) >= 60) { turnBy(Math.sign(wheeled)); wheeled -= Math.sign(wheeled) * 60; }
      }, { passive: false });

      // ---- a playlist as one strip: heights stand for how often an artist turns up, widths for how long the song is
      const bars = all('.ob-strip i');
      bars.forEach((bar, i) => { bar.style.flexGrow = 3 + ((i * 5) % 7); bar.style.setProperty('--h', `${34 + ((i * 37) % 11) * 6}%`); });
      const songOf = (i) => songs[Math.floor(i / 3) % songs.length]; // a few in a row from each, as playlists are
      let along = -1, pressed = false;
      function point(i, user = true) {
        i = between(i, 0, bars.length - 1);
        if (i === along) return;
        along = i;
        bars.forEach((bar, n) => bar.classList.toggle('on', n <= i));
        const box = strip.getBoundingClientRect(), b = bars[i].getBoundingClientRect(), x = b.left - box.left + b.width / 2, song = songOf(i);
        one('.ob-at').style.transform = `translateX(${x.toFixed(1)}px)`;
        strip.setAttribute('aria-valuenow', String(i + 1));
        if (!song) return;
        setArt(lift.querySelector('img'), song.art);
        lift.querySelector('b').textContent = song.name || 'Your music';
        lift.querySelector('span').textContent = [song.by, `Song ${i + 1} of ${bars.length}`].filter(Boolean).join(' · ');
        // over its bar, and never past the window's edge however long the name is
        lift.style.transform = `translateX(${between(x - 34, 0, Math.min(box.width, innerWidth - box.left - 24) - lift.offsetWidth).toFixed(1)}px)`;
        strip.setAttribute('aria-valuetext', [song.name, song.by].filter(Boolean).join(', ') || `Song ${i + 1}`);
        if (user) light(song.art, 90);
      }
      const barAt = (e) => { const x = e.clientX; let found = bars.length - 1; for (let i = 0; i < bars.length; i++) if (bars[i].getBoundingClientRect().right >= x) { found = i; break; } return found; };
      function land() {
        const head = one('.ob-at');
        if (!reduced()) head.animate([{ scale: '1 1.12' }, { scale: '1 .96' }, { scale: '1 1' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.04)' });
        mark('run');
      }
      strip.addEventListener('pointerdown', (e) => { if (e.button) return; pressed = true; try { strip.setPointerCapture(e.pointerId); } catch {} point(barAt(e)); });
      strip.addEventListener('pointermove', (e) => point(barAt(e), pressed));
      strip.addEventListener('pointerup', () => { if (pressed) { pressed = false; light(songOf(along)?.art); land(); } });
      strip.addEventListener('pointercancel', () => { pressed = false; });

      // ---- the two DJs
      let skips = 0, dj = 'tess', deck = [];
      function deal() {
        deck.forEach((img, i) => { img.dataset.n = i; });
        const cover = deck[0]?.getAttribute('src') || '';
        light(cover, 60);
        setArt(one('.tn-rotor img'), cover);
        one('.ob-djbar p').textContent = dj === 'spotify' ? 'A voice, then the next song' : WHY[Math.min(skips, 3)];
      }
      function setDj(which, user) {
        dj = which;
        crate.dataset.dj = which;
        one('.ob-dj-skip').disabled = which === 'spotify';
        for (const b of all('.ob-versus button')) { const on = b.dataset.dj === which; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
        if (user) { mark('dj'); say(...(which === 'spotify' ? ['Spotify’s DJ talks to you.', 'A voice between songs, choosing for you.'] : [words.dj.title, 'It lets the music do the talking.'])); }
        deal();
      }
      // how far apart two covers' lead colours are, so that a change of direction can be seen
      const hue = new Map();
      function skipSong() {
        if (dj !== 'tess') return;
        skips++;
        const gone = deck.shift();
        gone.dataset.n = 'gone';
        if (skips === 2) {
          const from = hue.get(gone.getAttribute('src')) ?? 0, gap = (s) => { const d = Math.abs((hue.get(s.art) ?? from) - from); return Math.min(d, 360 - d); };
          const far = [...songs].filter((s) => s.art !== gone.getAttribute('src')).sort((a, b) => gap(b) - gap(a));
          deck.forEach((img, i) => { if (far.length) setArt(img, far[i % far.length].art); });
          mark('dj');
          say('It heard you.', 'Two skips in a row, and it goes another way.');
        }
        deal();
        later(420, () => {
          gone.dataset.n = 'back';
          setArt(gone, songs[(skips + 4) % (songs.length || 1)]?.art);
          deck.push(gone);
          void gone.offsetWidth;
          gone.dataset.n = deck.length - 1;
        });
        spin(3);
      }
      one('.ob-dj-skip').onclick = () => { if (deck.length > 3) skipSong(); };

      // ---- the little player goes wherever it is put
      let put_ = null, mx = 0, my = 0;
      const place = (x, y) => {
        const w = mini.offsetWidth, h = mini.offsetHeight, home = mini.offsetParent.getBoundingClientRect(), l = home.left + mini.offsetLeft, t = home.top + mini.offsetTop;
        mx = between(x, 12 - l, innerWidth - w - 12 - l); my = between(y, 12 - t, innerHeight - h - 12 - t);
        mini.style.transform = `translate(${mx.toFixed(1)}px, ${my.toFixed(1)}px)`;
      };
      mini.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); mini.focus(); try { mini.setPointerCapture(e.pointerId); } catch {} put_ = { id: e.pointerId, x: e.clientX - mx, y: e.clientY - my, vx: 0, vy: 0, t: e.timeStamp }; mini.classList.add('held'); });
      mini.addEventListener('pointermove', (e) => {
        if (put_?.id !== e.pointerId) return;
        const dt = Math.max(1, e.timeStamp - put_.t), x = e.clientX - put_.x, y = e.clientY - put_.y;
        put_.vx = (x - mx) / dt; put_.vy = (y - my) / dt; put_.t = e.timeStamp;
        place(x, y);
      });
      const putDown = (e) => {
        if (put_?.id !== e.pointerId) return;
        const { vx, vy, t } = put_;
        put_ = null;
        mini.classList.remove('held');
        if (e.timeStamp - t < 60) place(mx + between(vx, -2.5, 2.5) * 110, my + between(vy, -2.5, 2.5) * 110);
        mark('mini');
      };
      mini.addEventListener('pointerup', putDown);
      mini.addEventListener('pointercancel', putDown);

      // ---- the switches, on a small window that answers them
      const app = one('.ob-app');
      const showSwitches = () => { if (app) for (const key of ['circadian', 'artistVideo', 'sideLyrics']) app.toggleAttribute('data-' + key.toLowerCase(), !!settings[key]); };

      // ---- the covers, whenever the song changes
      function paint() {
        stale = false;
        songs = songsNearby();
        const lead = songs[0]?.art || '';
        for (const img of all('.ob-art')) setArt(img, lead);
        one('.ob-name').textContent = songs[0]?.name || 'Your music';
        one('.ob-by').textContent = songs[0]?.by || 'Tess Mini';
        const artist = one('.ob-page b');
        if (artist) artist.textContent = songs[0]?.by || 'Your music';
        if (!songs.length) songs = [{ art: '', name: '', by: '' }];
        // a ring wants seven covers at least; with fewer they come round again
        const round = [...songs];
        while (round.length < 7) round.push(songs[round.length % songs.length]);
        songs = round;
        ring.replaceChildren(...songs.map((song) => { const c = el('<span class="ob-cover"><img alt="" draggable="false"></span>'); setArt(c.firstChild, song.art); return c; }));
        ring.setAttribute('aria-valuemax', String(songs.length));
        all('.ob-lib img').forEach((img, i) => setArt(img, songs[(i + 1) % songs.length].art));
        turns = at = 0;
        put();
        deck = all('.ob-crate img');
        deck.forEach((img, i) => { delete img.dataset.n; setArt(img, songs[i % songs.length].art); });
        skips = 0;
        const dealt = songs;
        Promise.all(songs.map((song) => loadArt(song.art))).then((images) => {
          if (closing || songs !== dealt) return;
          songs.forEach((song, i) => { if (song.art && !images[i]) lost.add(song.art); });
          if (songs.some((song) => lost.has(song.art))) {
            // not under a hand that is turning them: then the next screen does it
            if (['dial', 'run', 'dj'].includes(page())) stale = true; else return paint();
          }
          images.forEach((img, i) => { const [, h] = paletteOf(img).accent.match(/hsl\((\d+)/) || []; if (h) hue.set(songs[i].art, +h); songs[i].ink = `rgb(${inkOf(img).join(' ')})`; });
          bars.forEach((bar, i) => { bar.style.background = songOf(i).ink; });
        });
        enter(true);
      }

      // ---- moving between screens
      const say = (title, text) => {
        const h1 = one('.ob-words h1');
        if (h1.textContent === title) return;
        const copy = one('.ob-copy'), fresh = copy.cloneNode(false);
        fresh.innerHTML = '<h1></h1><p class="ob-text"></p>';
        fresh.firstChild.textContent = title;
        fresh.lastChild.innerHTML = text;
        copy.replaceWith(fresh); // a new node, so its entrance runs again
        one('.ob-say').textContent = title + ' ' + fresh.lastChild.textContent;
      };
      const ready = () => sheet.classList.add('ready');
      // the thing to do on this screen has been done
      function mark(name) {
        if (name !== page()) return;
        ready();
        if (done.has(name)) return;
        done.add(name);
        buttons();
        const then = words[name].done;
        if (then) say(...then);
      }
      function buttons() {
        const end = page() === 'done', waiting = page() === 'needle' && !dropped;
        one('.ob-next').textContent = waiting ? 'Drop it for me' : end ? (fresh ? 'Start listening' : 'Done') : 'Continue';
        one('.ob-back').hidden = step === 0;
        one('.ob-skip').hidden = end;
        if (quiet) one('.ob-never').hidden = end;
      }
      // what a screen needs when it comes on, and again when the song changes under it
      function enter(repaint) {
        const name = page();
        const lead = songs[0]?.art || '';
        if (name !== 'dial' && name !== 'dj') setArt(one('.tn-rotor img'), lead);
        if (name === 'dial') faced(false);
        else if (name === 'run') { along = -1; point(11, false); light(lead); }
        else if (name === 'dj') { setDj(dj, false); }
        else light(lead);
        if (name === 'lyrics' && !repaint) sing(0);
        showLook();
      }
      function show(to) {
        step = between(to, 0, names.length - 1);
        if (step) reached = Math.max(reached, step + 1);
        const name = page(), w = words[name];
        sheet.dataset.page = name;
        for (const scene of all('.ob-scene')) { const on = scene.dataset.page === name; scene.classList.toggle('on', on); scene.inert = !on; }
        all('.ob-line i').forEach((dot, i) => { dot.className = i < step ? 'past' : i === step ? 'on' : ''; });
        sheet.classList.toggle('ready', done.has(name) || name === 'done');
        one('.ob-under').innerHTML = w.under || '';
        say(...(done.has(name) && w.done ? w.done : [w.title, w.text]));
        for (const b of all('.ob-choices button')) b.onclick = () => flip(b.dataset.v, LOOKS.indexOf(b.dataset.v) < LOOKS.indexOf(npLook()) ? -1 : 1);
        for (const b of all('.ob-versus button')) b.onclick = () => setDj(b.dataset.dj, true);
        for (const input of all('input[data-key]')) { input.checked = !!settings[input.dataset.key]; input.onchange = () => { settings[input.dataset.key] = input.checked; showSwitches(); mark('window'); }; }
        const other = one('.ob-flipside');
        if (other) other.onclick = toSideB;
        one('.ob-song').classList.toggle('on', name === 'lyrics');
        if (name !== 'needle' && !dropped) { dropped = true; done.add('needle'); setArm(START); sheet.classList.remove('dark'); sheet.classList.add('lit'); arm.setAttribute('tabindex', '-1'); arm.setAttribute('aria-hidden', 'true'); }
        if (name === 'look') { setArm(angleAt(outer - (outer - inner) * 0.36)); songAt(0.36); }
        if (name === 'needle' && dropped) setArm(START);
        if (name === 'done') { setArm(angleAt(inner)); spin(5); }
        if (name === 'window') showSwitches();
        measure();
        ringWidth = ring.offsetWidth || 1;
        buttons();
        if (stale) paint();
        enter(false);
      }
      const forward = () => { if (page() === 'needle' && !dropped) return drop(); if (step < names.length - 1) show(step + 1); else finish(); };

      // ---- keys: caught at the window, so Spotify's own shortcuts never fire under the tour
      const controls = () => all('button, input, [tabindex="0"]').filter((n) => !n.hidden && !n.disabled && n.tabIndex >= 0 && !n.closest('[inert]') && n.checkVisibility({ visibilityProperty: true }));
      const NUDGE = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      function onKey(e) {
        if (!['Escape', 'Tab', 'Enter', ' '].includes(e.key) && !NUDGE[e.key]) { if (!e.metaKey && !e.ctrlKey) e.stopPropagation(); return; }
        const focus = document.activeElement, inside = sheet.contains(focus);
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); return finish(); }
        if (e.key === 'Tab') {
          e.preventDefault();
          const order = controls(), i = order.indexOf(focus);
          return order[i < 0 ? (e.shiftKey ? order.length - 1 : 0) : (i + (e.shiftKey ? order.length - 1 : 1)) % order.length]?.focus();
        }
        if (e.key === 'Enter' || e.key === ' ') {
          if (inside && focus === arm) { e.preventDefault(); return drop(); }
          if (inside && focus === strip) { e.preventDefault(); return land(); }
          if (inside && focus === mini) { e.preventDefault(); return; }
          if (inside && focus.matches('button, input')) { if (e.key === 'Enter' && focus.matches('input')) { e.preventDefault(); focus.click(); } return; }
          e.preventDefault();
          if (e.key === 'Enter') forward();
          return;
        }
        const [dx, dy] = NUDGE[e.key];
        e.preventDefault();
        if (inside && focus === arm) return drop();
        if (inside && focus === ring) return turnBy(dx + dy);
        if (inside && focus === strip) { point(along + (dx || -dy)); return mark('run'); }
        if (inside && focus === mini) { place(mx + dx * 48, my + dy * 48); return mark('mini'); }
        if (inside && focus.matches('[role="radio"]')) {
          const radios = [...focus.parentElement.querySelectorAll('[role="radio"]')], next = radios[(radios.indexOf(focus) + dx + dy + radios.length) % radios.length];
          next.click();
          return next.focus();
        }
        if (dx) { if (dx > 0) forward(); else show(step - 1); one('.ob-words').focus({ preventScroll: true }); }
      }
      const onResize = () => { measure(); light(lit, 200); ringWidth = ring.offsetWidth || 1; put(); if (page() === 'run') { const i = along; along = -1; point(i, false); } if (page() === 'mini') place(mx, my); };
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', onResize);
      P.addEventListener('songchange', paint);
      const previous = document.activeElement;

      function finish(unloading = false, after) {
        if (closing) return;
        closing = true;
        endA = null;
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
        P.removeEventListener('songchange', paint);
        for (const t of timers) clearTimeout(t);
        cancelAnimationFrame(frame);
        cancelAnimationFrame(sweeping);
        stopFilm();
        pressing?.dispose();
        motor?.cancel();
        if (unloading === true) return sheet.remove();
        saved();
        try {
          // a new listener has just seen everything; What's New must not greet them straight after
          if (fresh) localStorage.setItem('tess:onboarded', '1');
          localStorage.setItem('tess:seen-release', news.id);
        } catch {}
        sheet.classList.add('bye');
        // Tess can be unloaded while the sheet fades: then nothing may follow, least of all side B with its hold on the keys
        const leaving = setTimeout(() => { endA = null; sheet.remove(); after?.(); }, reduced() ? 0 : 380);
        endA = (gone) => { if (gone === true) { endA = null; clearTimeout(leaving); sheet.remove(); } };
        if (!after && previous?.isConnected && previous !== document.body) { try { previous.focus({ preventScroll: true }); } catch {} }
      }
      endA = finish;
      function toSideB() {
        if (sheet.classList.contains('over') || closing) return;
        sheet.classList.add('over');
        setArm(REST);
        later(reduced() ? 0 : 1050, () => finish(false, sideB));
      }
      lyricBox.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) lyric(b); });
      one('.ob-next').onclick = forward;
      one('.ob-back').onclick = () => { show(step - 1); if (one('.ob-back').hidden) one('.ob-next').focus(); };
      one('.ob-skip').onclick = () => finish();
      if (quiet) one('.ob-never').onclick = () => { never(); finish(); };
      sheet.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });

      setArm(REST);
      paint();
      show(0);
      press();
      one('.ob-words').focus({ preventScroll: true });
    }

    // ---------------------------------------------------------------- side B
    // One real control at a time, lit where it is. Clear panes cover everything else. A step that says "try it" opens
    // the pane over its own control and lets through only the presses it names, so nothing here can play a song.
    // A step whose control is not on the page is passed over, and whatever was opened is put back.
    function sideB() {
      if (endA || endB || document.getElementById('tess-guide') || document.getElementById('tess-welcome')) return;
      const startRoute = route();
      const home = () => { if (route() !== '/') go('/'); };
      const hideButton = () => [...document.querySelectorAll('[data-testid="home-page"] .th-hide')].find((n) => n.offsetParent);
      const POINT = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'wheel'];
      const steps = [
        { id: 'dial', go: home, at: '#tess-dial', title: 'The Dial', text: 'Twelve picks around a record. Drag it round.', live: '.td-wheel', let: POINT,
          seen: () => document.querySelector('#tess-dial .td-cover.on')?.dataset.uri, show: () => document.getElementById('tess-dial')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })), yes: 'Press Play when one fits. Or click the front cover to look inside.' },
        { id: 'dj', go: home, at: '#tess-dj', title: 'Tess DJ', text: 'Press Start when you want a set from your own listening. Still in development.' },
        { id: 'otd', go: home, at: '#tess-otd', title: 'On this day', text: 'Songs you saved around today’s date, in earlier years.' },
        { id: 'hide', go: home, at: () => { const b = hideButton(), row = b?.closest('[data-encore-id="listRow"]') || b?.parentElement; return row?.querySelector('h2') || row; }, peek: () => hideButton(), title: 'Not for you?', text: 'Point at any row on Home and press Hide. Show hidden, at the top, brings it back.' },
        { id: 'library', at: '#tess-timeline', title: 'Your library, by time', text: 'What you played last comes first. Search it, or press Show to choose what’s in it.' },
        { id: 'week', at: '#tess-timeline .tw-week', title: 'Your week, on a record', text: 'What you listened to on this Mac. Click it to go through it day by day.' },
        { id: 'menu', at: '#tess-timeline .tt-item', title: 'Right-click anything', text: 'Try it here.', live: '#tess-timeline .tt-item', catch: 'contextmenu', yes: 'That opens its menu: play, queue, save, share. It works on the Dial and in search too.' },
        { id: 'search', at: '#global-nav-bar form[role="search"]', title: 'Search from anywhere', text: 'Press <kbd>⌘</kbd> <kbd>K</kbd>. Go on.', key: 'k', yes: 'It works on every page.' },
        { id: 'bar', at: '#tess-bar', title: 'The bar', text: 'Everything about the song. Drag its top edge to move through it.' },
        { id: 'mini', at: '#tess-bar .tb-mini, #tess-bar .tb-more', title: 'The little player', text: 'It floats over your other apps. It opens from here.' },
        { id: 'open', at: '#tess-bar .tb-art', title: 'Now the good part', text: 'Click the cover.', live: '#tess-bar .tb-art', let: ['click'], show: () => { opened = true; openNP('none'); }, seen: () => !!document.querySelector('#tess-np.open'), on: true },
        { id: 'full', full: 'none', at: '#tess-np .tn-look', title: 'Artwork, Video or Vinyl', text: 'Change it whenever you like. Try one.', live: '#tess-np .tn-look button', let: ['click'],
          seen: () => npLook(), show: () => { const all = [...document.querySelectorAll('#tess-np .tn-look button')]; all[(all.findIndex((b) => b.dataset.look === npLook()) + 1) % all.length]?.click(); }, yes: 'It stays the way you leave it.' },
        { id: 'lyrics', full: 'lyrics', at: '#tess-np .tn-lyrics', title: 'Lyrics', text: 'They follow the song. Click a line to jump to it.' },
        { id: 'queue', full: 'queue', at: '#tess-np .tn-flow', title: 'What’s next', text: 'The queue, as covers. Scroll back to see what has played.', live: '#tess-np .tn-flow', let: ['wheel'] },
        { id: 'end', go: home, at: '#global-nav-bar form[role="search"]', title: 'That’s the whole record', text: 'Forgot something? Press <kbd>⌘</kbd> <kbd>K</kbd> and type “tess”. Both sides are there.' },
      ];
      const layer = mount(el(`
        <div id="tess-guide" role="dialog" aria-modal="true" aria-labelledby="tg-title" aria-describedby="tg-text">
          <i class="tg-spot" aria-hidden="true"></i>${'<i class="tg-pane" aria-hidden="true"></i>'.repeat(5)}
          <div class="tg-card" hidden>
            <h2 id="tg-title"></h2><p id="tg-text"></p>
            <span class="tg-line" aria-hidden="true"><i></i></span>
            <footer><button type="button" class="tg-skip">Leave</button><button type="button" class="tg-show">Show me</button><button type="button" class="tg-back">Back</button><button type="button" class="tg-next">Next</button></footer>
          </div>
        </div>`));
      const spot = layer.querySelector('.tg-spot'), card = layer.querySelector('.tg-card'), panes = [...layer.querySelectorAll('.tg-pane')];
      const btn = (name) => layer.querySelector('.tg-' + name);
      const passed = new Set(); // steps with nothing to show
      let step = 0, turn = 0, target = null, peeked = null, opened = false, before, tried = false, checkFrame = 0;
      const now = () => steps[step];
      const seen = (sel) => (typeof sel === 'function' ? [sel()] : [...document.querySelectorAll(sel)]).find((n) => {
        if (!n) return false;
        const r = n.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && n.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      });
      // below the control, else above, beside it, or in whichever corner hides least of it
      const place = () => {
        if (!target?.isConnected) return;
        const lit = [target, peeked].filter(Boolean).map((n) => n.getBoundingClientRect()), pad = 8, gap = 14;
        const left = Math.max(6, Math.min(...lit.map((r) => r.left)) - pad), top = Math.max(6, Math.min(...lit.map((r) => r.top)) - pad);
        const right = Math.min(innerWidth - 6, Math.max(...lit.map((r) => r.right)) + pad), bottom = Math.min(innerHeight - 6, Math.max(...lit.map((r) => r.bottom)) + pad);
        const box = (n, x, y, x2, y2) => Object.assign(n.style, { left: x + 'px', top: y + 'px', width: Math.max(0, x2 - x) + 'px', height: Math.max(0, y2 - y) + 'px' });
        box(spot, left, top, right, bottom);
        box(panes[0], 0, 0, innerWidth, top); box(panes[1], 0, bottom, innerWidth, innerHeight);
        box(panes[2], 0, top, left, bottom); box(panes[3], right, top, innerWidth, bottom); box(panes[4], left, top, right, bottom);
        const w = card.offsetWidth, h = card.offsetHeight;
        const x = (v) => between(v, 12, innerWidth - w - 12), y = (v) => between(v, 12, innerHeight - h - 12);
        const mid = x((left + right - w) / 2);
        const hides = ([cx, cy]) => Math.max(0, Math.min(cx + w, right) - Math.max(cx, left)) * Math.max(0, Math.min(cy + h, bottom) - Math.max(cy, top));
        const [cx, cy] = [
          bottom + gap + h <= innerHeight - 12 && [mid, bottom + gap],
          top - gap - h >= 12 && [mid, top - gap - h],
          right + gap + w <= innerWidth - 12 && [right + gap, y(top)],
          left - gap - w >= 12 && [left - gap - w, y(top)],
        ].find(Boolean) || [[mid, y(1e4)], [x(1e4), y(1e4)], [x(0), y(1e4)], [x(1e4), y(0)], [x(0), y(0)]].reduce((a, b) => (hides(b) < hides(a) ? b : a));
        Object.assign(card.style, { left: cx + 'px', top: cy + 'px' });
      };
      const unpeek = () => { peeked?.classList.remove('tg-peek'); peeked = null; };
      function yes() {
        if (tried) return;
        tried = true;
        layer.classList.add('tried');
        btn('show').hidden = true;
        if (now().on) return show(step + 1);
        if (now().yes) card.querySelector('#tg-text').innerHTML = now().yes;
        place();
        btn('next').focus({ preventScroll: true });
      }
      // look at the control once the press it was given has been dealt with
      const check = () => { if (!now().seen || tried || checkFrame) return; checkFrame = requestAnimationFrame(() => { checkFrame = 0; if (endB && now().seen && now().seen() !== before) yes(); }); };
      const reach = (to, way) => { while (passed.has(to)) to += way; return to; };
      async function show(to, way = 1) {
        to = reach(to, way);
        if (to < 0) return; // nowhere to go: whatever is being shown or looked for carries on
        const mine = ++turn;
        if (to >= steps.length) return finish();
        step = to;
        const s = steps[step];
        target = null;
        unpeek();
        tried = false;
        layer.classList.remove('on', 'live', 'tried');
        if (opened && !s.full) { closeNP(); opened = false; }
        if (s.full) { opened = true; openNP(s.full); } else s.go?.();
        const found = await waitFor(() => (mine !== turn ? true : seen(s.at)), 1500);
        if (mine !== turn) return;
        if (!found) {
          passed.add(step);
          // everything before it has gone too: turn round, back to where Back was pressed
          return way < 0 && reach(step - 1, -1) < 0 ? show(step + 1) : show(step + way, way);
        }
        const first = found.getBoundingClientRect();
        if (first.bottom > innerHeight || first.top < 0) found.scrollIntoView({ block: first.height > innerHeight * 0.8 ? 'start' : 'center', behavior: 'instant' });
        // wait for it to stop moving (the player rising, a page settling), at most a second
        for (let n = 0, still = 0, was = ''; n < 60 && still < 4; n++) {
          await new Promise((r) => requestAnimationFrame(r));
          const r = found.getBoundingClientRect(), is = [r.left, r.top, r.width, r.height].map(Math.round).join();
          still = is === was ? still + 1 : 0;
          was = is;
        }
        if (mine !== turn) return;
        target = found;
        peeked = s.peek?.();
        peeked?.classList.add('tg-peek');
        before = s.seen?.();
        card.hidden = false;
        card.querySelector('h2').textContent = s.title;
        card.querySelector('#tg-text').innerHTML = s.text;
        layer.querySelector('.tg-line i').style.transform = `scaleX(${(step + 1) / steps.length})`;
        btn('back').hidden = reach(step - 1, -1) < 0;
        btn('show').hidden = !s.show && !s.catch && !s.key;
        btn('next').textContent = step === steps.length - 1 ? 'Done' : 'Next';
        layer.dataset.step = s.id;
        layer.classList.toggle('live', !!s.live);
        place();
        layer.classList.add('on');
        btn('next').focus({ preventScroll: true });
      }
      // Everything that reaches the page while side B is up comes through here first.
      const EVENTS = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel', 'touchstart', 'touchend', 'dragstart'];
      function gate(e) {
        if (!(e.target instanceof Element) || card.contains(e.target)) return;
        const s = now(), inside = layer.classList.contains('live') && target?.isConnected && s.live && e.target.closest(s.live);
        if (inside && s.catch === e.type) { e.preventDefault(); e.stopImmediatePropagation(); return yes(); }
        // letting go outside the control still ends a drag begun on it
        const letting = s.let?.includes(e.type) && (inside || /^(pointer|mouse)(up|move)$/.test(e.type));
        if (letting) return void check();
        if (e.type === 'wheel' || e.type === 'click' || e.type === 'auxclick' || e.type === 'contextmenu' || e.type === 'dragstart') e.preventDefault();
        e.stopImmediatePropagation();
      }
      const onKey = (e) => {
        if (!e.isTrusted) return; // Show me turns the Dial with a key of its own
        const s = now();
        // nothing typed reaches Spotify: Space must not play, arrows must not skip
        e.stopImmediatePropagation();
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (s.key === 'k' && target) yes(); return; }
        if (e.metaKey || e.ctrlKey) return;
        const focus = document.activeElement;
        if ((e.key === 'Enter' || e.key === ' ') && layer.contains(focus) && focus.matches('button')) return;
        e.preventDefault();
        if (e.key === 'Escape') finish();
        else if (e.key === 'Enter' || e.key === 'ArrowRight') show(step + 1);
        else if (e.key === 'ArrowLeft') show(step - 1, -1);
        else if (e.key === 'Tab') {
          const order = [...card.querySelectorAll('button')].filter((n) => !n.hidden), i = order.indexOf(focus);
          order[(i < 0 ? 0 : i + (e.shiftKey ? order.length - 1 : 1)) % order.length]?.focus();
        }
      };
      const previous = document.activeElement;
      const finish = (unloading = false) => {
        if (endB !== finish) return;
        endB = null;
        turn++;
        cancelAnimationFrame(checkFrame);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', place);
        for (const name of EVENTS) window.removeEventListener(name, gate, true);
        layer.remove();
        unpeek();
        if (unloading === true) return;
        if (opened || document.querySelector('#tess-np.open')) closeNP();
        if (route() !== startRoute) go(startRoute || '/');
        if (previous?.isConnected && previous !== document.body) { try { previous.focus({ preventScroll: true }); } catch {} }
      };
      endB = finish;
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', place);
      for (const name of EVENTS) window.addEventListener(name, gate, { capture: true, passive: false });
      btn('next').onclick = () => show(step + 1);
      btn('back').onclick = () => show(step - 1, -1);
      btn('skip').onclick = () => finish();
      btn('show').onclick = () => { const s = now(); s.show?.(); if (s.seen) { check(); later_(check); } else yes(); };
      // the Dial and the player answer over a few frames
      const later_ = (fn) => requestAnimationFrame(() => requestAnimationFrame(() => { if (endB) fn(); }));
      show(0);
    }

    return { sideA, sideB };
  }

  window.TessTour = { create };
})();
