// The language side's rules, with no screen: when cards come back, whether a typed
// answer is right, and which question to ask. It knows nothing about any one language;
// everything specific comes from the pack. Tested in engine/tests.html.
(() => {
  const DAY = 86400000;
  const KINDS = { rec: 'Understand', prod: 'Say it', gender: 'Gender', conj: 'Verb forms' };
  const RESULTS = ['again', 'hard', 'good', 'easy'];

  // ------------------------------------------------------------------- days
  // A day runs from 3 a.m. to 3 a.m.
  const startOfDay = time => {
    const d = new Date(time);
    if (d.getHours() < 3) d.setDate(d.getDate() - 1);
    return d.setHours(3, 0, 0, 0);
  };
  const addDays = (time, days) => { const d = new Date(startOfDay(time)); return d.setDate(d.getDate() + days); };
  const dayKey = time => {
    const d = new Date(startOfDay(time));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const noon = key => new Date(`${key}T12:00`).getTime();
  const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);

  // --------------------------------------------------------------- scheduling
  const newCard = (cardId, due) => ({ cardId, ease: 2.5, intervalDays: 0, due, last: 0, reps: 0, lapses: 0, lastResult: null });
  const clampEase = ease => Math.max(1.3, Math.round(ease * 100) / 100);

  // Returns the card after an answer. A card answered before it is due gains
  // nothing from being right, but a miss always counts.
  function grade(card, result, now, random = Math.random) {
    if (result !== 'again' && card.intervalDays > 0 && card.due > now) return { ...card };
    const next = { ...card, reps: card.reps + 1, last: now, lastResult: result };
    if (result === 'again') return { ...next, intervalDays: 0, due: now, ease: clampEase(card.ease - 0.2), lapses: card.lapses + 1 };

    // Remembering after a long gap earns credit for the whole gap.
    const waited = card.last && card.intervalDays ? Math.max(card.intervalDays, daysBetween(card.last, now)) : card.intervalDays;
    let days;
    if (result === 'hard') {
      days = Math.max(1, card.intervalDays * 1.2);
      next.ease = clampEase(card.ease - 0.15);
    } else {
      days = waited < 1 ? 1 : waited < 3 ? 3 : waited * card.ease;
      if (result === 'easy') {
        days = Math.max(days, Math.max(1, waited) * card.ease * 1.3);
        next.ease = clampEase(card.ease + 0.15);
      }
    }
    next.intervalDays = Math.min(180, Math.round(days * 10) / 10);
    const spread = next.intervalDays > 3 ? 0.9 + random() * 0.2 : 1;
    next.due = addDays(now, Math.max(1, Math.round(next.intervalDays * spread)));
    return next;
  }
  const isLeech = card => card.lapses >= 6;

  // ------------------------------------------------------------------ progress
  const newState = () => ({
    schemaVersion: 1, cards: {}, introduced: {}, seen: {}, unlocked: [], start: null, started: 0, set: null, tests: {}, talked: {},
    history: {}, misses: [], reports: [], streak: { count: 0, last: null, freezes: 0, run: 0 }, trip: null,
  });
  const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = (v, or = 0) => (Number.isFinite(v) ? v : or);

  // Brings saved or imported progress into the current shape, dropping what doesn't fit.
  function cleanState(data) {
    const state = newState();
    if (!isObject(data)) return state;
    if (data.schemaVersion > state.schemaVersion) throw new Error('This progress is from a newer version of the app.');
    const each = (value, use) => { if (isObject(value)) for (const [key, v] of Object.entries(value)) use(key, v); };
    each(data.cards, (id, c) => {
      if (!isObject(c) || !KINDS[id.split(':')[1]]) return;
      state.cards[id] = { cardId: id, ease: clampEase(num(c.ease, 2.5)), intervalDays: Math.min(180, Math.max(0, num(c.intervalDays))), due: num(c.due), last: num(c.last),
        reps: num(c.reps), lapses: num(c.lapses), lastResult: RESULTS.includes(c.lastResult) ? c.lastResult : null };
    });
    for (const key of ['introduced', 'seen', 'tests', 'talked']) each(data[key], (id, v) => { state[key][id] = num(v, 1); });
    each(data.history, (day, h) => {
      if (!isObject(h) || !/^\d{4}-\d\d-\d\d$/.test(day)) return;
      const tags = {};
      each(h.tags, (tag, n) => { tags[tag] = num(n); });
      state.history[day] = { reviews: num(h.reviews), right: num(h.right), fresh: num(h.fresh), ms: num(h.ms), tags };
    });
    if (Array.isArray(data.unlocked)) state.unlocked = data.unlocked.filter(u => typeof u === 'string');
    if (Array.isArray(data.misses)) state.misses = data.misses.filter(m => isObject(m) && typeof m.id === 'string').slice(-200);
    if (Array.isArray(data.reports)) state.reports = data.reports.filter(isObject);
    if (isObject(data.streak)) state.streak = { count: num(data.streak.count), last: typeof data.streak.last === 'string' ? data.streak.last : null, freezes: num(data.streak.freezes), run: num(data.streak.run) };
    if (isObject(data.trip) && /^\d{4}-\d\d-\d\d$/.test(data.trip.date)) state.trip = { place: String(data.trip.place || ''), date: data.trip.date };
    if (typeof data.start === 'string') state.start = data.start;
    state.started = num(data.started);
    if (isObject(data.set) && Array.isArray(data.set.queue)) state.set = data.set;
    return state;
  }

  // ----------------------------------------------------------------- the pack
  const splitWords = text => text.normalize('NFC').match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || [];
  // "stehe auf" -> "stehe", "me levanto" -> "levanto"
  const mainWord = form => splitWords(form).reduce((a, b) => (b.length > a.length ? b : a), '').toLowerCase();

  // Adds lookups to a pack, so the rest of the app can ask simple questions of it.
  function readPack(pack) {
    const itemMap = new Map(), verbForms = new Map(), words = new Set(), capitals = new Set();
    for (const unit of pack.units) {
      for (const item of unit.items) if (!item.retired) itemMap.set(item.id, { ...item, unit: unit.id });
      for (const s of unit.sentences) if (!s.retired) itemMap.set(s.id, { ...s, pos: 'sentence', unit: unit.id });
    }
    for (const item of itemMap.values()) {
      const gender = item.pos === 'noun' && pack.genders[item.gender];
      item.full = gender ? `${gender.article} ${item.target}` : item.target;
      for (const text of [item.full, item.plural, item.participle, ...(item.present || [])]) for (const w of splitWords(text || '')) words.add(w.toLowerCase());
      if (item.pos === 'verb') for (const form of item.present) if (!verbForms.has(mainWord(form))) verbForms.set(mainWord(form), item.id);
      if (pack.capitalNouns && item.pos === 'noun') for (const w of splitWords(`${item.target} ${item.plural || ''}`)) capitals.add(w);
    }
    const articles = new Set(Object.values(pack.genders).map(g => g.article.toLowerCase()));
    return { ...pack, itemMap, verbForms, words, capitals, articles };
  }
  const english = item => (item.pos === 'noun' ? `the ${item.en[0]}` : item.en[0]);
  const exampleFor = (pack, item) => item.example || [...pack.itemMap.values()].find(s => s.pos === 'sentence' && (s.uses || []).includes(item.id)) || null;
  const unitOf = (pack, id) => pack.units.find(u => u.id === id);
  const unitItems = (pack, unit) => [...unit.items, ...unit.sentences].map(i => pack.itemMap.get(i.id)).filter(Boolean);
  const genderOf = (pack, item) => (item.pos === 'noun' ? pack.genders[item.gender] : null);

  // Makes any cards an introduced item has earned by now.
  function unlockCards(pack, state, now) {
    for (const id of Object.keys(state.introduced)) {
      const item = pack.itemMap.get(id);
      if (!item) continue;
      const add = (kind, due) => { const cardId = `${id}:${kind}`; if (!state.cards[cardId]) state.cards[cardId] = newCard(cardId, due); };
      add('rec', now);
      const rec = state.cards[`${id}:rec`], gender = genderOf(pack, item);
      if (rec.reps > 0 && rec.intervalDays >= 3) add('prod', now);
      if (gender && !gender.fixed) add('gender', addDays(state.introduced[id], 1));
      if (item.pos === 'verb' && state.seen[pack.conjugationAfter]) add('conj', now);
    }
  }
  function introduce(pack, state, id, now) {
    if (state.introduced[id]) return false;
    state.introduced[id] = now;
    today(state, now).fresh++;
    unlockCards(pack, state, now);
    return true;
  }

  // -------------------------------------------------------------------- units
  function unitStatus(pack, state, unit) {
    const items = unitItems(pack, unit), introduced = items.filter(i => state.introduced[i.id]).length;
    const solid = items.filter(i => (state.cards[`${i.id}:rec`] || {}).intervalDays >= 3).length;
    const allIntroduced = items.length ? introduced === items.length : unit.grammar.every(g => state.seen[g.id]);
    return { total: items.length, introduced, solid, allIntroduced, complete: allIntroduced && solid >= items.length * 0.8 };
  }
  // A unit opens when the one before it is complete, or by hand.
  function openUnits(pack, state) {
    const open = new Set(state.unlocked), main = pack.units.filter(u => !u.travel), travel = pack.units.find(u => u.travel);
    const start = Math.max(0, main.findIndex(u => u.id === state.start));
    main.forEach((unit, i) => {
      const before = main[i - 1];
      if (i <= start || before.optional || (open.has(before.id) && unitStatus(pack, state, before).complete)) open.add(unit.id);
    });
    if (travel && (state.trip || main.every(u => u.optional || unitStatus(pack, state, u).complete))) open.add(travel.id);
    return open;
  }
  // Where Learn new goes next: the trip first if there is one, then in order.
  function currentUnit(pack, state) {
    const open = openUnits(pack, state), hasMore = u => u && open.has(u.id) && !u.optional && !unitStatus(pack, state, u).allIntroduced;
    const travel = pack.units.find(u => u.travel), from = Math.max(0, pack.units.findIndex(u => u.id === state.start));
    if (state.trip && hasMore(travel)) return travel;
    return pack.units.slice(from).find(hasMore) || pack.units.find(hasMore) || null;
  }
  const nextClosed = (pack, state) => { const open = openUnits(pack, state); return pack.units.find(u => !open.has(u.id)) || null; };

  // ------------------------------------------------------------ building a set
  const dueCards = (pack, state, now) => Object.values(state.cards).filter(c => c.due <= now && pack.itemMap.has(c.cardId.split(':')[0]));
  // Most at risk first: the most overdue for their interval, then the shakiest.
  function byRisk(now) {
    const risk = c => (now - c.due) / DAY / Math.max(1, c.intervalDays);
    return (a, b) => risk(b) - risk(a) || a.ease - b.ease || (a.cardId < b.cardId ? -1 : 1);
  }
  function shuffle(list, random = Math.random) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
  // Keeps the order, but no more than 3 of one kind in a row where possible.
  function spread(list, kindOf) {
    const left = [...list], out = [];
    while (left.length) {
      const last = out.slice(-3).map(kindOf), stuck = last.length === 3 && last.every(k => k === last[0]);
      const at = stuck ? left.findIndex(x => kindOf(x) !== last[0]) : 0;
      out.push(left.splice(Math.max(0, at), 1)[0]);
    }
    return out;
  }
  // Counted by the calendar, not by 3 a.m. days.
  const tripDays = (state, now) => (state.trip ? Math.round((noon(state.trip.date) - new Date(now).setHours(12, 0, 0, 0)) / DAY) : null);

  function reviewQueue(pack, state, size, now, options = {}) {
    unlockCards(pack, state, now);
    const cards = dueCards(pack, state, now).sort(byRisk(now)).slice(0, size);
    // In the last two weeks before a trip, travel phrases come up extra.
    const left = tripDays(state, now), travel = pack.units.find(u => u.travel);
    if (left !== null && left >= 0 && left <= 14 && travel) {
      const extra = unitItems(pack, travel).map(i => state.cards[`${i.id}:prod`] || state.cards[`${i.id}:rec`]).filter(c => c && !cards.includes(c));
      cards.push(...shuffle(extra, options.random).slice(0, 5));
    }
    return spread(shuffle(cards, options.random).map(c => ({ type: 'card', id: c.cardId, as: pickExercise(pack, c, options) })), q => q.as);
  }

  function learnQueue(pack, state, count, now, options = {}) {
    const unit = options.unit || currentUnit(pack, state);
    if (!unit) return [];
    const queue = unit.grammar.filter(g => !state.seen[g.id]).map(g => ({ type: 'grammar', id: g.id }));
    const items = unitItems(pack, unit).filter(i => !state.introduced[i.id]).slice(0, count);
    for (let i = 0; i < items.length; i += 5) {
      const group = items.slice(i, i + 5);
      queue.push(...group.map(x => ({ type: 'intro', id: x.id })));
      queue.push(...shuffle(group, options.random).map((x, n) => ({ type: 'card', id: `${x.id}:rec`, as: n % 3 === 2 && options.listen ? 'listen' : 'choice' })));
    }
    return queue;
  }

  // A 20-question unit test: a mix of every kind of question the unit allows.
  function testQueue(pack, unit, options = {}) {
    const entries = unitItems(pack, unit).flatMap(item => {
      const gender = genderOf(pack, item), id = item.id;
      return item.pos === 'sentence' ? [{ id: `${id}:prod`, as: 'build' }] : [{ id: `${id}:rec`, as: 'choice' }, { id: `${id}:prod`, as: 'type' },
        ...(gender && !gender.fixed ? [{ id: `${id}:gender`, as: 'gender' }] : []), ...(item.pos === 'verb' && item.present ? [{ id: `${id}:conj`, as: 'blank' }] : [])];
    });
    const used = new Set();
    const picked = shuffle(entries, options.random).filter(e => { const id = e.id.split(':')[0]; return !used.has(id) && used.add(id); }).slice(0, 20);
    return spread(picked.map(e => ({ type: 'card', ...e })), q => q.as);
  }

  function pickExercise(pack, card, { listen = true, random = Math.random } = {}) {
    const [id, kind] = card.cardId.split(':');
    if (kind === 'gender') return 'gender';
    if (kind === 'conj') return 'blank';
    if (kind === 'prod') return pack.itemMap.get(id).pos === 'sentence' ? 'build' : 'type';
    return listen && card.reps > 0 && random() < 0.4 ? 'listen' : 'choice';
  }

  // Wrong choices of the same kind, from the same unit or already taught if possible.
  function distractors(pack, state, item, count, random = Math.random) {
    const meanings = new Set(item.en.map(e => e.toLowerCase())), chosen = [];
    const all = [...pack.itemMap.values()].filter(i => i.id !== item.id && i.pos === item.pos && i.full !== item.full && !i.en.some(e => meanings.has(e.toLowerCase())));
    for (const tier of [i => i.unit === item.unit, i => state.introduced[i.id], () => true]) {
      for (const i of shuffle(all.filter(tier), random)) {
        if (chosen.length === count) return chosen;
        if (!chosen.some(c => english(c) === english(i) || c.full === i.full)) chosen.push(i);
      }
    }
    return chosen;
  }

  // Turns a queue entry into something to show.
  function makeExercise(pack, state, entry, random = Math.random) {
    const [id, kind] = entry.id.split(':'), item = pack.itemMap.get(id);
    if (!item) return null;
    const base = { type: entry.as, kind, item, cardId: entry.id };
    if (entry.as === 'choice' || entry.as === 'listen') {
      const others = distractors(pack, state, item, 3, random);
      if (others.length < 2) return { ...base, type: 'flip' };
      return { ...base, options: shuffle([item, ...others], random).map(i => ({ text: english(i), right: i === item })) };
    }
    if (entry.as === 'gender') return { ...base, options: genderOptions(pack) };
    if (entry.as === 'blank') return { ...base, ...blankFor(pack, item, random) };
    if (entry.as === 'build') return { ...base, ...tilesFor(pack, item, random) };
    return base;
  }
  function genderOptions(pack) {
    return Object.entries(pack.genders).filter(([, g]) => !g.fixed).map(([key, g]) => ({ key, text: g.article, label: g.label, color: g.color }));
  }

  // A verb form to fill in: sometimes inside a known sentence, else on its own.
  function blankFor(pack, verb, random = Math.random) {
    const gaps = [], hint = `${verb.target}, ${verb.en[0]}`;
    for (const s of pack.itemMap.values()) {
      if (s.pos !== 'sentence' || !(s.uses || []).includes(verb.id)) continue;
      const word = splitWords(s.target).find(w => verb.present.some(f => f.toLowerCase() === w.toLowerCase()));
      if (word) { const at = s.target.indexOf(word); gaps.push({ before: s.target.slice(0, at), after: s.target.slice(at + word.length), answer: word, hint, meaning: s.en[0] }); }
    }
    if (gaps.length && random() < 0.5) return gaps[Math.floor(random() * gaps.length)];
    const person = verb.impersonal ? 2 : Math.floor(random() * pack.pronouns.length);
    return { before: `${pack.pronouns[person]} `, after: '', answer: verb.present[person], hint, meaning: '' };
  }

  // Tiles for a sentence, plus one or two that don't belong.
  function tilesFor(pack, sentence, random = Math.random) {
    const tiles = sentence.target.split(/\s+/).map(t => t.replace(/[.,!?;:¿¡„“"]/g, '')).filter(Boolean);
    const have = new Set(tiles.map(t => t.toLowerCase())), decoys = [];
    for (const tile of shuffle(tiles, random)) {
      const verb = pack.itemMap.get(pack.verbForms.get(tile.toLowerCase()));
      const forms = verb ? verb.present.map(mainWord) : pack.articles.has(tile.toLowerCase()) ? [...pack.articles] : [];
      const other = shuffle([...new Set(forms)], random).find(f => !have.has(f));
      if (other) { decoys.push(other); have.add(other); }
      if (decoys.length === 2) break;
    }
    if (!decoys.length) {
      const other = shuffle([...pack.itemMap.values()].filter(i => i.unit === sentence.unit && i.pos !== 'sentence' && !i.target.includes(' ') && !have.has(i.target.toLowerCase())), random)[0];
      if (other) decoys.push(other.target);
    }
    return { tiles: shuffle([...tiles, ...decoys], random) };
  }

  // ----------------------------------------------------------- checking answers
  const tidy = text => text.normalize('NFC').replace(/[’`´]/g, "'").replace(/[.,!?;:¿¡„“”"]/g, ' ').replace(/\s+/g, ' ').trim();
  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }

  // Returns { result: good | hard | again, tag, right (the text to show), note, genderMiss }.
  // options.accepted replaces the item's own answers, for a single verb form.
  function checkAnswer(pack, item, typed, options = {}) {
    const accepted = options.accepted || [item.full, ...(item.alt || [])], said = tidy(typed);
    if (!said) return { result: 'again', tag: 'unknown', right: accepted[0] };
    const score = v => ({ again: 0, hard: 2, good: 4 })[v.result] + (v.tag === 'unknown' ? 0 : 1);
    const best = accepted.map(text => ({ right: text, tag: null, ...compare(pack, item, said, tidy(text)) })).reduce((a, b) => (score(b) > score(a) ? b : a));
    if (best.result !== 'good' && item.pos !== 'sentence' && !options.accepted) {
      // Another word with the same meaning isn't a mistake.
      const twin = [...pack.itemMap.values()].find(i => i.id !== item.id && i.pos === item.pos && i.en.some(e => item.en.includes(e)) && tidy(i.full).toLowerCase() === said.toLowerCase());
      if (twin) return { result: 'good', tag: null, right: item.full, note: `${twin.full} works too. This card is for ${item.full}.` };
    }
    return best;
  }

  function compare(pack, item, said, want) {
    const a = said.split(' '), b = want.split(' '), x = said.toLowerCase().split(' '), y = want.toLowerCase().split(' ');
    const fold = text => [...text.toLowerCase()].map(c => pack.charFallbacks[c] || c).join('');
    const miss = (tag, note) => ({ result: 'again', tag, note }), close = (tag, note, more) => ({ result: 'hard', tag, note, ...more });

    if (x.join(' ') === y.join(' ')) {
      const slipped = b.some((w, i) => a[i] !== w && pack.capitals.has(w) && a[i] === w.toLowerCase());
      return slipped ? close('case', 'Nouns start with a capital letter.') : { result: 'good' };
    }
    if (fold(said) === fold(want)) return close('umlaut', 'Watch the special letters.');

    // The article is judged on its own, so one slip doesn't undo knowing the word.
    if (item.pos === 'noun' && pack.articles.has(y[0])) {
      const given = pack.articles.has(x[0]), noun = (given ? x.slice(1) : x).join(' ');
      if (noun && fold(noun) === fold(y.slice(1).join(' '))) {
        return given ? close('gender', `It is ${b[0]}, ${pack.genders[item.gender].label}.`, { genderMiss: !pack.genders[item.gender].fixed }) : close('gender', `Learn it with its article: ${want}.`);
      }
    }
    if (x.length !== y.length) return miss('unknown');
    if (x.length > 1 && [...x].sort().join(' ') === [...y].sort().join(' ')) return miss('word-order', 'Right words, different order.');
    const wrong = y.map((w, i) => i).filter(i => x[i] !== y[i]);
    if (wrong.length === 1) {
      const got = x[wrong[0]], need = y[wrong[0]], verb = pack.verbForms.get(need);
      if (verb && pack.verbForms.get(got) === verb) return miss('verb-form');
      if (pack.articles.has(got) && pack.articles.has(need)) return miss('gender');
      if (pack.words.has(got)) return miss(got.slice(0, 3) === need.slice(0, 3) ? 'ending' : 'unknown');
      if (need.length > 4 && distance(got, need) === 1) return close('typo', 'Close. Check the spelling.');
      if (need.length > 4 && got.slice(0, 4) === need.slice(0, 4)) return miss('ending');
    }
    return miss('unknown');
  }

  // ------------------------------------------------------ recording an answer
  function today(state, now) {
    const key = dayKey(now);
    return state.history[key] || (state.history[key] = { reviews: 0, right: 0, fresh: 0, ms: 0, tags: {} });
  }
  function record(pack, state, { cardId, item }, verdict, now, random) {
    const day = today(state, now), update = (id, result) => { state.cards[id] = grade(state.cards[id] || newCard(id, now), result, now, random); };
    update(cardId, verdict.result);
    if (verdict.genderMiss) update(`${item.id}:gender`, 'again');
    day.reviews++;
    if (verdict.result !== 'again') day.right++;
    if (verdict.tag) {
      day.tags[verdict.tag] = (day.tags[verdict.tag] || 0) + 1;
      state.misses.push({ id: item.id, at: now, tag: verdict.tag, result: verdict.result });
      if (state.misses.length > 200) state.misses.shift();
    }
    unlockCards(pack, state, now);
  }

  // One freeze is earned for every 7 days in a row, 2 at most. A freeze covers a missed day.
  const missedDays = (state, now) => daysBetween(noon(state.streak.last), now) - 1;
  function markDay(state, now) {
    const s = state.streak, key = dayKey(now);
    if (s.last === key) return;
    const missed = s.last ? missedDays(state, now) : Infinity;
    if (missed > s.freezes) { s.count = 0; s.run = 0; }
    else if (missed > 0) { s.freezes -= missed; s.run = 0; }
    s.count++; s.run++; s.last = key;
    if (s.run === 7) { s.run = 0; s.freezes = Math.min(2, s.freezes + 1); }
  }
  const currentStreak = (state, now) => (state.streak.last && missedDays(state, now) <= state.streak.freezes ? state.streak.count : 0);

  // ------------------------------------------------------------ placement test
  // Six questions on the unit's words, then one on a gender or verb form.
  function placementQuestions(pack, unit, { listen = true, random = Math.random } = {}) {
    const items = shuffle(unitItems(pack, unit), random), empty = newState(), make = (id, as) => makeExercise(pack, empty, { id, as }, random);
    const questions = items.slice(0, 6).map((item, i) => make(`${item.id}:rec`, listen && i % 3 === 2 ? 'listen' : 'choice'));
    const verb = items.find(i => i.pos === 'verb'), noun = items.find(i => i.pos === 'noun' && !pack.genders[i.gender].fixed);
    if (noun && (!verb || random() < 0.5)) questions.push(make(`${noun.id}:gender`, 'gender'));
    else if (verb) {
      const blank = blankFor(pack, verb, () => 0.9), forms = shuffle([...new Set(verb.present)].filter(f => f !== blank.answer), random).slice(0, 3);
      questions.push({ type: 'form', kind: 'conj', item: verb, cardId: `${verb.id}:conj`, ...blank, options: shuffle([{ text: blank.answer, right: true }, ...forms.map(text => ({ text }))], random) });
    } else questions.push(make(`${items[6].id}:rec`, 'choice'));
    return questions;
  }
  const placementResult = right => (right >= 6 ? 'pass' : right >= 4 ? 'partial' : 'fail');

  // results: [{ unit, result, right: [item ids] }]. Only ever moves items forward.
  function applyPlacement(pack, state, results, now) {
    const skipAhead = (id, days) => {
      const cardId = `${id}:rec`, card = state.cards[cardId];
      if (card && (card.reps > 0 || card.intervalDays >= days)) return;
      state.introduced[id] = state.introduced[id] || now;
      state.cards[cardId] = { ...newCard(cardId, addDays(now, days)), intervalDays: days, last: now };
    };
    for (const { unit, result, right } of results) {
      const full = unitOf(pack, unit);
      if (result === 'pass') {
        for (const item of unitItems(pack, full)) skipAhead(item.id, right.includes(item.id) ? 14 : 7);
        for (const g of full.grammar) state.seen[g.id] = state.seen[g.id] || now;
      } else if (result === 'partial') for (const id of right) skipAhead(id, 7);
    }
    const main = pack.units.filter(u => !u.travel && !u.optional), passed = new Set(results.filter(r => r.result === 'pass').map(r => r.unit));
    const first = main.find(u => !passed.has(u.id)) || main[main.length - 1];
    if (pack.units.indexOf(first) > pack.units.findIndex(u => u.id === state.start)) state.start = first.id;
    unlockCards(pack, state, now);
    return first;
  }

  // ------------------------------------------------------------------- stats
  function weakSpots(pack, state, now) {
    const items = ids => [...new Set(ids)].map(id => pack.itemMap.get(id)).filter(Boolean);
    return {
      leeches: items(Object.values(state.cards).filter(isLeech).map(c => c.cardId.split(':')[0])),
      missed: items(state.misses.filter(m => now - m.at < 7 * DAY && m.result === 'again').map(m => m.id)),
    };
  }
  const wordsKnown = (pack, state) => [...pack.itemMap.values()].filter(i => i.pos !== 'sentence' && (state.cards[`${i.id}:rec`] || {}).intervalDays >= 3);

  LT.learn = {
    DAY, KINDS, startOfDay, addDays, dayKey, noon, daysBetween, newCard, grade, isLeech, newState, cleanState, readPack, english, exampleFor, unitOf, unitItems, genderOf, unlockCards, introduce,
    unitStatus, openUnits, currentUnit, nextClosed, dueCards, byRisk, shuffle, spread, tripDays, reviewQueue, learnQueue, testQueue, makeExercise, genderOptions, blankFor, tilesFor,
    splitWords, distance, checkAnswer, record, today, markDay, currentStreak, placementQuestions, placementResult, applyPlacement, weakSpots, wordsKnown,
  };
})();
