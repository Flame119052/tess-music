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

  return { connect, settings };
})();
