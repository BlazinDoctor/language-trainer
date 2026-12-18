// The language side's overview screens: Learn (home), Browse, a unit, Stats, and the
// extras that start from them. The quizzes themselves are in practice.js.
(() => {
  const { store, player, learn: L, h, icon, toast } = LT;
  const { ask, askText, choices, plural, copy, download, backLink, minutesText, backupLine } = LT.ui;

  // ---------------------------------------------------------- the current pack
  const packs = new Map();
  const course = {
    all: LT_DATA.packs || [],
    get pack() {
      const { settings } = store.data, raw = course.all.find(p => p.id === settings.pack) || course.all[0];
      if (!raw) return null;
      if (!packs.has(raw.id)) {
        const pack = L.readPack(raw), deck = LT_DATA.decks.find(d => d.pack === raw.id), sounds = new Map(Object.entries(raw.sounds || {}));
        for (const i of deck ? deck.items : []) if (i.clips.answer) sounds.set(i.answer, i.clips.answer);
        packs.set(raw.id, Object.assign(pack, { soundMap: sounds, deck }));
      }
      return packs.get(raw.id);
    },
    get state() { return store.course(course.pack.id); },
    save() { if (!store.saveCourse(course.pack.id)) toast(store.problem); },
    canHear: () => course.pack.soundMap.size > 0 || LT.voicesFor(course.pack.ttsLang).length > 0,
    // What to allow in a quiz right now.
    options: () => ({ listen: store.data.settings.listening && course.canHear(), typing: store.data.settings.typing }),
    say: (text, slow) => player.say({ text, slow, lang: course.pack.ttsLang, clip: course.pack.soundMap.get(text) }),
    // Voice clips worth saving for offline: the open units and the one after.
    clips() {
      const { pack } = course;
      if (!pack || !pack.deck) return [];
      const open = L.openUnits(pack, course.state), next = L.nextClosed(pack, course.state);
      const units = pack.units.filter(u => open.has(u.id) || u === next), ids = new Set(units.flatMap(u => L.unitItems(pack, u).map(i => i.id)));
      const lines = units.flatMap(u => [...(u.stories || []).flatMap(s => s.lines.filter(x => x.target).map(x => x.target)), ...L.unitItems(pack, u).filter(i => i.pos === 'verb').flatMap(v => L.formsOf(pack, v).map(f => f.say)), ...u.grammar.flatMap(g => g.examples.map(x => x.target)), ...(u.dialogues || []).flatMap(d => d.lines.flatMap(x => (x.options ? x.options.map(o => o.target) : [x.target])))]);
      return [...pack.deck.items.filter(i => ids.has(i.id)).flatMap(i => Object.values(i.clips)), ...[...lines, ...pack.drills.map(d => d.say)].map(t => pack.soundMap.get(t)).filter(Boolean)];
    },
  };

  const hear = text => (course.canHear() ? h('span', { class: 'hear' },
    h('button', { type: 'button', class: 'icon', 'aria-label': `Play: ${text}`, title: 'Play', onclick: () => course.say(text) }, icon('sound')),
    h('button', { type: 'button', class: 'plain small', 'aria-label': `Play slowly: ${text}`, onclick: () => course.say(text, true) }, 'Slow')) : null);
  const tint = item => { const g = L.genderOf(course.pack, item); return g && g.color ? `target g-${g.color}` : 'target'; };
  const picture = item => (item && item.pic ? h('span', { class: 'pic', 'aria-hidden': 'true' }, item.pic) : null);
  const examples = list => h('div', { class: 'list' }, list.map(x => h('div', { class: 'item' }, h('span', { class: 'grow' }, h('b', { lang: course.pack.id }, x.target), h('span', { class: 'small quiet' }, x.en)), hear(x.target))));
  const grammarNote = note => h('div', {}, h('p', {}, note.body), examples(note.examples));
  // All the forms of a verb, with the part that changes picked out.
  function formsTable(verb) {
    const { pack } = course, forms = L.formsOf(pack, verb), texts = forms.map(f => f.form.split(' '));
    const common = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return a.slice(0, n); };
    const at = texts[0].length > 1 && texts[0][0].length < 4 && texts.every(t => t.length > 1 && t[0].length < 4) ? 1 : 0;
    const stem = texts.length > 1 ? texts.map(t => t[at]).reduce(common) : '';
    const shown = words => words.flatMap((w, i) => [i ? ' ' : '', i === at && stem.length > 1 ? [stem, h('mark', {}, w.slice(stem.length))] : w]);
    return h('div', { class: 'forms' }, h('p', { class: 'quiet small' }, forms.length > 1 ? `The word changes with who you mean. ${verb.target} is the basic form, the one in a dictionary.` : 'Only this form is used.'),
      h('div', { class: 'list' }, forms.map((f, i) => h('div', { class: 'item' }, h('span', { class: 'grow' }, h('b', { lang: pack.id }, f.who && `${f.who} `, shown(texts[i])), h('span', { class: 'small quiet' }, f.en)), hear(f.say)))));
  }
  // A line where each word can be tapped for its meaning, shown in the box given.
  function glossed(text, box, looked) {
    const { pack } = course;
    return h('span', { lang: pack.id }, L.glossLine(pack, text).map(p => (!p.en ? p.text : h('button', { type: 'button', class: 'w', 'aria-label': `${p.text}, show meaning`, onclick: e => {
      box.replaceChildren(h('b', { lang: pack.id }, p.text), ` ${p.en}`);
      e.currentTarget.classList.add('looked');
      if (looked && p.id) looked.add(p.id);
      if (course.canHear()) course.say(p.text);
    } }, p.text))));
  }
  const bar = (value, label) => h('div', { class: 'bar', role: 'img', 'aria-label': label }, h('i', { style: `transform:scaleX(${value})` }));

  // --------------------------------------------------------------------- Learn
  function home({ refresh, practice }) {
    const { pack, state } = course, { settings } = store.data, now = Date.now();
    L.unlockCards(pack, state, now);
    const due = L.dueCards(pack, state, now).length, unit = L.currentUnit(pack, state), closed = L.nextClosed(pack, state), size = settings.setSize;
    const saved = state.set, ready = Math.min(due, size), sets = Math.ceil(due / size), trip = L.tripDays(state, now), streak = L.currentStreak(state, now);
    const day = state.history[L.dayKey(now)];
    const begin = mode => practice.begin(mode);
    const lastUnit = unit || [...pack.units].reverse().find(u => L.unitStatus(pack, state, u).introduced) || pack.units[0];
    const status = L.unitStatus(pack, state, lastUnit);
    const start = saved ? () => practice.resume() : due ? () => begin('review') : () => begin('learn');
    const startText = saved ? 'Carry on' : due ? `Review a set of ${ready}` : unit ? 'Learn new words' : '';
    const open = () => { state.unlocked.push(closed.id); course.save(); refresh(); };
    const story = L.nextStory(pack, state), mistakes = L.mistakesWaiting(pack, state, now);
    const row = (href, title, about) => h('a', { class: 'item', href }, h('span', { class: 'grow' }, h('b', {}, title), h('span', { class: 'small quiet' }, about)), icon('go'));

    return h('div', {},
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, pack.name),
        settings.showStreak && streak > 0 && h('span', { class: 'quiet', title: 'A rest day covers a day you miss. You earn one for each week in a row, up to 2.' }, `${plural(streak, 'day')} in a row${state.streak.freezes ? `, ${plural(state.streak.freezes, 'rest day')} saved` : ''}`)),
      course.all.length > 1 && h('div', { style: 'margin:.5rem 0' }, choices(course.all.map(p => [p.id, p.name]), pack.id, id => { settings.pack = id; store.save(); refresh(); }, 'Language')),
      !course.canHear() && h('div', { class: 'note' }, h('p', { class: 'small' }, `There is no ${pack.name} voice on this device, so listening is off.`)),
      trip !== null && trip >= 0 && h('p', { class: 'quiet' }, trip === 0 ? `Your trip${state.trip.place ? ` to ${state.trip.place}` : ''} is today.` : `${plural(trip, 'day')} until ${state.trip.place || 'your trip'}.`),
      h('div', { class: 'resume' },
        h('p', {}, saved ? `You stopped partway through a set, with ${plural(saved.queue.length - saved.at, 'step')} left.`
          : due ? (ready === size ? `A set of ${size} is ready to review.` : `${plural(due, 'card')} ready to review.`)
            : unit ? (Object.keys(state.introduced).length ? 'Nothing to review right now.' : 'Start with your first words.') : 'You have started everything that is open.'),
        startText && h('button', { class: 'primary wide', onclick: start }, startText),
        h('div', { class: 'two', style: 'margin-top:.6rem' },
          h('button', { disabled: !due, onclick: () => begin('review') }, 'Review'), h('button', { disabled: !unit, onclick: () => begin('learn') }, 'Learn new')),
        sets > 3 && unit && h('p', { class: 'small quiet', style: 'margin:.7rem 0 0' }, 'A few sets are waiting. Reviewing first will make new words stick better.')),
      h('h2', {}, 'Set size'), choices([[10, '10, 2 min'], [25, '25, 5 min'], [40, '40, 8 min']], size, v => { settings.setSize = v; store.save(); refresh(); }, 'Set size'),
      h('h2', {}, 'Current unit'),
      h('a', { class: 'list block', href: `#/unit/${lastUnit.id}` }, h('b', {}, lastUnit.title), h('span', { class: 'small quiet' }, lastUnit.optional ? 'How the letters sound. You can skip it.' : `${status.introduced} of ${status.total} started, ${status.solid} sticking`),
        status.total > 0 && bar(status.introduced / status.total, 'Words started')),
      !unit && closed && h('div', { class: 'note', style: 'margin-top:.6rem' }, h('p', {}, `${closed.title} opens when most of this unit is sticking. You can also open it now.`), h('button', { onclick: open }, 'Open it now')),
      h('h2', {}, 'More practice'),
      h('div', { class: 'list' },
        story && row(`#/story/${story.unit.id}-${story.at}`, story.read ? 'Read a story again' : 'New story', `${story.story.title}. Read and listen, tap any word for its meaning`),
        mistakes && h('button', { class: 'item as-row', onclick: () => begin('mistakes') }, h('span', { class: 'grow' }, h('b', {}, 'Practice my mistakes'), h('span', { class: 'small quiet' }, 'What you missed in the last two weeks')), icon('go')),
        h('button', { class: 'item as-row', onclick: () => begin('sentences') }, h('span', { class: 'grow' }, h('b', {}, 'Sentences'), h('span', { class: 'small quiet' }, 'Tap the missing word, or put the sentence together')), icon('go')),
        h('button', { class: 'item as-row', onclick: () => begin('speak') }, h('span', { class: 'grow' }, h('b', {}, 'Speaking'), h('span', { class: 'small quiet' }, 'Say it out loud, then hear yourself next to the voice')), icon('go')),
        row(`#/deck/pack-${pack.id}`, 'Hands-free lesson', 'Listen and answer out loud. Works with the screen off.'),
        (lastUnit.dialogues || []).length > 0 && row(`#/talk/${lastUnit.id}-0`, 'Role-play', lastUnit.dialogues[0].title),
        row('#/numbers', 'Numbers', 'Hear numbers, prices, times and phone numbers'),
        row('#/worksheet', 'Worksheet', 'A page of questions, on screen or printed'),
        h('button', { class: 'item as-row', onclick: () => copy(claudePrompt(), 'Copied. Paste it into Claude, then switch to voice.') }, h('span', { class: 'grow' }, h('b', {}, 'Talk with Claude'), h('span', { class: 'small quiet' }, 'Copies a prompt with your level and the words you know')))),
      day && day.reviews > 0 && h('p', { class: 'small quiet', style: 'margin-top:1rem' }, `Today: ${plural(day.reviews, 'answer')}, ${Math.round(day.right / day.reviews * 100)}% right, ${day.fresh} new.`), backupLine());
  }

  function claudePrompt() {
    const { pack, state } = course, now = Date.now(), weak = L.weakSpots(pack, state, now), list = items => items.map(i => i.full).join(', ');
    const known = [...pack.itemMap.values()].filter(i => state.introduced[i.id] && i.pos !== 'sentence'), unit = L.currentUnit(pack, state) || pack.units[pack.units.length - 1];
    const level = known.length < 150 ? 'a complete beginner' : known.length < 400 ? 'a beginner, partway through A1' : 'around level A1';
    const talk = (unit.dialogues || [])[0];
    return `Let's practice ${pack.name} out loud. I'm ${level}. ${pack.claude || ''}

Scenario: ${talk ? `${talk.title}. You play the other person.` : 'A friendly first conversation.'}

Rules:
- Speak slowly, in short, simple ${pack.name} sentences.
- Say one thing at a time, then wait for me.
- Use mostly the words I know, listed below. Add at most one new word at a time and tell me what it means.
- When I make a mistake, say the correct version briefly, then go on.
- If I'm stuck or ask in English, help me in English, then go back to ${pack.name}.
- After about ten turns, tell me in English what went well and the two things to work on.

Grammar I'm learning now: ${unit.grammar.map(g => g.title).join('; ')}
${weak.missed.length ? `Words I missed this week, so please work them in: ${list(weak.missed.slice(0, 30))}\n` : ''}${weak.leeches.length ? `Words I keep forgetting: ${list(weak.leeches.slice(0, 20))}\n` : ''}Words I know: ${known.length ? list(known.slice(-250)) : 'only hello and thank you'}
`;
  }

  // -------------------------------------------------------------------- Browse
  const cardStatus = (state, item) => {
    const card = state.cards[`${item.id}:rec`];
    if (!state.introduced[item.id] || !card) return 'New';
    if (['rec', 'prod', 'gender', 'conj'].some(k => state.cards[`${item.id}:${k}`] && L.isLeech(state.cards[`${item.id}:${k}`]))) return 'Keeps slipping';
    return card.intervalDays >= 21 ? 'Solid' : card.intervalDays >= 3 ? 'Sticking' : 'Learning';
  };
  function itemRow(item) {
    const { pack, state } = course, more = [item.plural && `Plural: ${item.plural}`, item.present && L.formsOf(pack, item).map(f => `${f.who} ${f.form}`.trim()).join(', '), item.participle && `Past form: ${item.participle}`, item.note].filter(Boolean);
    return h('div', { class: 'item card-row' }, picture(item), h('span', { class: 'grow' }, h('b', { class: tint(item), lang: pack.id }, item.full), h('span', {}, item.en.join(', ')),
      more.map(text => h('span', { class: 'small quiet' }, text)), h('span', { class: 'small quiet' }, cardStatus(state, item))), hear(item.full), reportButton(item));
  }
  const reportButton = item => h('button', { type: 'button', class: 'plain small', 'aria-label': `Report a problem with ${item.full}`, onclick: async () => {
    const text = await askText('Report a problem', `What is wrong with "${item.full}"? Reports are kept in your backup file.`, 'Save report');
    if (!text) return;
    course.state.reports.push({ id: item.id, text, at: Date.now() });
    course.save();
    toast('Report saved.');
  } }, 'Report');

  function browse() {
    const { pack, state } = course, open = L.openUnits(pack, state), results = h('div');
    const draw = value => {
      const find = value.trim().toLowerCase();
      if (!find) {
        return results.replaceChildren(h('div', { class: 'list' }, pack.units.map(u => {
          const s = L.unitStatus(pack, state, u), main = u.optional ? 'Optional' : u.travel ? 'Travel' : `Unit ${Number(u.id.slice(-2))}`;
          return h('a', { class: 'item', href: `#/unit/${u.id}` }, h('span', { class: 'grow' }, h('b', {}, u.title), h('span', { class: 'small quiet' }, `${main}, ${s.total ? `${s.introduced} of ${s.total} started` : plural(u.grammar.length, 'note')}${open.has(u.id) ? '' : ', not open yet'}`)), icon('go'));
        })));
      }
      const hits = [...pack.itemMap.values()].filter(i => i.full.toLowerCase().includes(find) || i.en.some(e => e.toLowerCase().includes(find)));
      results.replaceChildren(h('p', { class: 'quiet small' }, hits.length > 60 ? `${hits.length} matches, showing the first 60` : plural(hits.length, 'match').replace('matchs', 'matches')), h('div', { class: 'list' }, hits.slice(0, 60).map(itemRow)));
    };
    draw('');
    return h('div', {}, h('h1', {}, 'Browse'), h('label', { class: 'field', style: 'margin:.8rem 0' }, h('span', { class: 'quiet small' }, `Search ${pack.name} or English`), h('input', { type: 'text', autocapitalize: 'off', spellcheck: 'false', oninput: e => draw(e.target.value) })), results);
  }

  function unitScreen({ refresh, practice }, id) {
    const { pack, state } = course, unit = L.unitOf(pack, id);
    if (!unit) return h('div', {}, backLink('#/browse', 'Browse'), h('h1', {}, 'Unit not found'));
    const s = L.unitStatus(pack, state, unit), open = L.openUnits(pack, state).has(id), items = L.unitItems(pack, unit), left = s.total - s.introduced;
    const fold = (title, count, make) => h('details', { ontoggle: e => { const box = e.target.querySelector('div'); if (e.target.open && !box.children.length) box.append(...[make()].flat()); } }, h('summary', {}, h('span', { class: 'grow' }, title), count && h('span', { class: 'small quiet' }, count)), h('div', { class: 'inside' }));
    return h('div', {}, backLink('#/browse', 'Browse'), h('h1', {}, unit.title),
      unit.goals.length > 0 && h('p', { class: 'quiet' }, s.complete ? 'You can now: ' : 'In this unit: ', `${unit.goals.join('. ')}.`),
      s.total > 0 && h('p', { class: 'quiet small' }, `${s.introduced} of ${s.total} started, ${s.solid} sticking${state.tests[id] ? `. Best test: ${state.tests[id]}%` : ''}`),
      h('div', { class: 'stack' },
        !open ? h('button', { class: 'primary wide', onclick: () => { state.unlocked.push(id); course.save(); refresh(); } }, 'Open this unit')
          : unit.optional ? h('button', { class: 'primary wide', onclick: () => practice.begin('sounds', unit) }, 'Go through the sounds')
            : left > 0 && h('button', { class: 'primary wide', onclick: () => practice.begin('learn', unit) }, 'Learn new words here'),
        s.total > 0 && h('div', { class: 'two' }, h('button', { onclick: async () => {
          if (left && !await ask('Take the test now?', `You haven't been taught ${left} of these yet. Guessing right won't skip them, so you'll still learn them.`, 'Take the test')) return;
          practice.begin('test', unit);
        } }, 'Unit test'), h('a', { class: 'button', href: `#/worksheet/${id}` }, 'Worksheet')),
        s.total > 0 && left > 0 && h('button', { class: 'plain', onclick: async () => {
          if (!await ask('Mark this unit as known?', `All ${left} new words and sentences will come up for review over the next week instead of being taught.`, 'Mark as known')) return;
          L.applyPlacement(pack, state, [{ unit: id, result: 'pass', right: [] }], Date.now()); course.save(); refresh();
        } }, 'I already know this unit')),
      h('div', { class: 'list', style: 'margin-top:1.4rem' },
        unit.grammar.map(g => fold(g.title, 'Note', () => grammarNote(g))),
        (unit.culture || []).length > 0 && fold('Good to know', null, () => unit.culture.map(c => h('p', {}, c))),
        items.length > 0 && fold('Words', String(unit.items.length), () => unit.items.map(i => itemRow(pack.itemMap.get(i.id)))),
        items.length > 0 && fold('Sentences', String(unit.sentences.length), () => unit.sentences.map(i => itemRow(pack.itemMap.get(i.id))))),
      (unit.stories || []).length > 0 && [h('h2', {}, 'Stories'), h('div', { class: 'list' }, unit.stories.map((story, i) => h('a', { class: 'item', href: `#/story/${id}-${i}` }, h('span', { class: 'grow' }, story.title,
        h('span', { class: 'small quiet' }, state.read[`${id}-${i}`] ? 'Read' : L.storyReady(pack, state, unit) ? 'Ready to read' : 'Best after you start half the words')), icon('go'))))],
      (unit.dialogues || []).length > 0 && [h('h2', {}, 'Role-play'), h('div', { class: 'list' }, unit.dialogues.map((d, i) => h('a', { class: 'item', href: `#/talk/${id}-${i}` }, h('span', { class: 'grow' }, d.title, state.talked[`${id}-${i}`] ? h('span', { class: 'small quiet' }, 'Done') : null), icon('go'))))]);
  }

  // --------------------------------------------------------------------- Stats
  const TAGS = { gender: 'Gender', typo: 'Spelling slips', umlaut: 'Special letters', case: 'Capital letters', 'verb-form': 'Verb forms', 'word-order': 'Word order', ending: 'Word endings', unknown: "Didn't know it" };
  function stats() {
    const { pack, state } = course, now = Date.now(), days = Array.from({ length: 14 }, (_, i) => L.addDays(now, i - 13));
    const rows = days.map(t => ({ t, ...(state.history[L.dayKey(t)] || { reviews: 0, right: 0, fresh: 0, ms: 0, tags: {} }) })), top = Math.max(1, ...rows.map(r => r.reviews));
    const all = Object.values(state.history), sum = key => all.reduce((n, r) => n + r[key], 0), tags = {};
    for (const r of all) for (const [tag, n] of Object.entries(r.tags)) tags[tag] = (tags[tag] || 0) + n;
    const known = L.wordsKnown(pack, state), weak = L.weakSpots(pack, state, now), date = t => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const tell = r => `${date(r.t)}: ${r.reviews ? `${plural(r.reviews, 'answer')}, ${Math.round(r.right / r.reviews * 100)}% right, ${r.fresh} new, ${minutesText(r.ms)}` : 'nothing'}`;
    const caption = h('p', { class: 'small quiet', 'aria-live': 'polite' }, tell(rows[13])), tile = (value, label) => h('div', {}, h('b', {}, String(value)), h('span', { class: 'small quiet' }, label));
    const most = Math.max(1, ...Object.values(tags));
    return h('div', {}, h('h1', {}, 'Stats'), h('p', { class: 'quiet' }, pack.name),
      h('div', { class: 'tiles' }, tile(known.length, 'words sticking'), tile(L.dueCards(pack, state, now).length, 'cards to review'), tile(sum('reviews') ? `${Math.round(sum('right') / sum('reviews') * 100)}%` : '-', 'right so far'), tile(L.currentStreak(state, now), state.streak.freezes ? `day streak, ${plural(state.streak.freezes, 'rest day')} saved` : 'day streak')),
      h('h2', {}, 'Answers each day'),
      top > 1 && h('p', { class: 'small quiet', style: 'margin:0 0 .3rem' }, `Busiest day: ${top}`),
      h('div', { class: 'chart', role: 'group', 'aria-label': 'Answers each day, last 14 days' }, rows.map(r => {
        const show = () => { caption.textContent = tell(r); };
        return h('button', { type: 'button', 'aria-label': tell(r), onpointerenter: show, onfocus: show, onclick: show }, h('i', { style: `height:${r.reviews / top * 100}%` }));
      })),
      h('div', { class: 'axis small quiet' }, h('span', {}, date(days[0])), h('span', {}, 'Today')), caption,
      h('details', { class: 'list' }, h('summary', {}, 'Show as a table'), h('div', { class: 'inside' }, h('table', {}, h('thead', {}, h('tr', {}, ['Day', 'Answers', 'Right', 'New', 'Time'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, [...rows].reverse().map(r => h('tr', {}, h('td', {}, date(r.t)), h('td', {}, String(r.reviews)), h('td', {}, r.reviews ? `${Math.round(r.right / r.reviews * 100)}%` : ''), h('td', {}, String(r.fresh)), h('td', {}, r.ms ? minutesText(r.ms) : ''))))))),
      h('h2', {}, 'What trips you up'),
      Object.keys(tags).length ? h('div', { class: 'stack' }, Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([tag, n]) => h('div', {}, h('div', { class: 'row small' }, h('span', { class: 'grow' }, TAGS[tag] || tag), h('span', { class: 'quiet' }, String(n))), bar(n / most, `${n}`)))) : h('p', { class: 'quiet' }, 'No mistakes recorded yet.'),
      h('h2', {}, 'Words that keep slipping'),
      weak.leeches.length ? h('div', { class: 'list' }, weak.leeches.map(item => { const x = L.exampleFor(pack, item); return h('div', {}, itemRow(item), x && h('p', { class: 'small quiet', style: 'padding:0 .9rem .75rem;margin:0' }, `${x.target} (${x.en[0] || x.en})`)); })) : h('p', { class: 'quiet' }, 'None. A word lands here after six misses.'),
      h('h2', {}, 'Words sticking'), known.length ? h('p', {}, known.map(i => i.full).join(', ')) : h('p', { class: 'quiet' }, 'Words show up here once you still know them after three days.'));
  }

  // ------------------------------------------------------- first launch, people
  function chooseLevel({ go, practice }) {
    const { pack, state } = course, begin = () => { state.started = Date.now(); course.save(); };
    return h('div', { class: 'stack' }, h('h1', {}, 'Where do you want to start?'),
      course.all.length > 1 && [h('p', { class: 'quiet' }, 'You can switch languages any time.'), choices(course.all.map(p => [p.id, p.name]), pack.id, id => { store.data.settings.pack = id; store.save(); go(); }, 'Language')],
      h('div', { class: 'modes' },
        h('button', { onclick: () => { begin(); location.hash = '#/'; go(); } }, h('b', {}, `I'm new to ${pack.name}`), h('span', { class: 'small quiet' }, 'Start from the first words')),
        h('button', { onclick: () => { begin(); practice.begin('placement'); } }, h('b', {}, 'I know some, test me'), h('span', { class: 'small quiet' }, 'Quick questions, 3 to 8 minutes, to skip what you know'))),
      h('p', { class: 'small quiet' }, 'Only here to listen to your own decks? Pick the first one, then go to Listen.'));
  }

  function whoIsIt({ picked }) {
    return h('div', { class: 'stack' }, h('h1', {}, 'Who is learning?'),
      h('div', { class: 'modes' }, store.people.list.map(p => h('button', { onclick: () => picked(p.id) }, h('b', {}, p.name)))));
  }

  // ------------------------------------------------------ settings for learning
  function reminderFile(time) {
    const [hour, minute] = time.split(':'), d = new Date(), pad = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Language Trainer//EN', 'BEGIN:VEVENT', `UID:${Date.now()}@language-trainer`, `DTSTAMP:${stamp}T000000Z`, `DTSTART:${stamp}T${hour}${minute}00`,
      'DURATION:PT5M', 'RRULE:FREQ=DAILY', `SUMMARY:${course.pack.name} practice`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Time for a quick set', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  }

  function learnSettings({ refresh, practice }) {
    const { settings } = store.data, { pack, state } = course, set = key => value => { settings[key] = value; store.save(); };
    const toggle = (key, title, about) => h('label', { class: 'item' }, h('input', { type: 'checkbox', checked: settings[key], onchange: e => { set(key)(e.target.checked); LT.applySize(); } }), h('span', { class: 'grow' }, title, about && h('span', { class: 'small quiet' }, about)));
    const me = store.people.list.find(p => p.id === store.people.current), trip = state.trip || { place: '', date: '' };
    const place = h('input', { type: 'text', value: trip.place, placeholder: 'Berlin' }), date = h('input', { type: 'date', value: trip.date }), time = h('input', { type: 'time', value: '18:00' });
    return [
      h('h2', {}, 'People'), h('p', { class: 'quiet small' }, 'Everyone has their own progress, decks and settings.'),
      store.people.list.length > 1 ? choices(store.people.list.map(p => [p.id, p.name]), me.id, id => { player.stop(); store.switchPerson(id); LT.applySize(); refresh(true); }, 'Person') : null,
      h('div', { class: 'row', style: 'margin-top:.6rem' },
        h('button', { onclick: async () => { const name = await askText('Add a person', 'They start fresh, with their own settings.', 'Add', true); if (name) { player.stop(); store.addPerson(name); LT.applySize(); location.hash = '#/'; refresh(true); } } }, 'Add a person'),
        h('button', { onclick: async () => { const name = await askText('Change name', `Now: ${me.name}`, 'Save', true); if (name) { store.renamePerson(name); refresh(); } } }, 'Change name'),
        store.people.list.length > 1 && h('button', { class: 'danger', onclick: async () => {
          if (!await ask(`Remove ${me.name}?`, 'This deletes all of their progress, decks and settings from this device. It cannot be undone.', 'Remove', true)) return;
          player.stop(); store.removePerson(me.id); LT.applySize(); refresh(true);
        } }, `Remove ${me.name}`)),
      h('h2', {}, 'How questions look'), choices([['quiz', 'One at a time'], ['worksheet', 'Worksheet']], settings.layout, set('layout'), 'Layout'),
      h('h2', {}, 'New words per sitting'), choices([[5, '5'], [10, '10'], [15, '15'], [20, '20']], settings.newPerSet, set('newPerSet'), 'New words per sitting'),
      h('h2', {}, 'Quizzes'), h('div', { class: 'list' }, toggle('autoplay', 'Say words automatically'), toggle('listening', 'Listening questions', "Turn off when you can't hear"), toggle('typing', 'Spelling questions', 'Type some answers yourself. Small misspellings still count as right.'), toggle('showStreak', 'Show days in a row'), toggle('calm', 'Less motion')),
      h('h2', {}, 'Trip'), h('p', { class: 'quiet small' }, 'Opens the travel unit now and teaches it first. The last two weeks add extra travel review.'),
      h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', { class: 'small quiet' }, 'Where'), place), h('label', { class: 'field' }, h('span', { class: 'small quiet' }, 'When'), date)),
      h('div', { class: 'row', style: 'margin-top:.6rem' }, h('button', { onclick: () => { if (!date.value) return toast('Pick a date first.'); state.trip = { place: place.value.trim(), date: date.value }; course.save(); toast('Trip saved.'); refresh(); } }, 'Save trip'),
        state.trip && h('button', { class: 'plain', onclick: () => { state.trip = null; course.save(); refresh(); } }, 'Clear trip')),
      h('h2', {}, 'Daily reminder'), h('p', { class: 'quiet small' }, 'Saves a repeating event. Open the file to add it to your calendar.'),
      h('div', { class: 'two' }, time, h('button', { onclick: () => { if (time.value) download('practice-reminder.ics', reminderFile(time.value), 'text/calendar'); } }, 'Save reminder')),
      h('h2', {}, 'Placement test'), h('p', { class: 'quiet small' }, 'Skips what you already know. It never takes progress away.'), h('button', { onclick: () => practice.begin('placement') }, `Take the ${pack.name} test`),
    ];
  }

  LT.course = course;
  Object.assign(LT.ui, { glossed, hear, tint, picture, formsTable, grammarNote, examples, reportButton, bar, learnSettings });
  Object.assign(LT.screens, { home, browse, unit: unitScreen, stats, level: chooseLevel, who: whoIsIt });
})();
