// Settings is one place: Spotify's own page, one group at a time, with Tess's rows in the groups they belong to.
// Spotify's controls are never moved or rebuilt. Tess marks each section with its group and puts the others away, so a
// section it does not know is still there: it has a group of its own, "Other".
window.TessSettings = (() => {
  'use strict';
  const mac = window.__tessWin ? 'PC' : 'Mac';

  // A section is known by the ids of its controls, which are the same in every language, then by its heading's key.
  // Spotify has two layouts of this page and picks one per account; both are listed.
  const GROUPS = [
    { id: 'display', name: 'Display', icon: 'laptop',
      ids: ['desktop.settings.selectLanguage', 'settings.npv', 'settings.expandedVideoView', 'settings.videos-and-canvas.', 'settings.showMusicAnnouncements', 'settings.trackNotifications', 'settings.systemMediaControlsEnabled', 'settings.miniplayerAutoOpen', 'settings.showFriendActivity', 'web-player.settings.zoom.'],
      titles: ['web-player.settings.display-preferences.title', 'settings.display', 'desktop.settings.language', 'web-player.settings.video-and-canvas.title', 'settings.videos-and-canvas.title', 'web-player.settings.zoom.title'] },
    { id: 'playback', name: 'Playback', icon: 'play',
      ids: ['desktop.settings.outputDevice', 'desktop.settings.streamingQuality', 'desktop.settings.remoteStreamingQuality', 'desktop.settings.downloadQuality', 'desktop.settings.automatic-downgrade', 'desktop.settings.normalize', 'desktop.settings.loudnessEnvironment', 'global.settings.autoplayInfo', 'desktop.settings.crossfadeTracks', 'desktop.settings.gapless', 'desktop.settings.automixInfo', 'desktop.settings.monoDownmixer', 'desktop.settings.smartShuffle', 'shuffle-mode-dropdown', 'settings.equalizer'],
      titles: ['web-player.settings.audio-output.title', 'desktop.settings.musicQuality', 'web-player.settings.volume-controls.title', 'web-player.settings.listening-controls.title', 'web-player.settings.track-transitions.title', 'desktop.settings.playback', 'desktop.settings.autoplay', 'desktop.settings.shuffle.title'] },
    { id: 'library', name: 'Library and storage', icon: 'stack',
      ids: ['settings.showLocalFiles', 'settings.local-files.', 'library-import.', 'desktop.settings.downloads', 'desktop.settings.cache', 'desktop.settings.offline-storage'],
      titles: ['web-player.settings.library-preferences.title', 'settings.library', 'settings.showSongsFrom', 'desktop.settings.storage'] },
    { id: 'privacy', name: 'Privacy', icon: 'hand',
      ids: ['desktop.settings.privateSession', 'desktop.settings.shareListeningActivityInChats', 'desktop.settings.whoCanViewActivity', 'web-player.settings.social.', 'desktop.settings.publishTopArtists', 'desktop.settings.showFollows', 'desktop.settings.newPlaylistsPublic', 'desktop.settings.playlistsOnProfile', 'desktop.settings.listPrivacy'],
      titles: ['web-player.settings.profile-visibility.title-short', 'web-player.settings.listening-visibility.title', 'web-player.settings.listening-activity-and-insights.title'] },
    { id: 'account', name: 'Account', icon: 'person',
      ids: ['web-player.settings.edit-login-methods-button', 'web-player.settings.check-age', 'desktop.settings.explicitContentFilter', 'settings.dsaMode'],
      titles: ['web-player.settings.account', 'web-player.settings.parental-controls.title', 'web-player.settings.content-preferences', 'desktop.settings.explicitContentFilter'] },
    { id: 'app', name: 'App and updates', icon: 'gear',
      ids: ['desktop.settings.autostart', 'desktop.settings.enableLauncher', 'desktop.settings.closeShouldMinimize', 'desktop.settings.enableHardwareAcceleration', 'network.proxy.', 'settings.developerMode', 'settings.chromiumToolbar'],
      titles: ['desktop.settings.startupAndWindowBehavior', 'desktop.settings.compatibility', 'desktop.settings.proxy.title', 'desktop.settings.proxy.title-v2', 'settings.employee'] },
    { id: 'other', name: 'Other', icon: 'more', ids: [], titles: [] },
  ];

  // The words Spotify's own links use for a row (`/preferences?highlight=…`), and the controls they mean.
  const LINKS = {
    audio_quality_streaming: ['desktop.settings.streamingQuality', 'desktop.settings.remoteStreamingQuality'],
    audio_quality_streaming_remote: ['desktop.settings.remoteStreamingQuality'],
    crossfade: ['desktop.settings.crossfadeTracks'],
    dsa: ['settings.dsaMode'],
    output_device_selection: ['desktop.settings.outputDevice'],
    publish_listening_activity: ['desktop.settings.shareListeningActivityInChats'],
    publish_new_playlists: ['desktop.settings.newPlaylistsPublic'],
  };

  const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  function connect({ el, safe, settings, changed, icons, onDispose, erase, version, update, copyInstall, news, guide, welcome }) {
    const history = Spicetify.Platform.History;
    const syncs = [];
    let page = null, nav = null, cards = [], view = 'display', wanted = [], arrivedKey = '';

    // ---------- Tess's own rows ----------
    let count = 0;
    function row(title, hint, control, words = '') {
      const node = el('<div class="tess-set-row"><div><span class="tess-set-title"></span><small></small></div></div>');
      const [name, small] = node.firstElementChild.children;
      name.id = `tess.settings.${++count}`;
      small.id = `${name.id}.hint`;
      name.textContent = title;
      small.textContent = hint;
      node.dataset.words = words;
      node.append(control);
      const field = control.querySelector('input') || control;
      field.setAttribute('aria-describedby', small.id);
      if (field === control) { control.id = `${name.id}.do`; control.setAttribute('aria-labelledby', `${control.id} ${name.id}`); }
      else field.setAttribute('aria-labelledby', name.id);
      return node;
    }
    const say = (node, text) => { const small = node.querySelector('small'); if (small.textContent !== text) small.textContent = text; };
    function toggle(title, hint, { get, set, id }, words) {
      const control = el('<label class="tess-set-switch"><input type="checkbox"><span><span></span></span></label>');
      const input = control.firstElementChild;
      input.onchange = () => set(input.checked);
      // Return switches Spotify's own rows too
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); input.click(); } };
      syncs.push(() => { input.checked = get(); });
      const node = row(title, hint, control, words);
      input.id = `tess.settings.${id}`;
      return node;
    }
    const option = (key, title, hint, words) => toggle(title, hint, { id: key, get: () => !!settings[key], set: (on) => { settings[key] = on; changed(); } }, words);
    function action(title, hint, label, run, words) {
      const button = el('<button type="button" class="tess-set-link"></button>');
      button.textContent = label;
      button.onclick = run;
      return row(title, hint, button, words);
    }
    function card(group, title, rows) {
      const node = el('<section class="tess-set-own"><h2></h2></section>');
      node.firstElementChild.textContent = title;
      node.firstElementChild.id = `tess.settings.card.${++count}`;
      node.setAttribute('aria-labelledby', node.firstElementChild.id);
      node.dataset.tessPane = group;
      node.append(...rows.filter(Boolean));
      return node;
    }

    function updatesRow() {
      const node = action(`Tess ${version}`, '', '', async () => {
        const button = node.querySelector('button');
        button.disabled = true;
        button.textContent = 'Checking\u2026';
        told = '';
        await update.check((text) => { told = text; });
        button.disabled = false;
        refresh();
      }, 'update version check new');
      node.querySelector('small').setAttribute('role', 'status');
      let told = '';
      const refresh = () => {
        const button = node.querySelector('button');
        if (button.disabled) return;
        const offer = update.offer();
        const label = offer ? 'Show' : 'Check now';
        if (button.textContent !== label) button.textContent = label;
        say(node, offer ? `Tess ${offer.version} is ready.` : told || 'New versions install by themselves.');
      };
      syncs.push(refresh);
      return node;
    }
    function earlyRow() {
      // the loader reads the channel when Spotify starts; reloading the page here would break Spicetify
      const at = settings.channel, early = at === 'dev' ? 'dev' : 'beta';
      const isEarly = () => settings.channel === 'beta' || settings.channel === 'dev';
      const was = isEarly();
      const node = toggle('Get new versions early', '', {
        id: 'early', get: isEarly,
        set: (on) => { settings.channel = on ? early : 'stable'; changed(); },
      }, 'beta channel stable test');
      syncs.push(() => say(node, isEarly() !== was ? 'Quit and reopen Spotify to switch.'
        : at === 'dev' ? 'On: internal test builds.' : 'Before everyone else, with a rough edge now and then.'));
      return node;
    }
    function eraseRow() {
      const kept = `The weeks in your library, kept only on this ${mac}.`;
      let node = null;
      const { button, dialog } = erase(el, (text) => say(node, text));
      node = row('Your listening record', kept, button, 'erase delete history data privacy');
      node.querySelector('small').className = 'tw-status';
      node.querySelector('small').setAttribute('role', 'status');
      node.append(dialog);
      return node;
    }
    const tessCards = () => [
      card('display', 'Picture and motion', [
        option('coverVideo', 'Moving artwork in full screen', 'Plays the song\u2019s short video, when it has one.', 'canvas animated video cover'),
        option('panelVideo', 'Moving artwork in the side panel', 'The same video, inside the cover.', 'canvas animated video now playing'),
        option('artistVideo', 'Moving picture on artist pages', 'A video from one of their top songs, behind the name.', 'canvas animated'),
        option('videoFullscreen', 'Music videos fill the screen', 'Switch to audio brings you back.', 'full screen'),
        option('sideLyrics', 'Live lyrics in the side panel', 'Off shows Spotify\u2019s own lyrics card.', 'words now playing'),
        option('circadian', 'Dimmer at night', 'The window gets a little darker after 8 pm.', 'dark mode evening'),
      ]),
      card('privacy', 'Your data', [eraseRow()]),
      card('app', 'Updates', [
        updatesRow(),
        copyInstall && action('Finish updating Tess', 'Copies one line. Paste it in Terminal and press Return.', 'Copy', copyInstall, 'install old'),
        earlyRow(),
        option('updateNotes', 'Show what changed', 'A small card after each update.', 'notes new'),
      ]),
      card('app', 'Help', [
        action('What\u2019s new', 'The changes in this version.', 'Show', news, 'release notes'),
        action('Show me around', 'A short walk past the real controls.', 'Start', guide, 'tour guide how'),
        action('The welcome', 'The first screens, once more.', 'Show', welcome, 'intro start'),
      ]),
    ];

    // ---------- Spotify's sections ----------
    const PAGE = '[data-testid="settings-page"]';
    // without Spotify's name for the page, it is the smallest box that holds all its headings and rows
    function findPage() {
      const known = document.querySelector(PAGE);
      if (known) return known;
      const parts = [...document.querySelectorAll('#main-view :is(h2, [data-settings-row])')].filter((n) => !n.closest('.tess-set-own'));
      if (!parts.some((n) => n.matches('[data-settings-row]'))) return null;
      let box = parts[0].parentElement;
      while (box && !parts.every((n) => box.contains(n))) box = box.parentElement;
      return box?.closest('#main-view') && box.id !== 'main-view' ? box : null;
    }
    const spotifys = (n) => !n.closest('.tess-set-own, .tess-set-nav, [data-testid="no-filter-matches"]');
    // a section is the largest box round a heading that holds no other section's heading
    function sections() {
      const out = new Set();
      for (const h of page.querySelectorAll('h2')) {
        if (!spotifys(h)) continue;
        let n = h.parentElement;
        while (n !== page && n.parentElement !== page && n.parentElement.querySelectorAll('h2').length === 1) n = n.parentElement;
        if (n !== page) out.add(n);
      }
      return out;
    }
    const heading = (key) => safe(() => { const text = Spicetify.Locale.get(key); return typeof text === 'string' && text !== key ? text : ''; }, '');
    function groupOf(section) {
      for (const { id } of section.querySelectorAll('[id]')) {
        const group = GROUPS.find((g) => g.ids.some((known) => id.startsWith(known)));
        if (group) return group.id;
      }
      const title = section.querySelector('h2').textContent.trim();
      const group = title && GROUPS.find((g) => g.titles.some((key) => heading(key) === title));
      if (group) return group.id;
      // an empty shell waits for its rows, unmarked and so never put away
      return section.querySelector('input, select, button, a, [data-settings-row]') ? 'other' : '';
    }
    function markSections() {
      for (const picture of page.querySelectorAll('[data-settings-row] :is(canvas, [role="radiogroup"])')) picture.closest('[data-settings-row]').setAttribute('data-tess-wide', '');
      const found = sections();
      // a box that held one section can come to hold two; a mark left on it would put away both
      for (const n of page.querySelectorAll('[data-tess-pane]:not(.tess-set-own)')) if (!found.has(n)) {
        n.removeAttribute('data-tess-pane');
        n.removeAttribute('data-tess-away');
      }
      for (const section of found) {
        const now = section.dataset.tessPane;
        // rows can arrive after their heading, so only a name is final
        if (now && now !== 'other') continue;
        const group = groupOf(section);
        if (group && group !== now) section.dataset.tessPane = group;
      }
    }

    // ---------- finding ----------
    // Spotify's own search field does the finding; Tess only holds its rows against the same words.
    const field = () => page.querySelector('[role="search"] input');
    const query = () => plain(field()?.value.trim() || '');
    function clearSearch() {
      const input = field();
      if (!input?.value) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function filterCards(words) {
      let any = false;
      for (const node of cards) {
        const title = plain(node.firstElementChild.textContent);
        let shown = false;
        for (const line of node.querySelectorAll('.tess-set-row')) {
          const [name, small] = line.firstElementChild.children;
          const text = `${title} ${plain(`${name.textContent} ${small.textContent}`)} ${line.dataset.words}`;
          const hit = words.every((word) => text.includes(word));
          line.toggleAttribute('data-tess-away', !hit);
          shown ||= hit;
        }
        node.toggleAttribute('data-tess-miss', !shown);
        any ||= shown;
      }
      page.toggleAttribute('data-tess-found', !!words.length && any);
    }

    function show() {
      const words = query().split(/\s+/).filter(Boolean);
      const has = new Set([...page.querySelectorAll('[data-tess-pane]')].map((n) => n.dataset.tessPane));
      const at = has.has(view) ? view : 'display';
      const every = view === 'all' || !!words.length;
      for (const n of page.querySelectorAll('[data-tess-pane]')) n.toggleAttribute('data-tess-away', !every && n.dataset.tessPane !== at);
      filterCards(words);
      for (const button of nav.children) {
        const id = button.dataset.group;
        // a search takes whole sections off the page; the list does not change under the pointer for that
        if (!words.length) button.hidden = !has.has(id);
        if (!every && id === at) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
    }
    function pick(id) {
      wanted = [];
      view = id;
      if (!page?.isConnected) return;
      clearSearch();
      show();
      page.scrollIntoView({ block: 'start' });
    }

    // A link from elsewhere in Spotify focuses one row, which it cannot do in a group that is put away. Everything stays
    // out until that row is there, then its group is the one shown. For a word Tess does not know, everything stays out.
    function arrive() {
      const at = history.location;
      if (!at?.pathname?.startsWith('/preferences') || at.key === arrivedKey) return;
      arrivedKey = at.key;
      const word = new URLSearchParams(at.search || '').get('highlight');
      if (!word) { if (view === 'all') pick('display'); return; }
      wanted = Object.hasOwn(LINKS, word) ? LINKS[word] : [];
      view = 'all';
      if (page?.isConnected) land();
    }
    function land() {
      const target = wanted.map((id) => document.getElementById(id)).find((n) => n && page.contains(n));
      const group = target?.closest('[data-tess-pane]')?.dataset.tessPane;
      if (group) { wanted = []; view = group; }
      show();
      if (group) target.scrollIntoView({ block: 'center' });
    }

    function build() {
      nav = el('<nav class="tess-set-nav" aria-label="Settings"></nav>');
      for (const g of GROUPS) {
        const button = el(`<button type="button" data-group="${g.id}">${icons()[g.icon]}<span></span></button>`);
        button.lastElementChild.textContent = g.name;
        button.onclick = () => pick(g.id);
        nav.append(button);
      }
      nav.onkeydown = (e) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const shown = [...nav.children].filter((b) => !b.hidden);
        const next = shown[(shown.indexOf(document.activeElement) + step + shown.length) % shown.length];
        next.focus();
        next.click();
      };
      cards = tessCards();
      const head = [...page.children].find((n) => n.matches('h1') || n.querySelector('h1'));
      if (head) { head.setAttribute('data-tess-set-head', ''); head.after(nav, ...cards); }
      else page.prepend(nav, ...cards);
      page.setAttribute('data-tess-set', '');
      page.addEventListener('input', typed);
    }
    const typed = (e) => { if (e.target === field()) show(); };
    function leave() {
      if (!page) return;
      page.removeEventListener('input', typed);
      nav.remove();
      for (const node of cards) node.remove();
      for (const attr of ['data-tess-set', 'data-tess-found']) page.removeAttribute(attr);
      for (const attr of ['data-tess-pane', 'data-tess-away', 'data-tess-wide', 'data-tess-set-head']) for (const n of page.querySelectorAll(`[${attr}]`)) n.removeAttribute(attr);
      page = nav = null;
      cards = [];
      syncs.length = 0;
    }

    const sync = () => { if (page) for (const fn of syncs) fn(); };
    function place() {
      if (!history.location?.pathname?.startsWith('/preferences')) return leave();
      const found = findPage();
      if (!found) return;
      arrive();
      if (found !== page || !nav.isConnected) { leave(); page = found; build(); }
      markSections();
      sync();
      land();
    }
    const unlisten = history.listen(arrive);
    onDispose(() => { unlisten?.(); leave(); });
    return { place, sync, pick };
  }

  return { connect };
})();
