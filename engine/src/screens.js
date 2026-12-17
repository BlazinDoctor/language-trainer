// Every screen of the app. A screen is a function that returns an element.
(() => {
  const { store, player, offline } = LT;
  const studio = globalThis.LT_STUDIO || null;      // set only when the app runs from the PC

  // ------------------------------------------------------------ small helpers
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
    return node;
  }
  const ICONS = {
    play: 'M7 4.5v15l12-7.5z', pause: 'M8 5v14M16 5v14', next: 'M5 5v14l10-7zM19 5v14', replay: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5',
    stop: 'M6 6h12v12H6z', back: 'M15 5l-7 7 7 7', go: 'M9 5l7 7-7 7', decks: 'M4 8h16v12H4zM6.5 4h11', add: 'M12 5v14M5 12h14',
    settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5', computer: 'M3 5h18v11H3zM8 20h8', sound: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
    flag: 'M6 21V4h11l-2.5 4L17 12H6', learn: 'M2.5 9L12 4.5 21.5 9 12 13.5zM6.5 11v5c3 2.4 8 2.4 11 0v-5', browse: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20.5 20.5',
    stats: 'M5 20v-7M12 20V5M19 20v-10', listen: 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H4zM17 14h3v6h-3z',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  const minutesText = ms => ms < 60000 ? 'under a minute' : `${Math.round(ms / 60000)} min`;
  function when(time) {
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86400000);
    const at = new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return days === 0 ? `Today, ${at}` : days === 1 ? `Yesterday, ${at}` : `${new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${at}`;
  }
  let toastTimer;
  function toast(message) {
    const box = document.getElementById('toast');
    box.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.textContent = ''; }, 4000);
  }
  function ask(question, detail, yes, danger) {
    return new Promise(done => {
      const box = h('dialog', { onclose: () => { box.remove(); done(box.returnValue === 'yes'); } },
        h('form', { method: 'dialog', class: 'stack' }, h('h2', { style: 'margin-top:0' }, question), h('p', { class: 'quiet' }, detail),
          h('div', { class: 'row' }, h('button', { value: 'yes', class: danger ? 'danger' : 'primary' }, yes), h('button', { value: 'no', autofocus: true }, 'Cancel'))));
      document.body.append(box);
      box.showModal();
    });
  }
  // Like ask, with a box to type in. Gives back the text, or nothing if cancelled.
  function askText(question, detail, yes, short) {
    const field = h(short ? 'input' : 'textarea', { type: short ? 'text' : null, maxlength: short ? '30' : '500', 'aria-label': question, style: short ? null : 'min-height:6rem;font:inherit' });
    return new Promise(done => {
      const box = h('dialog', { onclose: () => { box.remove(); done(box.returnValue === 'yes' ? field.value.trim() : ''); } },
        h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); if (field.value.trim()) box.close('yes'); else field.focus(); } }, h('h2', { style: 'margin-top:0' }, question), h('p', { class: 'quiet' }, detail), field,
          h('div', { class: 'row' }, h('button', { class: 'primary' }, yes), h('button', { type: 'button', onclick: () => box.close('') }, 'Cancel'))));
      document.body.append(box);
      box.showModal();
      field.focus();
    });
  }
  async function copy(text, message) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const area = h('textarea', { style: 'position:fixed;opacity:0' });
      area.value = text;
      document.body.append(area);
      area.select();
      const worked = document.execCommand('copy');
      area.remove();
      if (!worked) return toast("This browser didn't allow copying.");
    }
    toast(message);
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  const pickFile = (accept, use) => {
    const input = h('input', { type: 'file', accept, onchange: async () => { if (input.files[0]) use(await input.files[0].text(), input.files[0].name); } });
    input.click();
  };
  async function api(path, body = {}) {
    const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'X-Studio': studio }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({ error: 'The app on this PC was restarted. Reload the page.' }));
    if (result.error) throw new Error(result.error);
    return result;
  }
  function choices(options, current, choose, label) {
    const box = h('div', { class: options.length === 4 ? 'choices four' : 'choices', role: 'group', 'aria-label': label });
    const draw = value => box.replaceChildren(...options.map(([key, text]) =>
      h('button', { type: 'button', 'aria-pressed': String(key === value), onclick: () => { choose(key); draw(key); box.children[options.findIndex(o => o[0] === key)].focus(); } }, text)));
    draw(current);
    return box;
  }
  const backLink = (href, text) => h('a', { class: 'button plain', href, style: 'margin-left:-.5rem' }, icon('back'), text);

  // --------------------------------------------------------- facts about a deck
  const MODES = {
    learn: ['Learn', 'Question, answer, answer again. For the first time through.'],
    recall: ['Recall', 'Question, a pause to answer out loud, then the answer.'],
    read: ['Read-through', 'Answers only, in order, like a podcast.'],
  };
  const LENGTHS = [[5, '5 min'], [10, '10 min'], [20, '20 min'], [30, '30 min'], [0, 'Keep going']];
  const groupsOf = deck => [...new Set(deck.items.map(i => i.group))];
  const groupName = group => group || 'Other cards';
  const hasClips = deck => deck.items.every(i => i.clips && i.clips.prompt && i.clips.answer);
  function tally(deck, items = deck.items) {
    const saved = store.progress(deck.id).items;
    return { total: items.length, heard: items.filter(i => saved[i.id] && saved[i.id].heardCount).length, hard: items.filter(i => saved[i.id] && saved[i.id].hard).length };
  }
  const tallyLine = t => [`${t.heard} of ${t.total} heard`, t.hard ? h('span', { class: 'hard-text' }, ` · ${t.hard} hard`) : ''];

  // Browsers can clear a site's storage, so nudge after a week without a backup.
  function backupLine() {
    const { data } = store, starts = [...Object.values(data.progress).flatMap(p => p.sessions.map(s => s.at)), ...LT.course.all.map(p => store.course(p.id).started).filter(Boolean)];
    if (!starts.length || Date.now() - (data.lastExport || Math.min(...starts)) < 7 * 86400000) return null;
    return h('p', { class: 'small', style: 'margin-top:1rem' },
      h('span', { class: 'quiet' }, data.lastExport ? 'Your last backup is over a week old. ' : 'Your progress has never been backed up. '), h('a', { href: '#/settings' }, 'Back up'));
  }

  function startLesson(deck, choice) {
    const groups = choice.groups && choice.groups.filter(g => deck.items.some(i => groupName(i.group) === g));
    const items = groups && groups.length ? deck.items.filter(i => groups.includes(groupName(i.group))) : deck.items;
    const progress = store.progress(deck.id);
    progress.last = { mode: choice.mode, minutes: choice.minutes, repeat: choice.repeat, groups: groups && groups.length ? groups : null };
    store.data.lastDeck = deck.id;
    store.save();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    player.start({ deck, items, choice: progress.last, mode: choice.mode, minutes: choice.minutes, repeat: choice.repeat, startAfter: progress.readAfter });
    location.hash = '#/play';
  }
  const lengthText = minutes => minutes ? `${minutes} minutes` : 'keep going';

  // -------------------------------------------------------------------- screens
  function welcome({ done }) {
    return h('div', { class: 'stack' },
      h('h1', {}, 'Language Trainer'),
      h('p', {}, 'Pick a size that is comfortable to read. You can change it later in Settings.'),
      sizePicker(),
      h('div', { class: 'note' }, h('p', { style: 'font-size:1.3rem' }, 'How do you say: the table?'), h('p', { class: 'quiet' }, 'This is how big questions will look.')),
      h('button', { class: 'primary wide', onclick: () => { store.data.welcomed = true; store.save(); done(); } }, 'Continue'));
  }

  const offlineLine = () => !offline.available || offline.saved >= offline.total ? ''
    : offline.busy ? `Saving voices for offline use: ${offline.saved} of ${offline.total}`
      : `${offline.total - offline.saved} voice clips aren't saved for offline yet. They will be when you're back online.`;

  function decks({ decks: all }) {
    const last = all.find(d => d.id === store.data.lastDeck), choice = last && store.progress(last.id).last;
    const row = deck => h('a', { class: 'item', href: `#/deck/${deck.id}` },
      h('span', { class: 'grow' }, h('b', {}, deck.title),
        h('span', { class: 'small quiet' }, tallyLine(tally(deck))),
        hasClips(deck) ? null : h('span', { class: 'small quiet' }, 'Built-in voice, screen stays on')),
      icon('go'));
    const section = (title, list) => list.length ? [h('h2', {}, title), h('div', { class: 'list' }, list.map(row))] : null;
    return h('div', {},
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Listen'), h('a', { class: 'button', href: '#/edit/new' }, icon('add'), 'Add a deck')),
      h('p', { class: 'quiet' }, 'Hands-free lessons. It asks, you answer out loud, then you hear the answer.'),
      choice && h('div', { class: 'resume' },
        h('p', {}, h('b', {}, last.title), h('br'), h('span', { class: 'quiet' }, `${MODES[choice.mode][0]}, ${lengthText(choice.minutes)}${choice.groups ? `, ${choice.groups.length === 1 ? choice.groups[0] : plural(choice.groups.length, 'group')}` : ''}`)),
        h('button', { class: 'primary wide', onclick: () => startLesson(last, choice) }, icon('play'), 'Start again')),
      section('Languages', all.filter(d => d.pack)),
      section('Topics', all.filter(d => !d.pack)),
      h('p', { id: 'offline-line', class: 'small quiet', style: 'margin-top:1rem' }, offlineLine()),
      backupLine());
  }

  function deckScreen({ decks: all, refresh, reloadDecks }, id) {
    const deck = all.find(d => d.id === id);
    if (!deck) return h('div', {}, backLink('#/listen', 'Listen'), h('h1', {}, 'Deck not found'), h('p', { class: 'quiet' }, 'It may have been removed.'));
    const progress = store.progress(deck.id), groups = groupsOf(deck).map(groupName), all_ = tally(deck);
    const choice = { mode: all_.heard ? 'recall' : 'learn', minutes: 10, repeat: !!deck.pack, groups: null, ...(progress.last || {}) };
    let picked = new Set(choice.groups ? choice.groups.filter(g => groups.includes(g)) : groups);
    if (!picked.size) picked = new Set(groups);
    const itemsIn = () => deck.items.filter(i => picked.has(groupName(i.group)));

    const startButton = h('button', { class: 'primary wide', onclick: () => startLesson(deck, { ...choice, groups: picked.size === groups.length ? null : [...picked] }) });
    const extra = h('div'), boxes = [];
    const draw = () => {
      const t = tally(deck, itemsIn());
      startButton.disabled = !t.total;
      startButton.replaceChildren(icon('play'), t.total ? `Start ${MODES[choice.mode][0]}` : 'Pick a group');
      const after = choice.mode === 'read' && progress.readAfter && deck.items.find(i => i.id === progress.readAfter);
      extra.replaceChildren(...[
        choice.mode === 'recall' && h('label', { class: 'item', style: 'padding-inline:0' },
          h('input', { type: 'checkbox', checked: choice.repeat, onchange: e => { choice.repeat = e.target.checked; } }), h('span', {}, 'Say the answer twice')),
        choice.mode === 'recall' && t.total > 0 && !t.heard && h('p', { class: 'small quiet' }, "You haven't heard these cards yet. Learn plays the answers first."),
        after && h('div', { class: 'row small' }, h('span', { class: 'quiet grow' }, `Carries on after "${after.prompt}"`),
          h('button', { class: 'plain', onclick: () => { progress.readAfter = null; store.save(); draw(); } }, 'Start from the top')),
      ].filter(Boolean));
      boxes.forEach((box, i) => { box.checked = picked.has(groups[i]); });
      everything.checked = picked.size === groups.length;
    };
    const everything = h('input', { type: 'checkbox', onchange: e => { picked = new Set(e.target.checked ? groups : []); draw(); } });
    const groupRows = groups.map(group => {
      const box = h('input', { type: 'checkbox', onchange: e => { picked[e.target.checked ? 'add' : 'delete'](group); draw(); } });
      boxes.push(box);
      return h('label', { class: 'item' }, box, h('span', { class: 'grow' }, group, h('span', { class: 'small quiet' }, tallyLine(tally(deck, deck.items.filter(i => groupName(i.group) === group))))));
    });
    const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'Mode' });
    const drawModes = () => modes.replaceChildren(...Object.entries(MODES).map(([key, [name, about]]) =>
      h('button', { 'aria-pressed': String(choice.mode === key), onclick: e => { choice.mode = key; drawModes(); draw(); modes.children[Object.keys(MODES).indexOf(key)].focus(); } }, h('b', {}, name), h('span', { class: 'small quiet' }, about))));

    const cardRow = item => {
      const saved = progress.items[item.id] || {};
      const flag = h('button', { class: 'icon', title: 'Hard', 'aria-label': `Hard: ${item.prompt}`, 'aria-pressed': String(!!saved.hard), onclick: () => {
        const now = store.item(deck.id, item.id);
        now.hard = !now.hard;
        store.save();
        flag.setAttribute('aria-pressed', String(now.hard));
      } }, icon('flag'));
      return h('div', { class: 'item card-row' },
        h('span', { class: 'grow' }, item.prompt, h('span', { class: 'answer', style: 'display:block' }, item.answer),
          item.note && h('span', { class: 'small quiet' }, item.note),
          saved.heardCount ? h('span', { class: 'small quiet' }, `Heard ${plural(saved.heardCount, 'time')}`) : null),
        h('button', { class: 'icon', title: 'Play', 'aria-label': `Play: ${item.prompt}`, onclick: () => player.active ? toast('Stop the lesson to play a single card.') : player.preview(item, deck) }, icon('sound')), flag);
    };
    const cards = groups.map(group => {
      const list = deck.items.filter(i => groupName(i.group) === group), body = h('div', { class: 'list', style: 'border-width:1px 0 0;border-radius:0' });
      return h('details', { ontoggle: e => { if (e.target.open && !body.children.length) body.append(...list.map(cardRow)); } },
        h('summary', {}, h('span', { class: 'grow' }, group), h('span', { class: 'small quiet' }, plural(list.length, 'card'))), body);
    });

    const recent = progress.sessions.slice(-8).reverse(), totalMs = progress.sessions.reduce((sum, s) => sum + s.ms, 0);
    const text = () => { const own = store.data.imported.find(d => d.id === deck.id); return own ? own.text : LT.deckToText(deck); };
    const canEdit = deck.source === 'added' || (deck.source === 'built-in' && studio);
    const remove = async () => {
      const fromPc = deck.source === 'built-in';
      if (!await ask(`Remove ${deck.title}?`, fromPc ? 'Its folder moves to "removed-decks", so you can put it back.' : 'This deletes the deck and its history from this browser. It cannot be undone.', 'Remove', true)) return;
      if (player.active && player.lesson.deck.id === deck.id) player.stop();
      try {
        if (fromPc) await api('remove', { id: deck.id });
        else { store.data.imported = store.data.imported.filter(d => d.id !== deck.id); delete store.data.progress[deck.id]; store.save(); }
      } catch (error) { return toast(error.message); }
      location.hash = '#/listen';
      if (fromPc) location.reload(); else reloadDecks();
    };

    draw(); drawModes();
    return h('div', {},
      backLink('#/listen', 'Listen'),
      h('h1', {}, deck.title),
      h('p', { class: 'quiet' }, tallyLine(all_)),
      hasClips(deck) ? null : h('div', { class: 'note' }, h('p', { class: 'small' }, studio && deck.source === 'built-in'
        ? ['Some of this deck has no recorded voice yet. ', h('a', { href: '#/computer' }, 'Make it on the Computer tab'), '.']
        : "This deck has no recorded voice, so it uses this device's built-in one. Keep the screen on while it plays.")),
      h('h2', {}, 'Mode'), modes, extra,
      h('h2', {}, 'Length'), choices(LENGTHS, choice.minutes, v => { choice.minutes = v; }, 'Length'),
      groups.length > 1 && [h('h2', {}, 'Groups'), h('div', { class: 'list' }, h('label', { class: 'item' }, everything, h('b', { class: 'grow' }, 'All groups')), groupRows)],
      h('div', { class: 'sticky' }, startButton),
      h('h2', {}, 'Cards'), h('div', { class: 'list' }, cards),
      h('h2', {}, 'History'),
      recent.length ? [h('p', { class: 'quiet small' }, `${plural(progress.sessions.length, 'lesson')}, ${minutesText(totalMs)} in total`),
        h('div', { class: 'list' }, recent.map(s => h('div', { class: 'item' }, h('span', { class: 'grow' }, when(s.at),
          h('span', { class: 'small quiet' }, `${MODES[s.mode][0]}, ${minutesText(s.ms)}, ${plural(s.heard, 'card')}${s.fresh ? `, ${s.fresh} new` : ''}`))))),
        h('button', { class: 'plain danger', onclick: async () => {
          if (!await ask('Clear the history?', `Every card in ${deck.title} goes back to new, and its Hard flags are cleared. This cannot be undone.`, 'Clear history', true)) return;
          delete store.data.progress[deck.id]; store.save(); refresh();
        } }, 'Clear history')] : h('p', { class: 'quiet' }, 'No lessons yet.'),
      deck.pack ? null : [h('h2', {}, 'This deck'), h('div', { class: 'row' },
        canEdit ? h('a', { class: 'button', href: `#/edit/${deck.id}` }, 'Edit') : h('button', { onclick: () => { saveDraft('new', LT.deckToText({ ...deck, title: `${deck.title} (my copy)` })); location.hash = '#/edit/new'; } }, 'Make my own copy'),
        h('button', { onclick: () => copy(text(), 'Deck text copied.') }, 'Copy text'),
        h('button', { onclick: () => download(`${deck.id}.txt`, text(), 'text/plain') }, 'Save as file'),
        canEdit && h('button', { class: 'danger', onclick: remove }, 'Remove'))]);
  }

  // ------------------------------------------------------------- deck editor
  // Unsaved text survives leaving the screen.
  const draftKey = id => `lt.draft.${id}`;
  const readDraft = id => { try { return sessionStorage.getItem(draftKey(id)); } catch { return null; } };
  const saveDraft = (id, text) => { try { text === null ? sessionStorage.removeItem(draftKey(id)) : sessionStorage.setItem(draftKey(id), text); } catch { /* storage is off */ } };

  function editor({ decks: all, reloadDecks }, id) {
    const isNew = id === 'new', deck = all.find(d => d.id === id), own = store.data.imported.find(d => d.id === id);
    if (!isNew && !own && !(deck && deck.source === 'built-in' && studio)) return deckScreen({ decks: all }, id);
    const area = h('textarea', { id: 'deck-text', spellcheck: 'false', autocapitalize: 'sentences', oninput: () => { saveDraft(id, area.value); clearTimeout(timer); timer = setTimeout(check, 250); } });
    const result = h('div'), saveButton = h('button', { class: 'primary wide', onclick: save }, 'Save deck');
    let timer, toPc = !!studio && !own;

    const start = isNew ? LT.TEMPLATE : own ? own.text : null;
    area.value = readDraft(id) || start || '';
    if (start === null && !readDraft(id)) api('text', { id }).then(r => { area.value = r.text; check(); }, e => toast(e.message));

    function goToLine(number) {
      const lines = area.value.split('\n'), from = lines.slice(0, number - 1).join('\n').length + (number > 1 ? 1 : 0);
      area.focus();
      area.setSelectionRange(from, from + (lines[number - 1] || '').length);
      area.scrollTop = Math.max(0, (number - 5) * parseFloat(getComputedStyle(area).lineHeight));
    }
    function check() {
      const untouched = area.value.trim() === LT.TEMPLATE.trim() || !area.value.trim();
      const { deck: made, issues } = LT.parseDeck(area.value), errors = issues.filter(i => i.level === 'error').length;
      saveButton.disabled = !!errors;
      if (untouched) return result.replaceChildren(h('p', { class: 'quiet small' }, 'Each card is a Q: line and an A: line.'));
      result.replaceChildren(
        h('p', { class: errors ? '' : 'quiet' }, errors ? `Fix ${plural(errors, 'problem')} to save. ${plural(made.items.length, 'card')} read so far.` : `${plural(made.items.length, 'card')} in ${plural(groupsOf(made).length, 'group')}, ready to save.`),
        issues.length ? h('div', { class: 'list issues' }, issues.map(i => h('button', { class: i.level, onclick: () => goToLine(i.line) }, h('b', {}, `Line ${i.line}`), h('span', {}, i.text)))) : '');
    }
    async function save() {
      const text = area.value, { deck: made, issues } = LT.parseDeck(text);
      if (issues.some(i => i.level === 'error')) return check();
      if (!toPc) {
        if (own) own.text = text;
        else {
          id = LT.freeId(LT.slug(made.title), all);
          store.data.imported.push({ id, text, ids: {}, added: Date.now() });
        }
        if (!store.save()) return toast(store.problem);
        saveDraft(isNew ? 'new' : id, null);
        reloadDecks();
        store.save();
        location.hash = `#/deck/${id}`;
        return toast('Deck saved.');
      }
      saveButton.disabled = true;
      try {
        const sent = await api('save', { id: isNew ? null : id, text, ids: own ? own.ids : null });
        if (!sent.ok) { saveButton.disabled = false; return toast(sent.issues[0].text); }
        saveDraft(id, null);
        if (own) { store.data.imported = store.data.imported.filter(d => d !== own); store.save(); }
        const { voiceMaker, decks: list } = await api('status');
        const missing = list.find(d => d.id === sent.id).missing;
        if (voiceMaker && missing) { await api('start', { name: 'audio' }); afterJob(`#/deck/${sent.id}`); location.hash = '#/computer'; }
        else { location.hash = `#/deck/${sent.id}`; location.reload(); }
      } catch (error) { saveButton.disabled = false; toast(error.message); }
    }
    function insertCard() {
      const gap = area.value.trim() ? `${area.value.trimEnd()}\n\n` : '';
      area.value = `${gap}Q: \nA: \n`;
      saveDraft(id, area.value);
      const at = gap.length + 3;
      area.focus(); area.setSelectionRange(at, at); area.scrollTop = area.scrollHeight;
      check();
    }
    check();
    return h('div', { class: 'stack' },
      isNew ? backLink('#/listen', 'Listen') : backLink(`#/deck/${id}`, deck ? deck.title : 'Deck'),
      h('h1', {}, isNew ? 'Add a deck' : 'Edit deck'),
      isNew && h('div', { class: 'list' },
        h('div', { class: 'item' }, h('span', { class: 'grow' }, h('b', {}, 'Make one with Claude'), h('span', { class: 'small quiet' }, 'Copies instructions. Paste them into Claude, add your notes, then paste the deck it writes below.')),
          h('button', { onclick: () => copy(LT.CLAUDE_PROMPT, 'Copied. Paste it into Claude and add your notes at the end.') }, 'Copy')),
        h('div', { class: 'item' }, h('span', { class: 'grow' }, h('b', {}, 'Import a file'), h('span', { class: 'small quiet' }, 'A deck saved as a .txt file')),
          h('button', { onclick: () => pickFile('.txt,text/plain', text => { area.value = text; saveDraft(id, text); check(); area.scrollIntoView({ block: 'center' }); }) }, 'Choose'))),
      h('label', { class: 'field', for: 'deck-text' }, h('span', {}, isNew ? 'Or paste or type it here' : 'Deck text')), area,
      h('div', { class: 'row' }, h('button', { onclick: insertCard }, icon('add'), 'Add a card'),
        h('button', { class: 'plain', onclick: () => { saveDraft(id, null); if (start === null) return api('text', { id }).then(r => { area.value = r.text; check(); }, e => toast(e.message)); area.value = start; check(); } }, isNew ? 'Start over' : 'Undo my changes')),
      result,
      studio && (isNew || own) && h('label', { class: 'item', style: 'padding-inline:0' },
        h('input', { type: 'checkbox', checked: toPc, onchange: e => { toPc = e.target.checked; } }),
        h('span', {}, "Save it in this PC's decks folder", h('span', { class: 'small quiet' }, 'It gets a natural recorded voice that plays with the screen off.'))),
      saveButton,
      h('details', { class: 'list' }, h('summary', {}, 'What each line does'), h('div', { class: 'small', style: 'padding:.8rem .9rem' },
        [['# Deck:', 'The title. Goes at the top.'], ['# Prompt voice: / # Answer voice:', 'Languages to speak, like en-US, de-DE or es-MX.'], ['## Group:', 'Starts a section you can pick on its own.'],
          ['Q: and A:', 'One card. Keep answers under 25 words.'], ['Say:', 'How to read the line above it out loud, for formulas and symbols.'], ['Note:', 'Shown on screen, never spoken.'], ['Pause:', 'Seconds to wait on this card.']]
          .map(([key, about]) => h('p', {}, h('b', {}, key), h('br'), h('span', { class: 'quiet' }, about))))));
  }

  // ------------------------------------------------------------------ lesson
  function play({ go }) {
    const { lesson } = player;
    if (!player.active && !player.finished) return h('div', {}, h('h1', {}, 'Nothing is playing'), h('p', { class: 'quiet' }, 'Pick a deck to start a lesson.'), h('a', { class: 'button', href: '#/listen' }, 'Listen'));
    if (player.finished) return summary({ go });
    const fill = () => h('i'), bar = fill(), waitBar = fill();
    const time = h('span', { class: 'clock' }), group = h('p', { class: 'quiet small', style: 'margin:0' }), question = h('div', { class: 'ask' });
    const reply = h('div', { class: 'reply' }), note = h('p', { class: 'quiet note-line', style: 'margin:0' }), state = h('p', { class: 'quiet small', style: 'margin:0;text-align:center' });
    const turn = h('div', { class: 'turn' }, 'Your turn', h('div', { class: 'bar' }, waitBar));
    const hard = h('button', { onclick: () => player.setHard(true) }, icon('flag'), 'Hard'), got = h('button', { onclick: () => player.setHard(false) }, 'Got it');
    const toggle = h('button', { class: 'primary', onclick: () => player.toggle() });
    let shown = '';
    const update = tick => {
      const { item, phase, elapsed } = player;
      time.textContent = lesson.minutes ? `${clock(elapsed)} of ${lesson.minutes}:00` : clock(elapsed);
      bar.style.transform = `scaleX(${lesson.minutes ? Math.min(1, elapsed / (lesson.minutes * LT.MINUTE)) : 0})`;
      if (phase === 'pause') waitBar.style.transform = `scaleX(${player.pauseTotal ? player.pauseLeft / player.pauseTotal : 0})`;
      if (tick) return;
      toggle.replaceChildren(icon(player.playing ? 'pause' : 'play'), player.playing ? 'Pause' : 'Play');
      state.textContent = player.blocked ? 'Your browser paused the sound. Tap Play.' : player.speech ? "Using the built-in voice. Keep the screen on." : '';
      if (!item) { reply.replaceChildren(h('span', { class: 'turn' }, 'Getting ready')); return; }
      const answerShown = lesson.mode === 'read' ? phase !== 'group' : phase === 'answer' || phase === 'gap';
      const key = [item.id, phase, answerShown].join();
      if (key !== shown) {
        shown = key;
        group.textContent = item.group || '';
        question.textContent = lesson.mode === 'read' && phase === 'group' ? item.group : item.prompt;
        reply.replaceChildren(answerShown ? item.answer : phase === 'pause' ? turn : '');
        note.textContent = answerShown && item.note || '';
      }
      const isHard = !!(store.progress(lesson.deck.id).items[item.id] || {}).hard;
      hard.className = isHard ? 'is-hard' : '';
      hard.setAttribute('aria-pressed', String(isHard));
      got.disabled = !isHard;
    };
    const off = player.onChange(tick => {
      if (!node.isConnected) return off();
      if (player.finished) return go();
      if (!player.active) { location.hash = `#/deck/${lesson.deck.id}`; return; }
      update(tick);
    });
    const node = h('div', { class: 'playing' },
      h('header', {}, h('a', { class: 'button plain icon', href: `#/deck/${lesson.deck.id}`, 'aria-label': 'Back, lesson keeps playing' }, icon('back')),
        h('span', { class: 'grow' }, h('b', {}, lesson.deck.title), h('span', { class: 'quiet small', style: 'display:block' }, `${MODES[lesson.mode][0]}, `, time))),
      lesson.minutes ? h('div', { class: 'bar' }, bar) : null,
      h('div', { class: 'now' }, group, question, reply, note), state,
      h('div', { class: 'two' }, hard, got),
      h('div', { class: 'transport' }, h('button', { onclick: () => player.replay() }, icon('replay'), 'Again'), toggle, h('button', { onclick: () => player.skip() }, icon('next'), 'Skip')),
      h('button', { class: 'stop wide', onclick: () => player.stop() }, icon('stop'), 'Stop'));
    update();
    return node;
  }

  function summary() {
    const { lesson, heard, fresh, elapsed } = player, { deck } = lesson, items = [...new Set(heard)];
    const row = item => {
      const flag = h('button', { class: 'icon', 'aria-label': `Hard: ${item.prompt}`, title: 'Hard', 'aria-pressed': String(store.item(deck.id, item.id).hard), onclick: () => {
        const saved = store.item(deck.id, item.id);
        saved.hard = !saved.hard; store.save();
        flag.setAttribute('aria-pressed', String(saved.hard));
      } }, icon('flag'));
      return h('div', { class: 'item card-row' }, h('span', { class: 'grow' }, item.prompt, h('span', { class: 'answer', style: 'display:block' }, item.answer)), flag);
    };
    return h('div', { class: 'stack' }, h('h1', {}, 'Lesson done'),
      h('p', { class: 'quiet' }, `${deck.title}: ${minutesText(elapsed)}, ${plural(items.length, 'card')}${fresh ? `, ${fresh} new` : ''}.`),
      h('div', { class: 'two' }, h('button', { class: 'primary', onclick: () => { player.stop(); startLesson(deck, lesson.choice); } }, icon('play'), 'Go again'), h('a', { class: 'button', href: `#/deck/${deck.id}` }, 'Back to deck')),
      items.length ? [h('h2', {}, 'What you heard'), h('p', { class: 'quiet small' }, 'Flag a card to hear it twice as often.'), h('div', { class: 'list' }, items.map(row))] : null);
  }

  // ---------------------------------------------------------------- settings
  function applySize() {
    const { uiSize, calm } = store.data.settings;
    Object.assign(document.documentElement.dataset, { size: uiSize, calm: String(calm) });
  }
  const sizePicker = () => choices([['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']], store.data.settings.uiSize,
    v => { store.data.settings.uiSize = v; store.save(); applySize(); }, 'Text and button size');

  function settings(app) {
    const { decks: all, refresh, reloadDecks, install } = app;
    const { data } = store, set = key => value => { data.settings[key] = value; store.save(); };
    const languages = [...new Set(all.flatMap(d => [d.voices.prompt, d.voices.answer].map(LT.langKey)))];
    const voiceBox = h('div', { class: 'stack' });
    const drawVoices = () => voiceBox.replaceChildren(...languages.map(lang => {
      const list = LT.voicesFor(lang);
      const select = h('select', { onchange: e => { if (e.target.value) data.settings.voices[lang] = e.target.value; else delete data.settings.voices[lang]; store.save(); } },
        h('option', { value: '' }, list.length ? `Automatic (${list[0].name})` : 'No voice on this device'), list.map(v => h('option', { value: v.name }, v.name)));
      if (list.some(v => v.name === data.settings.voices[lang])) select.value = data.settings.voices[lang];
      return h('label', { class: 'field' }, h('span', { class: 'quiet small' }, lang), select);
    }));
    drawVoices();
    if (globalThis.speechSynthesis) speechSynthesis.onvoiceschanged = () => { if (voiceBox.isConnected) drawVoices(); };
    const status = h('p', { class: 'quiet' });
    const drawStatus = () => { status.textContent = `${offline.saved} of ${offline.total} voice clips saved on this device.${offline.busy ? ' Still saving.' : offline.failed ? ' Saving stopped. Check your signal.' : ''}`; };
    drawStatus();
    const days = data.lastExport ? Math.floor((Date.now() - data.lastExport) / 86400000) : null;
    return h('div', {}, h('h1', {}, 'Settings'),
      h('h2', {}, 'Size'), sizePicker(),
      LT.course.pack && LT.ui.learnSettings(app),
      h('h2', {}, 'Pauses in hands-free lessons'), h('p', { class: 'quiet small' }, 'How long you get to answer in Recall.'), choices([[0.75, 'Shorter'], [1, 'Normal'], [1.5, 'Longer'], [2, 'Double']], data.settings.pauseScale, set('pauseScale'), 'Pauses'),
      h('h2', {}, 'Speaking speed'), choices([[0.8, 'Slowest'], [0.9, 'Slower'], [1, 'Normal'], [1.15, 'Faster'], [1.3, 'Fastest']], data.settings.speed, set('speed'), 'Speaking speed'),
      h('h2', {}, 'New cards every 10 minutes of listening'), h('p', { class: 'quiet small' }, 'The rest of a lesson repeats cards you have already heard.'), choices([[0, 'None'], [3, '3'], [5, '5'], [8, '8'], [12, '12']], data.settings.newPer10, set('newPer10'), 'New cards every 10 minutes'),
      h('h2', {}, 'Backup'),
      h('p', { class: 'quiet' }, `${days === null ? 'Never backed up.' : days === 0 ? 'Backed up today.' : `Last backup ${plural(days, 'day')} ago.`} A backup holds your progress, settings and the decks you added, for the person using the app now.`),
      h('div', { class: 'row' },
        h('button', { onclick: () => { const before = data.lastExport; data.lastExport = Date.now(); store.save(); try { download(`language-trainer-backup-${new Date().toLocaleDateString('sv')}.json`, store.export(LT.course.all.map(p => p.id)), 'application/json'); } catch { data.lastExport = before; store.save(); } refresh(); } }, 'Save a backup'),
        h('button', { onclick: () => pickFile('.json,application/json', async text => {
          if (!await ask('Replace everything with this backup?', 'Your current progress, settings and added decks in this browser will be overwritten.', 'Replace', true)) return;
          try { player.stop(); store.restore(text); applySize(); reloadDecks(); store.save(); refresh(); toast('Backup restored.'); } catch (error) { toast(error.message); }
        }) }, 'Restore a backup')),
      offline.available && [h('h2', {}, 'Offline'), status,
        h('p', { class: 'quiet small' }, 'The units you have open are saved for you. Saving everything takes about 60 MB.'),
        h('div', { class: 'row' }, h('button', { onclick: () => app.sync(drawStatus, true) }, 'Save everything'), h('button', { onclick: () => app.sync(drawStatus) }, 'Check again'))],
      install && [h('h2', {}, 'Install'), h('p', { class: 'quiet' }, 'Puts the app on your home screen.'), h('button', { onclick: install }, 'Install app')],
      h('h2', {}, 'Built-in voice'), h('p', { class: 'quiet small' }, 'Only used for decks without recorded voices.'), voiceBox,
      h('h2', {}, 'Earbuds and lock screen'), h('p', { class: 'quiet' }, 'Play and pause work as usual. Next skips the card, and previous plays it again.'),
      h('p', { class: 'quiet small', style: 'margin-top:2rem' }, `Version ${LT_DATA.version}, built ${LT_DATA.built}`));
  }

  // ------------------------------------------------- the Computer tab (PC only)
  const NEXT = 'lt.afterJob';
  const afterJob = hash => { try { sessionStorage.setItem(NEXT, hash); } catch { /* storage is off */ } };

  function computer() {
    const body = h('div', {}, h('p', { class: 'quiet' }, 'Checking your decks…'));
    const node = h('div', {}, h('h1', {}, 'Computer'), h('p', { class: 'quiet' }, 'Build decks and make recorded voices. This tab only shows on this PC.'), body);
    const run = async name => { try { await api('start', { name }); watch(); } catch (error) { toast(error.message); } };
    let watching = false;

    async function watch() {
      if (watching) return;
      watching = true;
      const bar = h('i'), title = h('p'), log = h('pre', { class: 'log' });
      body.replaceChildren(h('div', { class: 'note' }, title, h('div', { class: 'bar' }, bar), log));
      try {
        for (;;) {
          const job = await api('job');
          title.textContent = job.running ? ({ audio: 'Making voices', install: 'Installing the voice maker', clean: 'Deleting unused clips', build: 'Checking decks' }[job.name] || 'Working') + (job.total ? `: ${job.done} of ${job.total}` : '') : 'Finishing';
          bar.style.transform = `scaleX(${job.total ? job.done / job.total : 0})`;
          log.textContent = job.log.join('\n');
          if (!job.running) {
            let next = null;
            try { next = sessionStorage.getItem(NEXT); sessionStorage.removeItem(NEXT); } catch { /* storage is off */ }
            if (job.error) { watching = false; await draw(); return body.prepend(h('div', { class: 'note warn' }, h('p', {}, job.error))); }
            if (!node.isConnected || player.active) { watching = false; await draw(); return body.prepend(h('div', { class: 'note' }, h('p', {}, 'Done. Reload to use the changes.'), h('button', { onclick: () => location.reload() }, 'Reload'))); }
            if (next) location.hash = next;
            return location.reload();
          }
          await new Promise(done => setTimeout(done, 500));
        }
      } catch (error) { watching = false; body.replaceChildren(h('div', { class: 'note warn' }, h('p', {}, error.message))); }
    }

    async function draw() {
      let state;
      try { state = await api('status'); } catch (error) { return body.replaceChildren(h('div', { class: 'note warn' }, h('p', {}, `${error.message} Is the Language Trainer window still open?`))); }
      if (state.job.running) return watch();
      const missing = state.decks.reduce((sum, d) => sum + (d.issues.some(i => i.level === 'error') ? 0 : d.missing), 0);
      body.replaceChildren(
        h('h2', {}, 'Recorded voices'),
        !state.voiceMaker
          ? h('div', { class: 'stack' }, h('p', {}, 'The voice maker (edge-tts, free) needs to be installed once. It goes inside this project folder.'), h('button', { class: 'primary', onclick: () => run('install') }, 'Install voice maker'))
          : missing ? h('div', { class: 'stack' }, h('p', {}, `${plural(missing, 'clip')} still to make. This needs internet, and sends the deck text to Microsoft's speech service.`), h('button', { class: 'primary', onclick: () => run('audio') }, 'Make missing voices'))
            : h('p', { class: 'quiet' }, 'Every deck has its voices.'),
        h('h2', {}, 'Decks on this PC'),
        h('div', { class: 'list' }, state.decks.map(d => {
          const line = `${plural(d.cards, 'card')}, ${d.missing ? `${d.clips - d.missing} of ${d.clips} clips` : 'voices ready'}`;
          const name = h('span', { class: 'grow' }, d.title, h('span', { class: 'small quiet' }, line));
          if (!d.issues.length) return h('div', { class: 'item' }, name, d.pack ? null : h('a', { class: 'button', href: `#/edit/${d.id}`, 'aria-label': `Edit ${d.title}` }, 'Edit'));
          const bad = d.issues.filter(i => i.level === 'error').length;
          return h('details', { open: bad > 0 }, h('summary', {}, name, h('span', { class: `small ${bad ? 'danger' : 'hard-text'}` }, bad ? 'Left out of the app' : plural(d.issues.length, 'warning'))),
            h('div', { class: 'small', style: 'padding:.8rem .9rem' }, d.issues.map(i => h('p', {}, i.line ? `Line ${i.line}: ` : '', i.text)), d.pack || !/^[a-z0-9-]+$/.test(d.id) ? null : h('a', { class: 'button', href: `#/edit/${d.id}` }, 'Edit')));
        })),
        h('div', { class: 'row', style: 'margin-top:1rem' },
          h('a', { class: 'button', href: '#/edit/new' }, icon('add'), 'Add a deck'),
          h('button', { onclick: () => api('folder').catch(e => toast(e.message)) }, 'Open decks folder'),
          h('button', { onclick: () => run('build') }, 'Reload decks from disk')),
        state.unused ? h('div', {}, h('h2', {}, 'Tidy up'), h('p', { class: 'quiet' }, `${plural(state.unused, 'clip')} no longer used, left over from edited cards.`), h('button', { onclick: () => run('clean') }, 'Delete unused clips')) : '');
    }
    draw();
    return node;
  }

  Object.assign(LT, { h, icon, toast, offlineLine, applySize, studio, ui: { ask, askText, choices, plural, copy, download, backLink, startLesson, minutesText, backupLine }, screens: { welcome, decks, deck: deckScreen, edit: editor, play, settings, computer } });
})();
