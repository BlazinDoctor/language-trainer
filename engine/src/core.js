// Rules with no screen and no sound: reading deck text, choosing what plays next,
// and saving. Everything here can be tested on its own (see engine/tests.html).
const LT = globalThis.LT = {};
(() => {
  const MAX_ANSWER_WORDS = 25;
  const MINUTE = 60000;
  const words = text => String(text || '').trim().split(/\s+/).filter(Boolean).length;

  // ---------------------------------------------------------------- deck text
  // engine/deckfiles.py has the same parser for decks built on the PC.
  const KEYS = '(Q|A|Say|Note|Pause)';
  const BOLD_KEY = new RegExp(`^(?:[-*]\\s+)?\\*\\*\\s*${KEYS}\\s*(?::\\s*\\*\\*|\\*\\*\\s*:)\\s*(.*)$`, 'i');
  const PLAIN_KEY = new RegExp(`^(?:[-*]\\s+)?${KEYS}\\s*:\\s*(.*)$`, 'i');
  const HEADER = /^#\s*(Deck|Prompt voice|Answer voice)\s*:\s*(.*)$/i;
  const GROUP = /^#{2,}\s*(?:Group\s*:)?\s*(.*)$/i;
  const VOICE = /^[a-z]{2,3}-[A-Z]{2}(-[A-Za-z]+)?$/;
  const SYMBOLS = /[=×÷√²³≤≥≈±π→^]/;

  function parseDeck(text) {
    const deck = { title: '', voices: { prompt: 'en-US', answer: 'en-US' }, items: [] };
    const issues = [];
    let group = null, item = null, field = null;
    const issue = (level, line, message) => issues.push({ level, line, text: message });
    const finish = () => {
      if (item) {
        if (!item.prompt) issue('error', item.line, 'This Q: line is empty.');
        else if (!item.answer) issue('error', item.line, 'This question has no A: line.');
        else deck.items.push(item);
      }
      item = field = null;
    };

    String(text).replace(/^﻿+/, '').replace(/\r\n?/g, '\n').split('\n').forEach((raw, index) => {
      const number = index + 1, line = raw.trim();
      if (!line) { field = null; return; }
      if (line.startsWith('```')) return;

      let match = line.match(HEADER);
      if (match) {
        finish();
        const key = match[1].toLowerCase(), value = match[2].trim();
        if (key === 'deck') deck.title = value;
        else if (VOICE.test(value)) deck.voices[key === 'prompt voice' ? 'prompt' : 'answer'] = value;
        else issue('error', number, `"${value}" is not a voice code. Use one like en-US or de-DE.`);
        return;
      }
      match = line.match(GROUP);
      if (match) { finish(); group = match[1].trim() || null; return; }
      if (line.startsWith('#')) return;

      match = line.match(BOLD_KEY) || line.match(PLAIN_KEY);
      if (!match) {
        if (item && field) item[field] = `${item[field] || ''} ${line}`.trim();
        else issue('warning', number, "This line isn't part of any card, so it was ignored.");
        return;
      }
      const key = match[1].toLowerCase(), value = match[2].trim();
      if (key === 'q') {
        finish();
        item = { group, prompt: value, answer: '', say: null, promptSay: null, note: null, pause: null, line: number };
        field = 'prompt';
      } else if (!item) {
        issue('error', number, `This ${match[1]}: line has no Q: before it.`);
      } else if (key === 'pause') {
        field = null;
        const seconds = /^[0-9]+(\.[0-9]+)?$/.test(value) ? Number(value) : 0;
        if (seconds >= 1 && seconds <= 60) item.pause = seconds;
        else issue('error', number, 'Pause: needs a number of seconds from 1 to 60.');
      } else if (key === 'a') {
        if (item.answer) issue('error', number, 'This question has two A: lines. Give the second one its own Q:.');
        else { field = 'answer'; item.answer = value; }
      } else {
        // A Say: line belongs to whichever line it follows, the Q: or the A:.
        field = key === 'note' ? 'note' : item.answer ? 'say' : 'promptSay';
        item[field] = value || null;
      }
    });
    finish();

    if (!deck.title) issue('error', 1, 'Add a title at the top, like "# Deck: My topic".');
    if (!deck.items.length) issue('error', 1, 'No cards found. A card is a Q: line followed by an A: line.');
    const seen = new Map();
    for (const entry of deck.items) {
      const count = words(entry.answer), key = entry.prompt.toLowerCase();
      if (count > MAX_ANSWER_WORDS) issue('warning', entry.line, `This answer is ${count} words. Over ${MAX_ANSWER_WORDS} is hard to recall in one go, so split it up.`);
      if (seen.has(key)) issue('warning', entry.line, `Same question as line ${seen.get(key)}.`);
      else seen.set(key, entry.line);
      if (SYMBOLS.test(entry.answer) && !entry.say) issue('warning', entry.line, 'This answer has symbols. Add a Say: line so it is read out properly.');
    }
    issues.sort((a, b) => a.line - b.line);
    return { deck, issues };
  }

  // IDs are permanent and keyed by the prompt, so editing an answer keeps its history.
  function assignIds(deckId, items, ids) {
    let top = 0;
    const seen = new Map();
    for (const id of Object.values(ids)) top = Math.max(top, Number((id.match(/-([0-9]+)$/) || [])[1] || 0));
    for (const item of items) {
      const times = (seen.get(item.prompt) || 0) + 1;
      seen.set(item.prompt, times);
      const key = times === 1 ? item.prompt : `${item.prompt} #${times}`;
      if (!Object.hasOwn(ids, key)) ids[key] = `${deckId}-${String(++top).padStart(4, '0')}`;
      item.id = ids[key];
    }
    return ids;
  }

  const slug = title => (title.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [])
    .join('-').slice(0, 40).replace(/^-+|-+$/g, '') || 'deck';

  // The other way round: a deck back to text, for copying or sharing it.
  function deckToText(deck) {
    const lines = [`# Deck: ${deck.title}`, `# Prompt voice: ${deck.voices.prompt}`, `# Answer voice: ${deck.voices.answer}`];
    let group = null;
    for (const item of deck.items) {
      if (item.group !== group) { group = item.group; lines.push('', `## Group: ${group || ''}`.trim()); }
      else lines.push('');
      lines.push(`Q: ${item.prompt}`);
      if (item.promptSay) lines.push(`Say: ${item.promptSay}`);
      lines.push(`A: ${item.answer}`);
      if (item.say) lines.push(`Say: ${item.say}`);
      if (item.note) lines.push(`Note: ${item.note}`);
      if (item.pause) lines.push(`Pause: ${item.pause}`);
    }
    return lines.join('\n') + '\n';
  }

  // The blank deck offered on the Add screen.
  const TEMPLATE = `# Deck: My topic
# Prompt voice: en-US
# Answer voice: en-US

## Group: First section
Q:
A:
`;

  const CLAUDE_PROMPT = `Turn my notes below into a study deck for an audio player. The player reads each question aloud, waits while I answer out loud, then reads the answer. I can't see a screen while it plays.

Reply with only the deck, in one code block, in exactly this format:

# Deck: Short title
# Prompt voice: en-US
# Answer voice: en-US

## Group: Section name
Q: A question with one clear answer?
A: The answer, in 25 words or fewer.
Note: Optional extra text that is shown on screen but never spoken.

Q: What is Ohm's law?
A: V = I × R
Say: Voltage equals current times resistance.

Rules:
- One fact per card. Split anything longer than 25 words into several cards.
- Write answers that make sense on their own, since I sometimes listen to the answers without the questions.
- If an answer has symbols, formulas, abbreviations or key combinations that would be read out badly, add a Say: line with the words to speak.
- For a question that needs more thinking time, add a line like "Pause: 6" (seconds).
- Sort the cards into groups of about 5 to 15.
- No two cards may have the same question.
- If the answers are in another language, change the answer voice to match, like de-DE or es-MX.
- Use only facts from my notes. If something looks wrong or unclear, tell me after the code block.

My notes:
`;

  // ------------------------------------------------------------------- pauses
  // 2 seconds plus 1 for every 4 words, from 2 to 8, unless the card sets its own.
  function recallPause(item, scale = 1) {
    const seconds = item.pause || Math.min(8, Math.max(2, 2 + words(item.say || item.answer) / 4));
    return seconds * scale;
  }

  // What one round of an item is made of, in order. Voices and silences only.
  function roundSteps(item, { mode, deck, settings, repeat, announceGroup }) {
    const { voices } = deck;
    const say = (phase, text, lang, clip, slow) => ({ phase, text, lang, clip: clip || null, slow: !!slow });
    const wait = (phase, seconds) => ({ phase, seconds });
    const clips = item.clips || {};
    const ask = () => say('prompt', item.promptSay || item.prompt, voices.prompt, clips.prompt);
    const reply = (phase, slow) => slow
      ? say(phase, item.say || item.answer, voices.answer, clips.slow, true)
      : say(phase, item.say || item.answer, voices.answer, clips.answer);

    if (mode === 'read') {
      const steps = [reply('answer'), wait('gap', 1)];
      if (announceGroup && item.group) {
        const clip = (deck.groupClips || {})[item.group];
        steps.unshift(say('group', `Section: ${item.group}`, voices.prompt, clip), wait('group', 0.7));
      }
      return steps;
    }
    if (mode === 'learn') {
      const slow = !!clips.slow || (!!deck.pack && !clips.answer);
      return [ask(), wait('prompt', 0.5), reply('answer', slow), wait('answer', 0.8), reply('answer'), wait('gap', 1.2)];
    }
    const steps = [ask(), wait('pause', recallPause(item, settings.pauseScale)), reply('answer'), wait('answer', 1.5)];
    if (repeat) steps.push(reply('answer'), wait('gap', 1.2));
    return steps;
  }

  // --------------------------------------------------------- what comes up next
  // New items first (a few per 10 minutes), then whatever was heard longest ago,
  // with Hard items counted double. No item repeats until 10 others have played,
  // or all the others when fewer than 11 are in the lesson.
  function makePicker({ items, mode, minutes, progress, newPer10, due = null, startAfter = null }) {
    const recent = [], pickedAt = new Map();
    const gap = Math.min(10, items.length - 1);
    let newTaken = 0, readIndex = 0;
    if (mode === 'read' && startAfter) {
      const at = items.findIndex(i => i.id === startAfter);
      readIndex = at < 0 ? 0 : (at + 1) % items.length;
    }
    const state = item => progress.items[item.id] || {};

    function choose(now, elapsed) {
      const blocked = new Set(gap > 0 ? recent.slice(-gap) : []);
      const open = items.filter(i => !blocked.has(i.id));
      const isNew = i => !state(i).heardCount && !pickedAt.has(i.id) && !(due && due.has(i.id));
      const fresh = open.filter(isNew);
      const allowed = minutes ? Math.ceil(newPer10 * minutes / 10) : newPer10 * (Math.floor(elapsed / (10 * MINUTE)) + 1);
      if (fresh.length && newTaken < allowed) { newTaken++; return fresh[0]; }

      // A language pack's own review schedule goes ahead of the simple one.
      if (due) {
        const ready = open.filter(i => due.get(i.id) <= now && !pickedAt.has(i.id));
        if (ready.length) return ready.reduce((a, b) => due.get(b.id) < due.get(a.id) ? b : a);
      }
      let best = null, bestScore = -1;
      for (const item of open) {
        if (isNew(item)) continue;
        const { lastHeard = 0, hard } = state(item);
        const score = (now - Math.max(lastHeard, pickedAt.get(item.id) || 0)) * (hard ? 2 : 1);
        if (score > bestScore) { best = item; bestScore = score; }
      }
      // Nothing else may play yet: go past the new-item limit rather than repeat too soon.
      return best || fresh[0] || open[0] || null;
    }

    return {
      next(now, elapsed) {
        if (!items.length) return null;
        let item;
        if (mode === 'read') {
          item = items[readIndex];
          readIndex = (readIndex + 1) % items.length;
        } else {
          item = choose(now, elapsed);
        }
        if (item) { recent.push(item.id); pickedAt.set(item.id, now); }
        return item;
      },
    };
  }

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
    pack: 'de', setSize: 25, newPerSet: 10, layout: 'quiz', autoplay: true, listening: true, calm: false, showStreak: true };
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
    for (const key of ['autoplay', 'listening', 'calm', 'showStreak']) pick(key, [true, false]);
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
      const { deck } = parseDeck(saved.text);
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
      assignIds(saved.id, deck.items, saved.ids);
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

  Object.assign(LT, { parseDeck, deckToText, assignIds, slug, words, recallPause, roundSteps, makePicker, readDueList, migrate, store, listDecks, freeId, TEMPLATE, CLAUDE_PROMPT, MODES, MINUTE });
})();
