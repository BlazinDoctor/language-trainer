// Starts the app: which screen shows, the bottom bar, offline support and updates.
(() => {
  const { store, player, offline, screens, h, icon, studio } = LT;
  const $ = id => document.getElementById(id);
  const screen = $('screen');
  const app = { decks: [], install: null, refresh: () => show(true), go: () => show(), reloadDecks };

  function reloadDecks() { app.decks = LT.listDecks(LT_DATA.decks); }

  // Addresses look like #/deck/<id>, so the phone's Back button works.
  function route() {
    let [name = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
    try { id = decodeURIComponent(id); } catch { id = ''; }
    if (!store.data.welcomed) return ['welcome'];
    return ['deck', 'edit', 'play', 'settings', studio && 'computer'].includes(name) ? [name, id] : ['decks'];
  }

  function show(stay) {
    const [name, id] = route(), top = scrollY;
    document.body.classList.toggle('lesson', name === 'welcome' || (name === 'play' && player.active));
    screen.replaceChildren(name === 'welcome' ? screens.welcome({ done: show }) : screens[name](app, id));
    const title = screen.querySelector('h1');
    document.title = title && name !== 'decks' && name !== 'welcome' ? `${title.textContent} - Language Trainer` : 'Language Trainer';
    const tabs = [['#/', 'decks', 'Decks', name === 'decks' || name === 'deck' || name === 'play' || (name === 'edit' && id !== 'new')],
      ['#/edit/new', 'add', 'Add', name === 'edit' && id === 'new'], ['#/settings', 'settings', 'Settings', name === 'settings'],
      studio && ['#/computer', 'computer', 'Computer', name === 'computer']].filter(Boolean);
    $('tabs').replaceChildren(...tabs.map(([href, image, text, here]) => h('a', { href, 'aria-current': here ? 'page' : null }, icon(image), text)));
    drawMini();
    scrollTo(0, stay ? top : 0);
    if (!stay) screen.focus({ preventScroll: true });
  }

  // A lesson keeps playing while you look around; this bar leads back to it.
  let miniFor = '';
  function drawMini() {
    const on = player.active && route()[0] !== 'play';
    const key = on ? [player.playing, player.item && player.item.id].join() : '';
    if (key === miniFor && on === !!$('mini').children.length) return;
    miniFor = key;
    $('mini').replaceChildren(...(on ? [h('div', {}, h('a', { class: 'grow', href: '#/play' },
      h('b', { class: 'line' }, player.lesson.deck.title), h('span', { class: 'line small quiet' }, player.item ? player.item.prompt : 'Getting ready')),
    h('button', { class: 'icon', 'aria-label': player.playing ? 'Pause' : 'Play', onclick: () => player.toggle() }, icon(player.playing ? 'pause' : 'play')),
    h('button', { class: 'icon', 'aria-label': 'Stop', onclick: () => player.stop() }, icon('stop')))] : []));
  }

  // Notices wait while a lesson plays.
  let newVersion = null;
  function drawNotices() {
    const quiet = player.active;
    $('notices').replaceChildren(...[
      newVersion && !quiet && h('div', {}, 'A new version is ready.', h('button', { onclick: () => newVersion.postMessage('update-now') }, 'Reload')),
      store.problem && !quiet && h('div', { class: 'warn' }, store.problem),
    ].filter(Boolean));
  }

  player.onChange(tick => { if (!tick) { drawMini(); drawNotices(); } });
  new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${$('dock').offsetHeight}px`)).observe($('dock'));

  addEventListener('hashchange', () => show());
  addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    app.install = async () => { event.prompt(); await event.userChoice; app.install = null; show(true); };
    if (route()[0] === 'settings') show(true);
  });

  async function setUpOffline() {
    if (studio || !offline.available || !navigator.serviceWorker) return;
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
    const registration = await navigator.serviceWorker.register('sw.js');
    const offer = worker => {
      const ready = () => { if (worker.state === 'installed' && navigator.serviceWorker.controller) { newVersion = worker; drawNotices(); } };
      ready();
      worker.addEventListener('statechange', ready);
    };
    if (registration.waiting) offer(registration.waiting);
    registration.addEventListener('updatefound', () => offer(registration.installing));
    const sync = () => offline.sync(app.decks, () => { if ($('offline-line')) $('offline-line').textContent = LT.offlineLine(); });
    addEventListener('online', sync);
    sync();
  }

  store.load();
  LT.applySize();
  reloadDecks();
  show();
  drawNotices();
  setUpOffline().catch(() => {});
})();
