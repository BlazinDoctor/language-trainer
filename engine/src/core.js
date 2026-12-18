// Saving, and the list of decks. Reading decks and playing them is the Audio Deck
// Engine's job (engine/audio-deck). Tested in engine/tests.html.
const LT = globalThis.LT = { ...AudioDeck };
(() => {
  // The Language Trainer saves its cards as "<itemId>:<kind>" with a due time.
  // Returns itemId -> earliest due time, or null when it has no progress yet.
  function readDueList(packId, storage = globalThis.localStorage, profile = 'main') {
    try {
      const saved = JSON.parse(storage.getItem(`lt.v1.${profile}.${packId}`) || 'null');
      const cards = saved && saved.cards ? Object.entries(saved.cards) : [];
      if (!cards.length) return null;
      const due = new Map();
      for (const [cardId, card] of cards) {
        const id = cardId.split(':')[0], at = new Date(card.due).getTime();
        if (!Number.isNaN(at)) due.set(id, Math.min(at, due.has(id) ? due.get(id) : Infinity));
      }
      return due.size ? due : null;
    } catch { return null; }
  }

  // ------------------------------------------------------------------- saving
  // One key per person for decks and settings, one per person and language for
  // the course, and one shared list of people.
  const PEOPLE = 'lt.v1.profiles';
  const SCHEMA = 1;
  const MODES = ['learn', 'recall', 'read'];
  const DEFAULTS = { uiSize: 'normal', pauseScale: 1, speed: 1, newPer10: 5, voices: {},
    pack: 'de', setSize: 25, newPerSet: 5, layout: 'quiz', autoplay: true, listening: true, typing: false, calm: false, showStreak: true };
  const blank = () => ({ schemaVersion: SCHEMA, settings: { ...DEFAULTS, voices: {} }, imported: [], progress: {}, lastDeck: null, lastExport: 0, welcomed: false });
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

  // Brings any saved or imported data up to the current shape, dropping what
  // doesn't fit. Throws if it isn't this app's data, or comes from a newer version.
  function migrate(data) {
    if (!isObject(data) || !Number.isInteger(data.schemaVersion)) throw new Error('This is not a Language Trainer backup.');
    if (data.schemaVersion > SCHEMA) throw new Error('This backup is from a newer version of the app. Update the app first.');
    const clean = blank();
    const from = isObject(data.settings) ? data.settings : {};
    const pick = (key, allowed) => { if (allowed.includes(from[key])) clean.settings[key] = from[key]; };
    pick('uiSize', ['small', 'normal', 'large', 'xlarge']);
    pick('pauseScale', [0.75, 1, 1.5, 2]);
    pick('speed', [0.8, 0.9, 1, 1.15, 1.3]);
    pick('newPer10', [0, 3, 5, 8, 12]);
    pick('setSize', [10, 25, 40]);
    pick('newPerSet', [5, 10, 15, 20]);
    pick('layout', ['quiz', 'worksheet']);
    for (const key of ['autoplay', 'listening', 'typing', 'calm', 'showStreak']) pick(key, [true, false]);
    if (typeof from.pack === 'string') clean.settings.pack = from.pack;
    if (isObject(from.voices)) for (const [lang, name] of Object.entries(from.voices)) if (typeof name === 'string') clean.settings.voices[lang] = name;

    for (const deck of Array.isArray(data.imported) ? data.imported : []) {
      if (!isObject(deck) || typeof deck.id !== 'string' || typeof deck.text !== 'string') continue;
      if (clean.imported.some(d => d.id === deck.id)) continue;
      const ids = Object.fromEntries(Object.entries(isObject(deck.ids) ? deck.ids : {}).filter(e => typeof e[1] === 'string'));
      clean.imported.push({ id: deck.id, text: deck.text, ids, added: Number(deck.added) || 0 });
    }
    for (const [id, value] of Object.entries(isObject(data.progress) ? data.progress : {})) {
      if (!isObject(value)) continue;
      const to = clean.progress[id] = newProgress();
      for (const [itemId, s] of Object.entries(isObject(value.items) ? value.items : {})) {
        if (isObject(s)) to.items[itemId] = { heardCount: Number(s.heardCount) || 0, lastHeard: Number(s.lastHeard) || 0, hard: s.hard === true };
      }
      for (const s of Array.isArray(value.sessions) ? value.sessions : []) {
        if (isObject(s) && MODES.includes(s.mode)) to.sessions.push({ at: Number(s.at) || 0, mode: s.mode, ms: Number(s.ms) || 0, heard: Number(s.heard) || 0, fresh: Number(s.fresh) || 0 });
      }
      if (typeof value.readAfter === 'string') to.readAfter = value.readAfter;
      to.pace = Math.max(-5, Math.min(10, Number(value.pace) || 0));
      if (isObject(value.last) && MODES.includes(value.last.mode)) {
        to.last = { mode: value.last.mode, minutes: Number(value.last.minutes) || 0, repeat: value.last.repeat === true,
          groups: Array.isArray(value.last.groups) ? value.last.groups.filter(g => typeof g === 'string') : null };
      }
    }
    if (typeof data.lastDeck === 'string') clean.lastDeck = data.lastDeck;
    clean.lastExport = Number(data.lastExport) || 0;
    clean.welcomed = data.welcomed === true;
    return clean;
  }
  const newProgress = () => ({ items: {}, sessions: [], readAfter: null, last: null, pace: 0 });

  const store = {
    data: blank(),
    people: { current: 'main', list: [{ id: 'main', name: 'Me' }] },
    courses: {},
    problem: '',
    key(part) { return `lt.v1.${this.people.current}.${part}`; },
    read(key, use) {
      let raw = null;
      try {
        raw = localStorage.getItem(key);
        return use(raw ? JSON.parse(raw) : null);
      } catch (error) {
        this.problem = `Your saved progress couldn't be read (${error.message}). A copy was kept in this browser.`;
        try { localStorage.setItem(`${key}.unreadable`, raw); } catch { /* storage is off */ }
        return use(null);
      }
    },
    write(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        this.problem = "This browser isn't letting the app save. Progress will be lost when you close it, so save a backup in Settings.";
        return false;
      }
    },
    load() {
      this.read(PEOPLE, saved => {
        const list = saved && Array.isArray(saved.list) ? saved.list.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string') : [];
        if (list.length) this.people = { list, current: list.some(p => p.id === saved.current) ? saved.current : list[0].id };
      });
      this.courses = {};
      this.data = this.read(this.key('decks'), saved => (saved ? migrate(saved) : blank()));
    },
    save() { return this.write(this.key('decks'), this.data); },

    // Progress in one language.
    course(packId) {
      return this.courses[packId] || (this.courses[packId] = this.read(this.key(packId), LT.learn.cleanState));
    },
    saveCourse(packId) { return this.write(this.key(packId), this.course(packId)); },

    // Several people can share a device, each with their own progress and settings.
    switchPerson(id) { this.people.current = id; this.write(PEOPLE, this.people); this.load(); },
    addPerson(name) {
      const id = `p${Date.now().toString(36)}`;
      this.people.list.push({ id, name });
      this.switchPerson(id);
    },
    renamePerson(name) { this.people.list.find(p => p.id === this.people.current).name = name; this.write(PEOPLE, this.people); },
    removePerson(id) {
      this.people.list = this.people.list.filter(p => p.id !== id);
      try { for (const key of Object.keys(localStorage)) if (key.startsWith(`lt.v1.${id}.`)) localStorage.removeItem(key); } catch { /* storage is off */ }
      this.switchPerson(this.people.list[0].id);
    },
    progress(deckId) {
      return Object.hasOwn(this.data.progress, deckId) ? this.data.progress[deckId] : (this.data.progress[deckId] = newProgress());
    },
    item(deckId, itemId) {
      const { items } = this.progress(deckId);
      return items[itemId] || (items[itemId] = { heardCount: 0, lastHeard: 0, hard: false });
    },
    export(packIds = []) {
      const courses = Object.fromEntries(packIds.map(id => [id, this.course(id)]));
      return JSON.stringify({ app: 'language-trainer', ...this.data, courses }, null, 1);
    },
    // Replaces everything. The caller asks first.
    restore(text) {
      let parsed;
      try { parsed = JSON.parse(text); } catch { throw new Error('That file is not a Language Trainer backup.'); }
      const data = migrate(parsed), before = [this.data, this.courses], courses = {};
      for (const [id, value] of Object.entries(isObject(parsed.courses) ? parsed.courses : {})) if (/^[a-z]{2,3}$/.test(id)) courses[id] = LT.learn.cleanState(value);
      data.welcomed = true;
      [this.data, this.courses] = [data, courses];
      const all = () => [this.save(), ...Object.keys(this.courses).map(id => this.saveCourse(id))].every(Boolean);
      if (all()) return;
      [this.data, this.courses] = before;
      all();
      throw new Error("The backup didn't fit in this browser's storage. Nothing was changed.");
    },
  };

  // Built-in decks and the ones added here, in one list.
  function listDecks(builtIn) {
    const decks = builtIn.map(deck => ({ ...deck, source: deck.pack ? 'pack' : 'built-in' }));
    const { data } = store;
    data.imported = data.imported.filter(saved => {
      const { deck } = LT.parseDeck(saved.text);
      const twin = decks.find(d => d.id === saved.id);
      if (twin) {
        // The PC now has this deck. Keep this copy only if it says something different.
        const same = d => JSON.stringify(d.items.map(i => [i.prompt, i.answer, i.say || null]));
        if (same(deck) === same(twin)) return false;
        const id = freeId(`${saved.id}-copy`, decks);
        data.progress[id] = structuredClone(store.progress(saved.id));
        saved.id = id;
      }
      if (!deck.items.length) return true;
      LT.assignIds(saved.id, deck.items, saved.ids);
      decks.push({ ...deck, id: saved.id, source: 'added' });
      return true;
    });
    return decks;
  }
  function freeId(base, decks) {
    const taken = new Set([...decks.map(d => d.id), ...store.data.imported.map(d => d.id)]);
    let id = base, n = 2;
    while (taken.has(id)) id = `${base}-${n++}`;
    return id;
  }

  Object.assign(LT, { readDueList, migrate, store, listDecks, freeId, MODES });
})();
