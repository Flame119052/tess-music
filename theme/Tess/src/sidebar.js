// The library starts after first paint. Keep one playback clock for every
// surface, even while the sidebar is collapsed or the window is hidden.
window.TessSidebar = (() => {
  'use strict';

  function connect({ listen, onEmitter, onDispose, stale, safe, within, switched }) {
    let owner, service, generation = 0;
    function leave() {
      if (!owner) return;
      if (window.__tessListening === owner) delete window.__tessListening;
      owner.store.dispose();
      owner = null;
    }
    async function check() {
      if (stale()) return;
      const ticket = ++generation;
      const api = safe(() => Spicetify.Platform.UserAPI);
      if (api && service !== api) {
        service = api;
        onEmitter(safe(() => api.getEvents?.() || api._events), ['update', 'user_changed', 'logout'], check);
      }
      let user;
      try { user = api ? await within(4000, api.getUser()) : null; }
      catch { return; }
      if (ticket !== generation || stale()) return;
      const account = user?.username || user?.id || user?.uri?.match(/^spotify:user:(.+)$/)?.[1];
      if (account && owner?.account === account) return;
      if (owner) {
        leave();
        switched();
      }
      if (account) {
        const store = window.TessListening.create({ account });
        owner = window.__tessListening = { store, account };
        window.TessListening.track(store, Spicetify);
      }
      window.dispatchEvent(new Event('tess:listening-ready'));
    }
    listen(window, 'focus', check);
    listen(document, 'visibilitychange', () => { if (!document.hidden) check(); });
    listen(Spicetify.Player, 'songchange', check);
    onDispose(leave);
    check();
    return check;
  }

  function settings(section, el) {
    const action = el('<button class="tess-set-link">Erase my listening record</button>');
    const confirm = el(`<dialog class="tw-confirm" aria-labelledby="tw-question">
      <h3 id="tw-question">Erase my listening record?</h3>
      <p>This permanently removes all weeks for this account on this Mac. New listening will start a fresh record.</p>
      <form method="dialog"><button autofocus>Cancel</button><button value="erase">Erase</button></form>
    </dialog>`);
    const status = el('<span role="status"></span>');
    action.onclick = () => {
      const current = window.__tessListening;
      if (!current) { status.textContent = ' Sign in to manage your listening record.'; return; }
      confirm.returnValue = '';
      confirm.onclose = async () => {
        if (confirm.returnValue !== 'erase' || window.__tessListening !== current) return;
        action.disabled = true;
        let erased = false;
        try { erased = await current.store.erase(); } catch {}
        action.disabled = false;
        if (window.__tessListening === current) status.textContent = erased
          ? ' Listening record erased.' : ' Couldn’t erase the saved record. Try again.';
      };
      confirm.showModal();
    };
    section.append(action, status, confirm);
  }

  // Only keep the visible items and a little on either side. The spacers
  // preserve the full scroll range. A rename keeps the same focused node.
  function viewport(host, horizontal, update) {
    const axis = horizontal ? 'scrollLeft' : 'scrollTop';
    const dimension = horizontal ? 'width' : 'height';
    const pad = () => {
      const node = document.createElement('div');
      node.setAttribute('aria-hidden', 'true');
      node.style.flex = 'none';
      return node;
    };
    const before = pad(), after = pad();
    host.replaceChildren(before, after);
    let list = [], offsets = [0], nodes = new Map(), pos = 0, extent = horizontal ? 1440 : 960;
    let last = -1;
    function draw(force = false) {
      let lo = 0, hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid + 1] <= pos) lo = mid + 1;
        else hi = mid;
      }
      const first = Math.max(0, lo - 4);
      if (!force && last === first) return;
      last = first;
      let end = first;
      while (end < list.length && offsets[end] < pos + extent + (horizontal ? 960 : 280)) end++;
      const keep = new Map();
      let anchor = before;
      for (let i = first; i < end; i++) {
        const item = list[i], key = item.key || item.uri;
        const old = nodes.get(key);
        const row = old && !force ? old : update(old, item, i);
        keep.set(key, row);
        if (row !== anchor.nextSibling) host.insertBefore(row, anchor.nextSibling);
        anchor = row;
      }
      for (const [key, node] of nodes) if (!keep.has(key)) node.remove();
      nodes = keep;
      before.style[dimension] = offsets[first] + 'px';
      after.style[dimension] = (offsets.at(-1) - offsets[end]) + 'px';
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect[dimension]) return;
      extent = entry.contentRect[dimension];
      draw(true);
    });
    observer.observe(host);
    host.onscroll = () => { pos = host[axis]; draw(); };
    host.onkeydown = e => {
      const from = e.target.closest('[data-uri]');
      if (!from) return;
      const next = horizontal ? 'ArrowRight' : 'ArrowDown';
      const prev = horizontal ? 'ArrowLeft' : 'ArrowUp';
      if (![next, prev, 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const direction = e.key === next || e.key === 'Home' ? 1 : -1;
      let i = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
        : list.findIndex(item => nodes.get(item.key || item.uri) === from) + direction;
      while (list[i]?.group) i += direction;
      const item = list[i];
      if (!item) return;
      if (offsets[i] < pos || offsets[i + 1] > pos + extent) {
        pos = Math.max(0, Math.min(offsets[i], offsets.at(-1) - extent));
        host[axis] = pos;
        draw(true);
      }
      nodes.get(item.key || item.uri)?.focus({ preventScroll: true });
    };
    return {
      set(items, reset) {
        list = items;
        offsets = [0];
        for (const item of list) offsets.push(offsets.at(-1) + (horizontal ? 192 : item.group ? 36 : 56));
        if (reset && pos) host[axis] = pos = 0;
        pos = Math.min(pos, Math.max(0, offsets.at(-1) - extent));
        draw(true);
      },
      dispose() {
        observer.disconnect();
        host.onscroll = host.onkeydown = null;
        host.replaceChildren();
      },
    };
  }

  function library({ timeline, el, q, listen, onDispose, kindOf, groupOf, subOf, libImage, libPath, byRecent, route, safe, imageUrl, loadArt }) {
    const list = q(timeline, '.tt-list');
    const filter = q(timeline, 'input');
    const formats = {};
    const unit = (value, name) => (formats[name] ??= new Intl.NumberFormat(undefined,
      { style: 'unit', unit: name, unitDisplay: 'short' })).format(value);
    function duration(ms) {
      const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60);
      if (!minutes) return unit(Math.max(1, Math.floor(ms / 1000)), 'second');
      return [hours && unit(hours, 'hour'), minutes % 60 && unit(minutes % 60, 'minute')].filter(Boolean).join(' ');
    }
    let wide, rail, shown = [], all = [], times = new Map(), highest = 0;
    let compact, refreshPending, needle = '';
    const shelves = new Map();
    const groups = {
      mine: 'Playlists', others: 'Playlists', spotify: 'Playlists', folder: 'Playlists', local: 'Playlists',
      blend: 'Blends', album: 'Albums', artist: 'Artists', show: 'Podcasts & books', audiobook: 'Podcasts & books', event: 'Events',
    };
    const labels = [...new Set(Object.values(groups))];
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const sorts = safe(() => JSON.parse(localStorage.getItem('tess:shelfSort'))) || {};
    const template = el(`<button type="button" class="tt-item">
      <span class="tt-sleeve" aria-hidden="true"><span class="tt-disc"></span><span class="tt-art"></span></span>
      <span class="tt-text ts-name"><b></b><small></small></span></button>`);
    function mark(row, uri) {
      const ctx = Spicetify.Player.data?.context?.uri || Spicetify.Player.data?.context_uri || '';
      row.classList.toggle('playing', uri === (ctx.includes('local-files') ? 'spotify:local-files' : ctx));
      row.classList.toggle('here', libPath(uri) === route());
    }
    function sleeve(old, item, ms, peak, detail) {
      const row = old || template.cloneNode(true);
      const img = libImage(item);
      const sub = detail || (ms ? subOf(item).split(' · ')[0] + ' · ' + duration(ms) : subOf(item));
      const slide = ms ? Math.round(100 * ms / peak) : 0;
      const sig = [item.name, img, sub, slide, item.type].join('|');
      if (row._sig !== sig) {
        row._sig = sig;
        row.dataset.uri = item.uri;
        row.dataset.name = row.title = item.name;
        const art = q(row, '.tt-art');
        art.style.backgroundImage = img ? `url("${img}")` : '';
        art.classList.toggle('tt-local', !img);
        const disc = q(row, '.tt-disc');
        disc.hidden = !ms;
        disc.style.backgroundImage = art.style.backgroundImage;
        disc.style.transform = `translateX(${ms ? 10 + slide * .44 : 0}%)`;
        row.classList.toggle('round', item.type === 'artist');
        q(row, 'b').textContent = item.name;
        q(row, 'small').textContent = sub;
      }
      return row;
    }
    function update(old, item) {
      if (item.group) {
        const label = old || el('<div class="tt-group" role="heading" aria-level="3"></div>');
        if (!old) label.textContent = item.group;
        return label;
      }
      const row = sleeve(old, item, times.get(item.uri), highest);
      if (!old) {
        row.classList.toggle('ts-sleeve', wide);
        row.onclick = () => Spicetify.Platform.History.push(libPath(item.uri));
        row.ondblclick = () => Spicetify.Player.playUri(item.uri);
      }
      mark(row, item.uri);
      return row;
    }
    const empty = el('<div class="tt-empty">Nothing matches. Change your search or what’s shown.</div>');
    function shelf(label) {
      const section = el(`<section class="ts-shelf"><div class="ts-heading"><h3></h3><small></small>
        <select><option value="recent">Recent</option><option value="name">Name</option>
        <option value="played">Most played</option></select></div><div class="ts-shelfrow"></div></section>`);
      q(section, 'h3').textContent = label;
      const select = q(section, 'select');
      select.setAttribute('aria-label', 'Sort ' + label);
      select.value = sorts[label] || 'recent';
      const rows = viewport(q(section, '.ts-shelfrow'), true, update);
      const state = { section, rows };
      select.onchange = () => {
        sorts[label] = select.value;
        safe(() => localStorage.setItem('tess:shelfSort', JSON.stringify(sorts)));
        paintShelf(state, true);
      };
      return state;
    }
    function paintShelf(state, reset) {
      const { section, items, rows } = state;
      const sort = q(section, 'select').value;
      if (sort === 'name') items.sort((a, b) => collator.compare(a.name, b.name));
      else if (sort === 'played') items.sort((a, b) => (times.get(b.uri) || 0) - (times.get(a.uri) || 0) || byRecent(a, b));
      else items.sort(byRecent);
      q(section, 'small').textContent = items.length;
      rows.set(items, reset);
    }
    function renderShelves(reset) {
      const grouped = new Map(labels.map(label => [label, []]));
      for (const item of shown) grouped.get(groups[kindOf(item)])?.push(item);
      let anchor = null;
      for (const [label, items] of grouped) {
        let state = shelves.get(label);
        if (!items.length) {
          if (state) { state.rows.dispose(); state.section.remove(); shelves.delete(label); }
          continue;
        }
        if (!state) {
          state = shelf(label);
          shelves.set(label, state);
          list.insertBefore(state.section, anchor ? anchor.nextSibling : list.firstChild);
        }
        anchor = state.section;
        state.items = items;
        paintShelf(state, reset);
      }
    }
    function forYou(items) {
      if (!window.TessTaste?.order || needle) return [];
      if (refreshPending && !list.matches(':hover')) {
        safe(() => window.TessTaste.refreshSidebar?.());
        refreshPending = false;
      }
      const picks = safe(() => window.TessTaste.order(items, { surface: 'sidebar', limit: 3 })) || [];
      return picks.map(pick => pick.item).filter(Boolean);
    }
    function renderRows(reset = false) {
      if (rail || !compact && !wide) return;
      empty.remove();
      if (wide) renderShelves(reset);
      else {
        const buckets = new Map([['Pinned', []], ['For you now', []]]);
        const items = shown.slice().sort(byRecent);
        const picks = forYou(items.filter(i => !i.pinned));
        const picked = new Set(picks.map(i => i.uri));
        buckets.set('For you now', picks);
        for (const item of items) {
          if (picked.has(item.uri)) continue;
          const name = groupOf(item);
          if (!buckets.has(name)) buckets.set(name, []);
          buckets.get(name).push(item);
        }
        const entries = [];
        for (const [group, rows] of buckets) if (rows.length) entries.push({ group, key: group }, ...rows);
        compact.set(entries, reset);
      }
      if (!shown.length) list.append(empty);
    }
    function render(items, filtered, expanded, collapsed) {
      const mode = expanded !== wide || collapsed !== rail;
      const reset = mode || needle !== filter.value;
      needle = filter.value;
      all = items;
      shown = filtered;
      if (mode) {
        if (rail && !collapsed) refreshPending = true;
        wide = expanded;
        rail = collapsed;
        compact?.dispose();
        for (const state of shelves.values()) state.rows.dispose();
        shelves.clear();
        list.replaceChildren();
        timeline.classList.toggle('shelves', wide);
        compact = !wide && !rail ? viewport(list, false, update) : null;
      }
      renderRows(reset);
    }
    function markPlaying() {
      for (const row of list.querySelectorAll('.tt-item')) mark(row, row.dataset.uri);
    }
    onDispose(() => {
      compact?.dispose();
      for (const state of shelves.values()) state.rows.dispose();
    });
    return { render, markPlaying };
  }

  return { connect, settings, library };
})();
