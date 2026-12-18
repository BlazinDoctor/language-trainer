// Starts the app: which screen shows, the bottom bar, offline support and updates.
(() => {
  const { store, player, offline, screens, h, icon, studio } = LT;
  const $ = id => document.getElementById(id);
  const screen = $('screen');
  const { course, practice } = LT;
  const app = { decks: [], install: null, practice, reloadDecks, sync, go: () => show(),
    refresh(everything) { if (everything) reloadDecks(); show(true); },
    picked(id) { store.switchPerson(id); askedWho = true; LT.applySize(); reloadDecks(); show(); } };

  const SCREENS = ['home', 'browse', 'unit', 'practice', 'worksheet', 'talk', 'story', 'numbers', 'stats', 'decks', 'deck', 'edit', 'play', 'settings', studio && 'computer'];
  const NAMES = { '': 'home', listen: 'decks' };
  const TABS = [['#/', 'learn', 'Learn', ['home', 'practice', 'worksheet', 'talk', 'story', 'numbers']], ['#/browse', 'browse', 'Browse', ['browse', 'unit']],
    ['#/listen', 'listen', 'Listen', ['decks', 'deck', 'edit', 'play']], ['#/stats', 'stats', 'Stats', ['stats']], ['#/settings', 'settings', 'Settings', ['settings']],
    studio && ['#/computer', 'computer', 'Computer', ['computer']]].filter(Boolean);
  const LANGUAGE_ONLY = ['home', 'browse', 'unit', 'practice', 'worksheet', 'talk', 'story', 'numbers', 'stats'];
  let askedWho = false;

  function reloadDecks() { app.decks = LT.listDecks(LT_DATA.decks); }

  // Addresses look like #/deck/<id>, so the phone's Back button works.
  function route() {
    let [name = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
    try { id = decodeURIComponent(id); } catch { id = ''; }
    name = NAMES[name] || name;
    if (!askedWho && store.people.list.length > 1) return ['who'];
    if (!store.data.welcomed) return ['welcome'];
    if (!SCREENS.includes(name)) name = 'home';
    if (!course.pack && LANGUAGE_ONLY.includes(name)) return ['decks'];
    return name === 'home' && !course.state.started ? ['level'] : [name, id];
  }

  function show(stay) {
    const [name, id] = route(), top = scrollY;
    if (!['practice', 'talk', 'story', 'numbers', 'worksheet'].includes(name)) player.hush();
    document.body.classList.toggle('lesson', ['welcome', 'who'].includes(name) || (name === 'play' && player.active) || (name === 'practice' && practice.active));
    screen.replaceChildren(name === 'welcome' ? screens.welcome({ done: show }) : screens[name](app, id));
    const title = screen.querySelector('h1');
    document.title = title && name !== 'home' && name !== 'welcome' ? `${title.textContent} - Language Trainer` : 'Language Trainer';
    $('tabs').replaceChildren(...TABS.map(([href, image, text, names]) => h('a', { href, 'aria-current': names.includes(name === 'level' ? 'home' : name) ? 'page' : null }, icon(image), text)));
    drawMini();
    scrollTo(0, stay ? top : 0);
    if (!stay) screen.focus({ preventScroll: true });
  }

  // Opens a screen, even when its address is already the current one.
  LT.go = hash => { if (location.hash === hash) show(); else location.hash = hash; };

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

  // Topic decks and the units you have open are saved; the rest on request.
  function sync(tell = () => {}, everything = false) {
    const clipsOf = deck => [...deck.items.flatMap(i => Object.values(i.clips || {})), ...Object.values(deck.groupClips || {})];
    const all = [...app.decks.flatMap(clipsOf), ...course.all.flatMap(p => Object.values(p.sounds))];
    return offline.sync(everything ? all : [...app.decks.filter(d => !d.pack).flatMap(clipsOf), ...course.clips()], all, tell);
  }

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
    const save = () => sync(() => { if ($('offline-line')) $('offline-line').textContent = LT.offlineLine(); });
    addEventListener('online', save);
    save();
  }

  store.load();
  LT.applySize();
  reloadDecks();
  show();
  drawNotices();
  setUpOffline().catch(() => {});
})();
