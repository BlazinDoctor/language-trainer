// Everything you answer: quick sets, the placement test, worksheets, role-play and
// number drills. The rules for what is right and what comes next are in learn.js.
(() => {
  const { store, player, learn: L, h, icon, toast, course } = LT;
  const { choices, plural, backLink, hear, tint, grammarNote, reportButton, bar } = LT.ui;

  const MOST = 60000;                         // longest time one question can add to your minutes
  let result = null;                          // the set that just finished
  let test = null;                            // the placement test under way
  let tested = null;                          // and how it went

  // Keys work while a screen's element is on the page.
  function keys(node, use) {
    const listen = event => {
      if (!node.isConnected) return removeEventListener('keydown', listen);
      if (event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]')) return;
      use(event);
    };
    addEventListener('keydown', listen);
    return node;
  }
  const focusSoon = node => requestAnimationFrame(() => node.isConnected && node.focus({ preventScroll: true }));

  // ------------------------------------------------------------- starting a set
  const practice = {
    get active() { return !!(course.pack && (course.state.set || result || test || tested)); },
    begin(mode, unit) {
      const { pack, state } = course, now = Date.now(), { settings } = store.data;
      if (player.active) player.stop();
      result = null; test = null; tested = null;
      if (mode === 'placement') { test = { at: 0, results: [], started: false }; LT.go('#/practice'); return; }
      if (mode === 'review' && settings.layout === 'worksheet') { LT.go('#/worksheet/review'); return; }
      const queue = mode === 'review' ? L.reviewQueue(pack, state, settings.setSize, now, course.options())
        : mode === 'test' ? L.testQueue(pack, unit)
          : mode === 'sounds' ? unit.grammar.map(g => ({ type: 'grammar', id: g.id }))
            : L.learnQueue(pack, state, settings.newPerSet, now, { ...course.options(), unit });
      if (!queue.length) return toast(mode === 'review' ? 'Nothing to review right now.' : 'No new words here.');
      state.started = state.started || now;
      state.set = { mode, unit: unit ? unit.id : null, queue, at: 0, asked: 0, right: 0, fresh: 0, missed: [] };
      course.save();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      LT.go('#/practice');
    },
    resume() { result = null; test = null; tested = null; if (player.active) player.stop(); LT.go('#/practice'); },
    forget() { result = null; test = null; tested = null; },
  };

  // ------------------------------------------------------------- one set
  function practiceScreen(app) {
    if (test) return placement(app);
    if (tested) return placementDone(app);
    const { pack, state } = course;
    if (!state.set) return result ? summary(app) : h('div', {}, h('h1', {}, 'No set in progress'), h('a', { class: 'button', href: '#/' }, 'Learn'));

    const fill = h('i'), count = h('span', { class: 'quiet small' }), body = h('div', { class: 'question' }), foot = h('div', { class: 'answer-area' });
    let onKey = () => {}, startedAt = Date.now();
    const node = keys(h('div', { class: 'quiz' },
      h('header', { class: 'row' }, h('a', { class: 'button plain icon', href: '#/', 'aria-label': 'Leave. Your place is saved.' }, icon('back')), h('div', { class: 'bar grow' }, fill), count),
      body, foot), event => onKey(event));

    const spend = () => { L.today(state, Date.now()).ms += Math.min(MOST, Date.now() - startedAt); };
    function advance() {
      spend();
      state.set.at++;
      course.save();
      draw();
    }
    function finish() {
      const { set } = state, now = Date.now();
      if (set.mode === 'test') state.tests[set.unit] = Math.max(state.tests[set.unit] || 0, Math.round(set.right / Math.max(1, set.asked) * 100));
      L.markDay(state, now);
      result = { ...set, streak: L.currentStreak(state, now) };
      state.set = null;
      course.save();
      app.go();
    }
    const nextButton = (text, use) => {
      const button = h('button', { class: 'primary wide', onclick: use }, text);
      onKey = event => { if (event.key === 'Enter' && !event.repeat && event.target.tagName !== 'BUTTON' && event.target.tagName !== 'A') { event.preventDefault(); use(); } };
      focusSoon(button);
      return button;
    };

    function draw() {
      const { set } = state;
      if (set.at >= set.queue.length) return finish();
      startedAt = Date.now();
      fill.style.transform = `scaleX(${set.at / set.queue.length})`;
      count.textContent = `${set.at + 1} of ${set.queue.length}`;
      onKey = () => {};
      scrollTo(0, 0);
      const entry = set.queue[set.at];
      if (entry.type === 'grammar') return drawGrammar(entry);
      if (entry.type === 'intro') return drawIntro(entry);
      if (entry.as === 'listen' && !course.options().listen) entry.as = 'choice';
      const exercise = L.makeExercise(pack, state, entry);
      if (!exercise) return advance();
      drawExercise(body, foot, exercise, verdict => drawVerdict(exercise, entry, verdict), use => { onKey = use; });
    }

    function drawGrammar(entry) {
      const note = pack.units.flatMap(u => u.grammar).find(g => g.id === entry.id), unit = pack.units.find(u => u.grammar.includes(note));
      if (!note) return advance();
      const first = unit.grammar[0] === note && (unit.culture || []).length > 0;
      body.replaceChildren(h('h1', {}, note.title), grammarNote(note), ...(first ? [h('h2', {}, 'Good to know'), ...unit.culture.map(c => h('p', { class: 'quiet' }, c))] : []));
      foot.replaceChildren(nextButton('Next', () => { state.seen[note.id] = state.seen[note.id] || Date.now(); L.unlockCards(pack, state, Date.now()); advance(); }));
    }

    function drawIntro(entry) {
      const item = pack.itemMap.get(entry.id);
      if (!item) return advance();
      const example = item.pos !== 'sentence' && L.exampleFor(pack, item), gender = L.genderOf(pack, item);
      const facts = [gender && gender.label, item.plural && `plural: ${item.plural}`, item.participle && `past form: ${item.participle}`].filter(Boolean).join(', ');
      body.replaceChildren(h('p', { class: 'quiet small' }, item.pos === 'sentence' ? 'New sentence' : 'New word'), word(item), h('p', { class: 'meaning' }, item.en.join(', ')),
        ...[facts && h('p', { class: 'quiet small' }, facts), item.note && h('p', { class: 'quiet' }, item.note),
          item.present && h('details', { class: 'list' }, h('summary', {}, 'All forms'), h('div', { class: 'inside' }, pack.pronouns.map((p, i) => h('p', { lang: pack.id }, `${p} ${item.present[i]}`)))),
          example && h('div', { class: 'note' }, h('p', {}, h('b', { lang: pack.id }, example.target)), h('p', { class: 'quiet small' }, [].concat(example.en)[0]), hear(example.target))].filter(Boolean));
      foot.replaceChildren(nextButton('Next', () => { if (L.introduce(pack, state, item.id, Date.now())) state.set.fresh++; advance(); }));
      if (store.data.settings.autoplay && course.canHear()) course.say(item.full);
    }

    function drawVerdict(exercise, entry, verdict) {
      const { item } = exercise, { set } = state, isTest = set.mode === 'test';
      onKey = () => {};
      const settle = result => {
        const final = { ...verdict, result };
        if (result !== verdict.result && result !== 'again' && result !== 'hard') { final.tag = null; final.genderMiss = false; }
        // A test only moves cards you have already started.
        if (!isTest || state.cards[entry.id]) L.record(pack, state, exercise, final, Date.now());
        if (!entry.again) { set.asked++; if (result !== 'again') set.right++; }
        if (result === 'again') {
          if (!set.missed.includes(item.id)) set.missed.push(item.id);
          if (!isTest) set.queue.splice(Math.min(set.queue.length, set.at + 5), 0, { ...entry, again: true });
        }
        advance();
      };
      const leech = ['rec', 'prod', 'gender', 'conj'].some(k => state.cards[`${item.id}:${k}`] && L.isLeech(state.cards[`${item.id}:${k}`]));
      const example = item.pos !== 'sentence' && (verdict.result === 'again' || leech) && L.exampleFor(pack, item);
      const words = { good: 'Right', hard: 'Nearly', again: 'Not quite' };
      const full = exercise.type === 'blank' ? `${exercise.before}${exercise.answer}${exercise.after}`.trim() : item.full;
      const overrule = exercise.options ? null : verdict.result === 'good' ? null : h('button', { onclick: () => settle('good') }, 'Count it as right');
      foot.replaceChildren(h('div', { class: `verdict ${verdict.result}`, role: 'status' },
        h('p', {}, h('b', {}, verdict.label || words[verdict.result])),
        h('div', { class: 'row' }, h('span', { class: 'grow' }, h('b', { class: `shown ${tint(item)}`, lang: pack.id }, full), h('span', { class: 'quiet', style: 'display:block' }, exercise.type === 'blank' && exercise.meaning ? exercise.meaning : item.en.join(', '))), hear(full)),
        verdict.said && verdict.result !== 'good' && h('p', { class: 'small quiet' }, 'You wrote: ', h('span', { lang: pack.id }, verdict.said)), verdict.note && h('p', { class: 'small' }, verdict.note), leech && item.note && h('p', { class: 'small quiet' }, item.note),
        example && h('p', { class: 'small quiet' }, `${example.target} (${[].concat(example.en)[0]})`)),
      nextButton('Next', () => settle(verdict.result)),
      h('div', { class: 'row small-buttons' }, verdict.result === 'good' && h('button', { onclick: () => settle('easy') }, 'Too easy'), overrule, reportButton(item)));
      if (store.data.settings.autoplay && course.canHear() && exercise.type !== 'listen' && (exercise.kind !== 'rec' || exercise.type === 'flip')) course.say(full);
      foot.scrollIntoView({ block: 'nearest' });
    }

    draw();
    return node;
  }

  const word = item => h('div', { class: 'word' }, h('span', { class: tint(item), lang: course.pack.id }, item.full), hear(item.full));

  // ------------------------------------------------------------- one question
  // Fills body and foot, then calls done(verdict) once.
  function drawExercise(body, foot, exercise, done, setKeys) {
    const { pack } = course, { item, type } = exercise, auto = store.data.settings.autoplay && course.canHear();
    const answer = (right, wrongTag) => done(right ? { result: 'good', tag: null } : { result: 'again', tag: wrongTag });

    if (['choice', 'listen', 'gender', 'form'].includes(type)) {
      const bare = item.target, isGender = type === 'gender';
      body.replaceChildren(h('p', { class: 'quiet' }, { choice: 'What does it mean?', listen: 'What did you hear?', gender: 'Which one goes with it?', form: `Which form fits? (${exercise.hint})` }[type]),
        type === 'listen' ? h('button', { class: 'big-sound', 'aria-label': 'Play it again', onclick: () => course.say(item.full) }, icon('sound'))
          : type === 'form' ? h('div', { class: 'word', lang: pack.id }, `${exercise.before}…${exercise.after}`)
            : isGender ? h('div', { class: 'word', lang: pack.id }, bare) : word(item),
        isGender ? h('p', { class: 'quiet' }, item.en[0]) : '');
      const isRight = option => (isGender ? option.key === item.gender : !!option.right);
      const buttons = exercise.options.map((option, i) => h('button', { class: option.color ? `g-${option.color}` : '', onclick: () => {
        buttons.forEach((b, n) => { b.disabled = true; if (isRight(exercise.options[n])) b.classList.add('is-right'); });
        if (!isRight(option)) buttons[i].classList.add('is-wrong');
        answer(isRight(option), isGender ? 'gender' : type === 'form' ? 'verb-form' : 'unknown');
      } }, h('span', { class: 'key', 'aria-hidden': 'true' }, String(i + 1)), option.text));
      body.append(h('div', { class: isGender ? 'options in-row' : 'options' }, buttons));
      foot.replaceChildren();
      setKeys(event => { const button = buttons[Number(event.key) - 1]; if (button && !button.disabled) { event.preventDefault(); button.click(); } });
      if (type === 'listen' || (type === 'choice' && auto)) course.say(item.full);
      return;
    }

    if (type === 'type' || type === 'blank') {
      const blank = type === 'blank', input = h('input', { type: 'text', lang: pack.id, autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': `Your answer in ${pack.name}` });
      const hint = item.pos === 'noun' && !blank ? 'With its article' : '';
      let used = false, over = false;
      const send = give => {
        if (over || (!give && !input.value.trim())) return input.focus();
        over = true;
        input.disabled = true;
        const verdict = give ? { result: 'again', tag: 'unknown', label: 'Here it is' } : L.checkAnswer(pack, item, input.value, blank ? { accepted: [exercise.answer] } : {});
        if (!give) verdict.said = input.value.trim();
        done(used && verdict.result === 'good' ? { ...verdict, result: 'hard', label: 'Right, with a hint' } : verdict);
      };
      const help = h('button', { type: 'button', onclick: () => {
        used = true;
        const full = blank ? exercise.answer : item.full, bare = !blank && L.genderOf(pack, item) ? full.indexOf(' ') + 1 : 0;
        input.value = full.slice(0, bare + 2);
        help.disabled = true;
        input.focus();
      } }, 'Hint');
      body.replaceChildren(h('p', { class: 'quiet' }, blank ? `Fill the gap: ${exercise.hint}` : `Say it in ${pack.name}`),
        blank ? h('div', { class: 'word', lang: pack.id }, `${exercise.before}…${exercise.after}`) : h('div', { class: 'word' }, L.english(item)),
        ...[blank && exercise.meaning && h('p', { class: 'quiet' }, exercise.meaning), !blank && item.en.length > 1 && h('p', { class: 'quiet' }, item.en.slice(1).join(', ')), hint && h('p', { class: 'quiet small' }, hint)].filter(Boolean));
      foot.replaceChildren(h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); send(false); } }, input, letterRow(input),
        h('button', { class: 'primary wide' }, 'Check'), h('div', { class: 'two' }, help, h('button', { type: 'button', onclick: () => send(true) }, "I don't know"))));
      setKeys(() => {});
      focusSoon(input);
      return;
    }

    if (type === 'build') {
      const picked = [], line = h('div', { class: 'tiles line', 'aria-label': 'Your sentence', 'aria-live': 'polite' }), pool = h('div', { class: 'tiles' });
      const check = h('button', { class: 'primary wide', onclick: () => {
        [...line.children, ...pool.children, check, skip].forEach(b => { b.disabled = true; });
        const said = picked.map(i => exercise.tiles[i]).join(' ');
        done({ ...L.checkAnswer(pack, item, said), said });
      } }, 'Check');
      const skip = h('button', { class: 'wide', onclick: () => { [...pool.children, check, skip].forEach(b => { b.disabled = true; }); done({ result: 'again', tag: 'unknown', label: 'Here it is' }); } }, "I don't know");
      const draw = () => {
        line.replaceChildren(...picked.map((i, at) => h('button', { lang: pack.id, onclick: () => { picked.splice(at, 1); draw(); } }, exercise.tiles[i])));
        pool.replaceChildren(...exercise.tiles.map((text, i) => h('button', { lang: pack.id, disabled: picked.includes(i), onclick: () => { picked.push(i); draw(); } }, text)));
        check.disabled = !picked.length;
      };
      draw();
      body.replaceChildren(h('p', { class: 'quiet' }, 'Put the sentence together. Not every word belongs.'), h('div', { class: 'word' }, item.en[0]), line, pool);
      foot.replaceChildren(check, skip);
      setKeys(event => {
        if (event.key === 'Backspace' && picked.length) { event.preventDefault(); picked.pop(); draw(); }
        else if (event.key === 'Enter' && event.target.tagName !== 'BUTTON' && picked.length) { event.preventDefault(); check.click(); }
      });
      return;
    }

    // Flip card: you judge it yourself.
    body.replaceChildren(h('p', { class: 'quiet' }, 'What does it mean?'), word(item));
    const reveal = h('button', { class: 'primary wide', onclick: () => {
      body.append(h('p', { class: 'meaning' }, item.en.join(', ')));
      foot.replaceChildren(h('div', { class: 'two' }, h('button', { onclick: () => answer(false, 'unknown') }, "Didn't know it"), h('button', { onclick: () => answer(true) }, 'Knew it')));
    } }, 'Show the answer');
    foot.replaceChildren(reveal);
    setKeys(() => {});
    if (auto) course.say(item.full);
  }

  // The pack's own letters, for keyboards that don't have them.
  function letterRow(input) {
    return h('div', { class: 'letters' }, course.pack.specialChars.map(letter => h('button', { type: 'button', 'aria-label': `Type ${letter}`, onpointerdown: e => e.preventDefault(), onclick: () => {
      input.setRangeText(letter, input.selectionStart, input.selectionEnd, 'end');
      input.focus();
    } }, letter)));
  }

  function summary(app) {
    const { pack, state } = course, set = result, now = Date.now(), due = L.dueCards(pack, state, now).length, size = store.data.settings.setSize;
    const tomorrow = Object.values(state.cards).filter(c => c.due > now && c.due <= L.addDays(now, 1)).length, missed = set.missed.map(id => pack.itemMap.get(id)).filter(Boolean);
    const unit = L.currentUnit(pack, state), done = pack.units.find(u => u.items.length && !(u.id in state.tests) && L.unitStatus(pack, state, u).complete), unitTest = set.mode === 'test';
    const again = mode => practice.begin(mode);
    return h('div', { class: 'stack' }, h('h1', {}, unitTest ? `Unit test: ${Math.round(set.right / Math.max(1, set.asked) * 100)}%` : set.mode === 'sounds' ? 'Sounds done' : 'Set done'),
      set.asked > 0 && h('p', {}, `${set.right} of ${set.asked} right the first time${set.fresh ? `, ${plural(set.fresh, 'new word')}` : ''}.`),
      h('p', { class: 'quiet' }, due ? (due >= size ? `Another set of ${size} is ready.` : `${plural(due, 'card')} still ready.`) : tomorrow ? `Nothing left to review. ${plural(tomorrow, 'card')} for tomorrow so far.` : 'Nothing left to review.',
        store.data.settings.showStreak && set.streak > 1 ? ` ${plural(set.streak, 'day')} in a row.` : ''),
      h('div', { class: 'two' }, due ? h('button', { class: 'primary', onclick: () => again('review') }, 'Review more') : h('button', { class: 'primary', disabled: !unit, onclick: () => again('learn') }, 'Learn new'),
        h('a', { class: 'button', href: '#/', onclick: () => practice.forget() }, 'Done')),
      done && !unitTest && h('div', { class: 'note' }, h('p', {}, `${done.title} is sticking. There's a 20-question test if you want to check.`), h('button', { onclick: () => practice.begin('test', done) }, 'Take the test')),
      missed.length > 0 && [h('h2', {}, 'Worth another look'), h('div', { class: 'list' }, missed.map(item => h('div', { class: 'item' }, h('span', { class: 'grow' }, h('b', { class: tint(item), lang: pack.id }, item.full), h('span', { class: 'quiet small' }, item.en.join(', '))), hear(item.full))))]);
  }

  // --------------------------------------------------------- placement test
  function placement(app) {
    const { pack, state } = course, units = pack.units.filter(u => !u.travel && !u.optional);
    if (!test.started) {
      const pick = h('select', {}, units.map((u, i) => h('option', { value: String(i) }, `Unit ${i + 1}: ${u.title}`)));
      return h('div', { class: 'stack' }, backLink('#/', 'Learn'), h('h1', {}, `${pack.name} test`),
        h('p', {}, 'Seven quick questions per unit. It stops when the units get too hard.'),
        h('p', { class: 'quiet' }, "If you don't know one, say so. Lucky guesses would skip words you still need."),
        h('label', { class: 'field' }, h('span', { class: 'quiet small' }, 'Start at'), pick),
        h('button', { class: 'primary wide', onclick: () => { test.started = true; test.at = Number(pick.value); ask(); app.go(); } }, 'Start the test'));
    }
    function ask() { Object.assign(test, { questions: L.placementQuestions(pack, units[test.at], course.options()), q: 0, misses: 0, right: [], score: 0 }); }

    const body = h('div', { class: 'question' }), foot = h('div', { class: 'answer-area' }), count = h('span', { class: 'quiet small' }), fill = h('i');
    let onKey = () => {};
    const node = keys(h('div', { class: 'quiz' }, h('header', { class: 'row' }, h('button', { class: 'plain', onclick: end }, 'Stop'), h('div', { class: 'bar grow' }, fill), count), body, foot), event => onKey(event));
    function end() {
      const before = state.start, first = L.applyPlacement(pack, state, test.results, Date.now());
      if (!before && !state.start) state.start = first.id;
      course.save();
      tested = { results: test.results, first };
      test = null;
      app.go();
    }
    function next(good) {
      const question = test.questions[test.q];
      if (good) { test.score++; if (question.kind === 'rec') test.right.push(question.item.id); } else test.misses++;
      test.q++;
      if (test.misses < 3 && test.q < test.questions.length) return draw();
      const outcome = L.placementResult(test.score);
      test.results.push({ unit: units[test.at].id, result: outcome, right: test.right, score: test.score });
      const failedTwice = test.results.slice(-2).filter(r => r.result === 'fail').length === 2;
      if (failedTwice || test.at + 1 >= units.length) return end();
      test.at++;
      ask();
      draw();
    }
    function draw() {
      const question = test.questions[test.q];
      count.textContent = units[test.at].title;
      fill.style.transform = `scaleX(${test.q / test.questions.length})`;
      drawExercise(body, foot, question, verdict => setTimeout(() => node.isConnected && test && next(verdict.result !== 'again'), 350), use => { onKey = use; });
      const unsure = h('button', { class: 'wide', onclick: () => next(false) }, "I don't know");
      foot.replaceChildren(unsure);
      // One answer per question, whichever way it was given.
      body.querySelectorAll('.options button').forEach(b => b.addEventListener('click', () => { unsure.disabled = true; }));
    }
    draw();
    return node;
  }

  function placementDone(app) {
    const { pack, state } = course, units = pack.units.filter(u => !u.travel && !u.optional), names = { pass: 'Known', partial: 'Partly known', fail: 'To learn' };
    const pick = h('select', { onchange: () => { state.start = pick.value; course.save(); } }, units.map((u, i) => h('option', { value: u.id }, `Unit ${i + 1}: ${u.title}`)));
    pick.value = units.some(u => u.id === state.start) ? state.start : tested.first.id;
    return h('div', { class: 'stack' }, h('h1', {}, 'Test done'),
      tested.results.length ? h('div', { class: 'stack' }, tested.results.map(r => h('div', {}, h('div', { class: 'row small' }, h('span', { class: 'grow' }, L.unitOf(pack, r.unit).title), h('span', { class: 'quiet' }, names[r.result])), bar(r.score / 7, `${r.score} of 7 right`)))) : h('p', { class: 'quiet' }, 'You stopped before finishing a unit, so nothing changed.'),
      h('p', { class: 'quiet' }, 'Words from units you know come back for one review in a week or two, in case the test missed a gap.'),
      h('label', { class: 'field' }, h('span', {}, 'Start learning from'), pick),
      h('button', { class: 'primary wide', onclick: () => { practice.forget(); location.hash = '#/'; } }, 'Continue'));
  }

  // -------------------------------------------------------------- worksheets
  function worksheetCards(from) {
    const { pack, state } = course, now = Date.now();
    if (from === 'review') return L.reviewQueue(pack, state, Math.min(15, store.data.settings.setSize), now, course.options()).map(q => q.id);
    const unit = L.unitOf(pack, from), started = [...pack.itemMap.values()].filter(i => state.introduced[i.id]);
    const left = L.shuffle(unit ? L.unitItems(pack, unit) : started.length >= 15 ? started : L.unitItems(pack, L.currentUnit(pack, state) || pack.units.find(u => u.items.length)));
    const take = (count, kind, fits) => { const ids = []; for (let i = 0; i < left.length && ids.length < count;) if (fits(left[i])) ids.push(`${left.splice(i, 1)[0].id}:${kind}`); else i++; return ids; };
    const hasGender = i => i.pos === 'noun' && !pack.genders[i.gender].fixed;
    return [...take(3, 'conj', i => i.pos === 'verb'), ...take(4, 'gender', hasGender), ...take(3, 'prod', i => i.pos !== 'sentence'), ...take(5, 'rec', i => i.pos !== 'sentence')];
  }

  function worksheet(app, from) {
    const { pack, state } = course, cards = worksheetCards(from).map(id => ({ id, kind: id.split(':')[1], item: pack.itemMap.get(id.split(':')[0]) }));
    const of = kind => cards.filter(c => c.kind === kind), questions = [], key = [];
    if (!cards.length) return h('div', {}, backLink('#/', 'Learn'), h('h1', {}, 'Worksheet'), h('p', { class: 'quiet' }, 'Nothing to review right now.'), h('a', { class: 'button', href: '#/worksheet' }, 'Make a practice worksheet'));
    const mark = h('div', { class: 'mark', role: 'status' });
    const field = label => h('input', { type: 'text', lang: pack.id, 'aria-label': label, autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', onfocus: e => { lastField = e.target; } });
    let lastField = null;
    // Each question knows whether it was answered and how to mark itself.
    const add = (card, node, read, right) => { const after = h('div', { class: 'mark' }); node.append(after); questions.push({ card, node, read, right, after }); return node; };
    const section = (title, about, rows) => { if (!rows.length) return null; key.push(h('h3', {}, title), h('ol', {}, rows.map(r => h('li', {}, r.answer)))); return h('section', {}, h('h2', {}, title), h('p', { class: 'quiet small' }, about), rows.extra, h('ol', {}, rows.map(r => r.node))); };

    const matches = [];
    const recs = of('rec');
    for (let at = 0; at < recs.length; at += 8) {
      const group = recs.slice(at, at + 8), meanings = L.shuffle([...new Set(group.map(c => L.english(c.item)))]), letter = i => String.fromCharCode(65 + i);
      const rows = group.map(card => {
        const right = meanings.indexOf(L.english(card.item)), select = h('select', { class: 'screen-only', 'aria-label': `Meaning of ${card.item.full}` }, h('option', { value: '' }, 'Pick'), meanings.map((m, i) => h('option', { value: String(i) }, `${letter(i)}. ${m}`)));
        const node = add(card, h('li', {}, h('div', { class: 'ws-row' }, h('b', { lang: pack.id }, card.item.full), select, h('span', { class: 'print-only rule' }))), () => select.value && (Number(select.value) === right ? { result: 'good', tag: null } : { result: 'again', tag: 'unknown' }), L.english(card.item));
        return { node, answer: `${card.item.full}: ${letter(right)}` };
      });
      rows.extra = h('ul', { class: 'bank' }, meanings.map((m, i) => h('li', {}, h('b', {}, `${letter(i)}.`), ` ${m}`)));
      matches.push(section(recs.length > 8 ? `Match the words, part ${at / 8 + 1}` : 'Match the words', 'Find the meaning of each one.', rows));
    }
    const blanks = of('conj').map(card => {
      const gap = L.blankFor(pack, card.item), input = field(`Missing form of ${gap.hint}`);
      return { answer: `${gap.before}${gap.answer}${gap.after}`, node: add(card, h('li', {}, h('div', { class: 'ws-row', lang: pack.id }, gap.before, input, gap.after), h('span', { class: 'quiet small' }, `(${gap.hint})`)), () => input.value.trim() && L.checkAnswer(pack, card.item, input.value, { accepted: [gap.answer] }), gap.answer) };
    });
    const translate = of('prod').map(card => {
      const input = field(`${L.english(card.item)} in ${pack.name}`);
      return { answer: card.item.full, node: add(card, h('li', {}, h('div', { class: 'ws-row wide-field' }, h('span', {}, L.english(card.item)), input)), () => input.value.trim() && L.checkAnswer(pack, card.item, input.value), card.item.full) };
    });
    const circles = of('gender').map(card => {
      let picked = null;
      const options = L.genderOptions(pack), box = h('span', { class: 'circle', role: 'group', 'aria-label': `Article for ${card.item.target}` }, options.map(o => h('button', { type: 'button', 'aria-pressed': 'false', onclick: e => { picked = o.key; [...box.children].forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, o.text)));
      return { answer: card.item.full, node: add(card, h('li', {}, h('div', { class: 'ws-row' }, box, h('b', { lang: pack.id }, card.item.target), h('span', { class: 'quiet small' }, card.item.en[0]))), () => picked && (picked === card.item.gender ? { result: 'good', tag: null } : { result: 'again', tag: 'gender' }), card.item.full) };
    });

    const started = Date.now();
    function check() {
      const answers = questions.map(q => q.read());
      if (!answers.some(Boolean)) return toast('Answer at least one first.');
      const now = Date.now();
      let right = 0, asked = 0;
      questions.forEach((q, i) => {
        const verdict = answers[i], said = !verdict ? 'Not answered' : verdict.result === 'good' ? 'Right' : verdict.result === 'hard' ? 'Nearly' : 'Not quite';
        q.node.classList.add(verdict ? verdict.result : 'blank');
        q.node.querySelectorAll('input, select, button').forEach(f => { f.disabled = true; });
        q.after.textContent = verdict && verdict.result === 'good' ? said : `${said}: ${q.right}`;
        if (!verdict) return;
        asked++;
        if (verdict.result !== 'again') right++;
        if (state.cards[q.card.id]) L.record(pack, state, { cardId: q.card.id, item: q.card.item }, verdict, now);
      });
      L.today(state, now).ms += Math.min(MOST * 10, now - started);
      L.markDay(state, now);
      state.started = state.started || now;
      course.save();
      const more = from === 'review' ? L.dueCards(pack, state, now).length : 1;
      mark.replaceChildren(h('p', {}, h('b', {}, `${right} of ${asked} right.`)), h('div', { class: 'two' }, more ? h('button', { class: 'primary', onclick: () => app.go() }, 'Another one') : null, h('a', { class: 'button', href: '#/' }, 'Done')));
      letters.remove(); checkButton.remove();
      scrollTo(0, 0);
      mark.scrollIntoView({ block: 'center' });
    }
    const typing = blanks.length + translate.length > 0;
    const letters = h('div', { class: 'letters screen-only' }, typing ? pack.specialChars.map(c => h('button', { type: 'button', 'aria-label': `Type ${c}`, onpointerdown: e => e.preventDefault(), onclick: () => { if (!lastField || lastField.disabled) return; lastField.setRangeText(c, lastField.selectionStart, lastField.selectionEnd, 'end'); lastField.focus(); } }, c)) : []);
    const checkButton = h('button', { class: 'primary wide screen-only', onclick: check }, 'Check my work');
    const unit = L.unitOf(pack, from);
    return h('div', { class: 'worksheet' }, h('div', { class: 'screen-only' }, backLink(unit ? `#/unit/${unit.id}` : '#/', unit ? unit.title : 'Learn')),
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, `${pack.name} worksheet`), h('button', { class: 'screen-only', onclick: () => print() }, 'Print')),
      h('p', { class: 'print-only' }, 'Name ______________________    Date ______________'),
      mark, matches, section('Fill in the blank', 'Write the right form of the verb.', blanks), section('Translate', `Write it in ${pack.name}. Include the article for nouns.`, translate), section('Circle the article', 'Pick the one that goes with the noun.', circles),
      h('div', { class: 'ws-foot' }, letters, checkButton), h('div', { class: 'print-only key' }, h('h2', {}, 'Answer key'), key));
  }

  // --------------------------------------------------------------- role-play
  function talk(app, id) {
    const { pack, state } = course, cut = id.lastIndexOf('-'), unit = L.unitOf(pack, id.slice(0, cut)), scene = unit && (unit.dialogues || [])[Number(id.slice(cut + 1))];
    if (!scene) return h('div', {}, backLink('#/', 'Learn'), h('h1', {}, 'Scene not found'));
    const log = h('div', { class: 'talk', 'aria-live': 'polite' }), turn = h('div', { class: 'answer-area' }), auto = store.data.settings.autoplay && course.canHear();
    let at = 0, right = 0, asked = 0, onKey = () => {};
    const node = keys(h('div', {}, backLink(`#/unit/${unit.id}`, unit.title), h('h1', {}, scene.title),
      h('label', { class: 'item', style: 'padding-inline:0' }, h('input', { type: 'checkbox', checked: true, onchange: e => log.classList.toggle('no-english', !e.target.checked) }), h('span', {}, 'Show the English')), log, turn), event => onKey(event));
    const line = (who, x) => { const row = h('div', { class: `bubble ${who}` }, h('span', { class: 'small quiet' }, who === 'you' ? 'You' : 'Them'), h('b', { lang: pack.id }, x.target), h('span', { class: 'english quiet small' }, x.en), hear(x.target)); log.append(row); return row; };
    async function next() {
      onKey = () => {};
      turn.replaceChildren();
      let last = Promise.resolve();
      while (at < scene.lines.length && !scene.lines[at].options) {
        await last;
        if (!node.isConnected && at) return;
        const spoken = scene.lines[at++];
        line('them', spoken);
        if (auto) last = course.say(spoken.target);
      }
      if (at >= scene.lines.length) {
        state.talked[id] = Date.now();
        course.save();
        const others = unit.dialogues.length > 1 ? (Number(id.slice(cut + 1)) + 1) % unit.dialogues.length : -1;
        turn.replaceChildren(h('p', {}, `End of the scene. ${right} of ${asked} right.`), h('div', { class: 'two' }, h('button', { onclick: () => app.go() }, 'Play it again'), others >= 0 ? h('a', { class: 'button', href: `#/talk/${unit.id}-${others}` }, 'Next scene') : h('a', { class: 'button', href: '#/' }, 'Done')));
        turn.scrollIntoView({ block: 'nearest' });
        return;
      }
      const options = L.shuffle(scene.lines[at].options);
      const buttons = options.map((option, i) => h('button', { lang: pack.id, onclick: () => choose(option) }, h('span', { class: 'key', 'aria-hidden': 'true' }, String(i + 1)), option.target));
      turn.replaceChildren(h('p', { class: 'quiet' }, 'What do you say?'), h('div', { class: 'options' }, buttons));
      onKey = event => { const button = buttons[Number(event.key) - 1]; if (button) { event.preventDefault(); button.click(); } };
      turn.scrollIntoView({ block: 'nearest' });
    }
    function choose(option) {
      const good = scene.lines[at].options.find(o => o.correct);
      asked++;
      at++;
      if (option.correct) right++;
      const row = line('you', good);
      if (!option.correct) row.before(h('div', { class: 'verdict again' }, h('p', {}, h('b', { lang: pack.id }, option.target), h('span', { class: 'quiet' }, ` (${option.en})`)), h('p', {}, option.feedback || 'That does not fit here.')));
      turn.replaceChildren(h('button', { class: 'primary wide', onclick: next }, 'Next'));
      onKey = event => { if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') { event.preventDefault(); next(); } };
      if (auto) course.say(good.target);
      focusSoon(turn.firstChild);
      turn.scrollIntoView({ block: 'nearest' });
    }
    next();
    return node;
  }

  // ------------------------------------------------------------- number drills
  const DRILLS = { number: ['Numbers', '42'], price: ['Prices', '3.50'], time: ['Times', '14:30'], phone: ['Phone', '555123'] };
  let drillKind = 'number';
  function sameNumber(kind, typed, answer) {
    const text = typed.trim().replace(/[€$]/g, '').trim();
    if (!/\d/.test(text)) return false;
    if (kind === 'price') return Number(text.replace(',', '.')) === Number(answer);
    if (kind === 'time') { const m = text.match(/^(\d{1,2})(?:\D+(\d{2})|(\d{2}))?$/); return !!m && `${Number(m[1])}:${m[2] || m[3] || '00'}` === answer; }
    return (kind === 'phone' ? text.replace(/\D/g, '') : String(Number(text))) === answer;
  }
  function numbers() {
    const { pack } = course, body = h('div', { class: 'stack' });
    let right = 0, asked = 0, current = null;
    const pick = () => { const list = pack.drills.filter(d => d.kind === drillKind && d !== current); current = list[Math.floor(Math.random() * list.length)]; };
    function draw() {
      const { say, answer, show } = current;
      const input = h('input', { type: 'text', inputmode: drillKind === 'number' || drillKind === 'phone' ? 'numeric' : 'text', autocomplete: 'off', placeholder: DRILLS[drillKind][1], 'aria-label': 'What you heard' });
      const out = h('div', { 'aria-live': 'polite' });
      let done = false;
      const next = () => { pick(); draw(); };
      const check = () => {
        if (done) return next();
        if (!input.value.trim()) return input.focus();
        done = true; asked++;
        const good = sameNumber(drillKind, input.value, answer);
        if (good) right++;
        input.disabled = true;
        button.textContent = 'Next';
        out.replaceChildren(h('div', { class: `verdict ${good ? 'good' : 'again'}` }, h('p', {}, h('b', {}, good ? 'Right' : 'Not quite')), h('p', { class: 'shown', lang: pack.id }, show)), h('p', { class: 'quiet small' }, `${right} of ${asked} right`));
        focusSoon(button);
      };
      const button = h('button', { class: 'primary wide' }, 'Check');
      body.replaceChildren(h('button', { class: 'big-sound', 'aria-label': 'Play it again', onclick: () => course.say(say) }, icon('sound')), h('button', { class: 'wide', onclick: () => course.say(say, true) }, 'Play slowly'),
        h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); check(); } }, input, button), out);
      course.say(say);
      focusSoon(input);
    }
    const start = kind => { drillKind = kind; current = null; right = 0; asked = 0; pick(); draw(); };
    const node = h('div', {}, backLink('#/', 'Learn'), h('h1', {}, 'Numbers'), h('p', { class: 'quiet' }, 'Listen, then type it in digits.'),
      course.canHear() ? [choices(Object.entries(DRILLS).map(([k, [name]]) => [k, name]), drillKind, start, 'Kind'), h('div', { style: 'height:1rem' }), body] : h('p', {}, `This needs a ${pack.name} voice, and there isn't one on this device.`));
    if (course.canHear()) start(drillKind);
    return node;
  }

  LT.practice = practice;
  LT.sameNumber = sameNumber;
  Object.assign(LT.screens, { practice: practiceScreen, worksheet, talk, numbers });
})();
