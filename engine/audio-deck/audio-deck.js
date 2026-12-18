// Audio Deck Engine: turns questions and answers into a hands-free lesson.
// Plain browser JavaScript. It needs nothing else and knows nothing about any one app.
// How to use it, with examples: README.md next to the master copy of this file, in
// AutoHotkey/Tools/Audio Deck Engine. Edit that one; apps that use it take a copy.
//
//   const { deck, issues } = AudioDeck.parseDeck(text);
//   const player = AudioDeck.createPlayer();
//   player.start(AudioDeck.lesson(deck));
(() => {
  const MAX_ANSWER_WORDS = 25;
  const MINUTE = 60000;
  const words = text => String(text || '').trim().split(/\s+/).filter(Boolean).length;

  // ---------------------------------------------------------------- deck text
  // audio_deck.py has the same parser. Change them together.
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
      const slow = !!clips.slow || (!!deck.slowFirst && !clips.answer);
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

      // A schedule from outside, when there is one, goes ahead of the simple one.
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

  // A lesson to hand to player.start. Cards without an ID use their question as one.
  function lesson(deck, { groups = null, mode = 'recall', minutes = 10, repeat = false, startAfter = null } = {}) {
    const keys = {}, missing = deck.items.filter(i => !i.id);
    assignIds('q', missing, keys);
    const names = Object.fromEntries(Object.entries(keys).map(([key, id]) => [id, key]));
    for (const item of missing) item.id = names[item.id];
    const items = groups ? deck.items.filter(i => groups.includes(i.group)) : deck.items;
    return { deck: { ...deck, id: deck.id || slug(deck.title) }, items, mode, minutes, repeat, startAfter };
  }

  // ------------------------------------------------------------------ the host
  // What the player asks of the app around it. Pass your own versions of any of
  // these to createPlayer; what you leave out is kept in this browser.
  function browserHost(name = 'audio-deck') {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(name)); } catch { /* start fresh */ }
    data = { settings: {}, progress: {}, ...data };
    data.settings = { speed: 1, pauseScale: 1, newPer10: 5, voices: {}, ...data.settings };
    return {
      settings: () => data.settings,               // { speed, pauseScale, newPer10, voices: { 'de-DE': 'name' } }
      progress: deckId => (Object.hasOwn(data.progress, deckId) ? data.progress[deckId] : (data.progress[deckId] = { items: {}, sessions: [], readAfter: null, pace: 0 })),
      save() { try { localStorage.setItem(name, JSON.stringify(data)); } catch { /* storage is off */ } },
      due: () => null,                             // or a Map of item ID -> due time, to run your own schedule
      ended() {},                                  // (deck, items heard) when a lesson stops or finishes
      embedded: null,                              // { 'clip name': base64 mp3 } for a page that carries its sound
      clipUrl: clip => `audio/${clip}`,            // where clips are, when they aren't in the page
      cache: 'audio-deck', offline: true,          // saves clips for offline use; see player.offline
      artwork: [],                                 // lock-screen picture
    };
  }

  // ---------------------------------------------------------------- the player
  // Plays lessons, with no screen needed once started.
  //
  // Phones stop a page's timers when the screen locks, and hide the lock-screen
  // buttons for very short sounds. So clips and pauses are joined into one
  // recording of 20 seconds or more, and the pauses are real silence inside it.
  // Decks without clips use the browser's own voice, which needs the screen on.
  function createPlayer(options = {}) {
    const host = { ...browserHost(options.name), ...options };
    const RATE = 24000;            // samples per second, the same as the clips
    const SEGMENT_SECONDS = 20;
    const { embedded, cache: CACHE, clipUrl } = host;

    // ------------------------------------------------------------------- clips
    const decoded = new Map();     // most recently used clips, ready to play

    async function clipBytes(clip) {
      if (embedded) {
        if (!embedded[clip]) return null;
        return Uint8Array.from(atob(embedded[clip]), c => c.charCodeAt(0)).buffer;
      }
      const saved = globalThis.caches && await caches.match(clipUrl(clip)).catch(() => null);
      if (saved) return saved.arrayBuffer();
      const response = await fetch(clipUrl(clip), { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return null;
      if (globalThis.caches) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(clipUrl(clip), copy)).catch(() => {});
      }
      return response.arrayBuffer();
    }

    // Cut the silence off both ends and even out the volume between voices.
    function tidy(samples) {
      let start = 0, end = samples.length, peak = 0, sum = 0;
      while (start < end && Math.abs(samples[start]) < 0.008) start++;
      while (end > start && Math.abs(samples[end - 1]) < 0.008) end--;
      if (start === end) return samples;
      const cut = samples.slice(Math.max(0, start - RATE * 0.04), Math.min(samples.length, end + RATE * 0.08));
      for (const s of cut) { peak = Math.max(peak, Math.abs(s)); sum += s * s; }
      const gain = Math.min(3, 0.95 / peak, 0.11 / Math.sqrt(sum / cut.length));
      for (let i = 0; i < cut.length; i++) cut[i] *= gain;
      return cut;
    }

    async function loadClip(clip) {
      if (!clip) return null;
      let samples = decoded.get(clip);
      if (samples) decoded.delete(clip);
      else {
        try {
          const bytes = await clipBytes(clip);
          if (!bytes) return null;
          const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
          samples = tidy(buffer.getChannelData(0));
        } catch { return null; }
      }
      decoded.set(clip, samples);
      if (decoded.size > 80) decoded.delete(decoded.keys().next().value);
      return samples;
    }

    function wavUrl(parts, length) {
      const view = new DataView(new ArrayBuffer(44 + length * 2));
      const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      text(36, 'data'); view.setUint32(40, length * 2, true);
      const out = new Int16Array(view.buffer, 44);
      for (const { at, samples } of parts) {
        for (let i = 0; i < samples.length; i++) out[at + i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
      }
      return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
    }

    // Two soft notes, so the end of a lesson isn't just silence.
    function chimeUrl() {
      const samples = new Float32Array(RATE * 1.4);
      [[0, 523], [0.28, 392]].forEach(([start, hz]) => {
        for (let i = 0; i < RATE; i++) {
          const t = i / RATE;
          samples[Math.floor(start * RATE) + i] += Math.sin(2 * Math.PI * hz * t) * 0.16 * Math.min(1, t * 40) * Math.exp(-4 * t);
        }
      });
      return wavUrl([{ at: 0, samples }], samples.length);
    }

    // ----------------------------------------------------------- built-in voice
    const synth = globalThis.speechSynthesis || null;
    function voicesFor(lang) {
      if (!synth) return [];
      const [base, region] = lang.split('-');
      const all = synth.getVoices().filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(base.toLowerCase()));
      const score = v => (v.lang.replace('_', '-').startsWith(`${base}-${region}`) ? 2 : 0) + (/natural|google|premium|enhanced/i.test(v.name) ? 1 : 0);
      return all.sort((a, b) => score(b) - score(a));
    }
    const langKey = lang => lang.split('-').slice(0, 2).join('-');
    function speak(text, lang, speed) {
      return new Promise(done => {
        if (!synth) return setTimeout(done, 1500);
        const line = new SpeechSynthesisUtterance(text);
        const choices = voicesFor(lang), wanted = (host.settings().voices || {})[langKey(lang)];
        const voice = choices.find(v => v.name === wanted) || choices[0];
        if (voice) line.voice = voice;
        line.lang = voice ? voice.lang : langKey(lang);
        line.rate = speed;
        // Some phones never report the end of a sentence, so don't wait forever.
        const limit = setTimeout(done, 4000 + words(text) * 900 / speed);
        line.onend = line.onerror = () => { clearTimeout(limit); done(); };
        synth.speak(line);
      });
    }

    // ------------------------------------------------------------------ player
    const audio = new Audio();
    audio.preservesPitch = true;
    const listeners = new Set();
    const session = navigator.mediaSession;

    const player = {
      active: false, playing: false, loading: false, finished: false, speech: false, blocked: false,
      lesson: null, item: null, phase: '', elapsed: 0, pauseLeft: 0, pauseTotal: 0,
      heard: [], fresh: 0,

      onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },

      // lesson: { deck, items, mode, minutes (0 = keep going), repeat, startAfter }
      start(lesson) {
        this.stop();
        run++;
        const progress = host.progress(lesson.deck.id);
        Object.assign(this, { active: true, playing: true, loading: true, finished: false, speech: false, blocked: false,
          lesson, item: null, phase: '', elapsed: 0, pauseLeft: 0, heard: [], fresh: 0 });
        target = lesson.minutes * MINUTE;
        picker = makePicker({ items: lesson.items, mode: lesson.mode, minutes: lesson.minutes, progress,
          newPer10: Math.max(0, host.settings().newPer10 + (progress.pace || 0)), startAfter: lesson.startAfter,
          due: host.due(lesson.deck) });
        lastGroup = undefined; pending = null; upcoming = null; segment = null; round = null; record = null;
        // iPhones only allow sound that begins inside the tap itself.
        setSource(wavUrl([], RATE / 10), 1);
        audio.play().catch(() => {});
        setupControls();
        changed();
        advance(run);
      },

      stop() {
        if (!this.active && !this.finished) return;
        run++;
        if (this.active) closeLesson();
        this.active = this.playing = this.finished = this.loading = false;
        audio.pause();
        if (synth) synth.cancel();
        releaseScreen();
        clearControls();
        changed();
      },

      toggle() { this.playing ? this.pause() : this.resume(); },

      pause() {
        if (!this.active || !this.playing) return;
        this.playing = false;
        if (this.speech) { speechRun++; synth && synth.cancel(); releaseScreen(); }
        audio.pause();
        changed();
      },

      resume() {
        if (!this.active || this.playing) return;
        this.playing = true; this.blocked = false;
        if (this.speech) runSpeech(run);
        else if (!this.loading) playAudio();
        changed();
      },

      skip() {
        if (!this.active || this.loading) return;
        const later = !this.speech && segment && segment.rounds[segment.rounds.indexOf(round) + 1];
        this.playing = true;
        if (later) { jump(later.start); playAudio(); changed(); } else advance(run);
      },

      replay() {
        if (!this.active || this.loading || !round) return;
        this.playing = true;
        if (this.speech) { step = 0; runSpeech(run); }
        else { jump(round.start); playAudio(); }
        changed();
      },

      setHard(hard) {
        if (!this.item) return;
        cardState(this.lesson.deck.id, this.item.id).hard = hard;
        host.save();
        changed();
      },

      // One line on its own, outside a lesson. Stops a lesson if one is on.
      async say({ text, lang, clip, slow = false }) {
        if (this.active) this.stop();
        const mine = ++run, speed = host.settings().speed * (slow ? 0.7 : 1);
        if (synth) synth.cancel();
        audio.pause();
        const samples = await loadClip(clip);
        if (mine !== run) return;
        if (!samples) return speak(text, lang, speed);
        setSource(wavUrl([{ at: 0, samples }], samples.length), speed);
        await new Promise(done => { audio.onended = audio.onpause = audio.onerror = () => done(); audio.play().catch(done); });
        audio.onended = audio.onpause = audio.onerror = null;
      },
      hush() { if (!this.active) { run++; audio.pause(); if (synth) synth.cancel(); } },

      // One card, from the deck screen. Not part of a lesson and not counted.
      async preview(item, deck) {
        if (this.active) return;
        const mine = ++run, steps = roundSteps(item, { mode: 'learn', deck, settings: host.settings() }).filter(s => s.text);
        if (synth) synth.cancel();
        audio.pause();
        const parts = [steps[0], steps[steps.length - 1]];
        const clips = await Promise.all(parts.map(s => loadClip(s.clip)));
        if (mine !== run) return;
        if (clips.every(Boolean)) {
          const second = clips[0].length + RATE * 0.5;
          setSource(wavUrl([{ at: 0, samples: clips[0] }, { at: second, samples: clips[1] }], second + clips[1].length), host.settings().speed);
          audio.play().catch(() => {});
        } else {
          for (const part of parts) if (mine === run) await speak(part.text, part.lang, host.settings().speed);
        }
      },
    };

    const cardState = (deckId, itemId) => {
      const { items } = host.progress(deckId);
      return items[itemId] || (items[itemId] = { heardCount: 0, lastHeard: 0, hard: false });
    };
    let run = 0;                   // goes up whenever what's playing is replaced, so old work stops
    let speechRun = 0;
    let target = 0, picker = null, lastGroup, pending = null, upcoming = null;
    let segment = null, round = null, record = null, step = 0, lastTime = 0, source = '';

    const changed = () => {
      if (session && player.active) session.playbackState = player.playing ? 'playing' : 'paused';
      for (const listener of listeners) listener();
    };

    function setSource(url, speed) {
      if (source) URL.revokeObjectURL(source);
      source = audio.src = url;
      audio.defaultPlaybackRate = audio.playbackRate = speed;
      lastTime = 0;
    }
    function jump(seconds) { audio.currentTime = lastTime = seconds; }
    function playAudio() {
      audio.play().catch(error => {
        if (error.name !== 'NotAllowedError') return;
        player.playing = false; player.blocked = true;
        changed();
      });
    }

    // -------------------------------------------------------- building segments
    function nextRound() {
      const { deck, mode, repeat } = player.lesson;
      const item = picker.next(Date.now(), player.elapsed);
      if (!item) return null;
      const steps = roundSteps(item, { mode, deck, repeat, settings: host.settings(), announceGroup: item.group !== lastGroup });
      lastGroup = item.group;
      return { item, steps, counted: false };
    }

    async function buildSegment() {
      const speed = host.settings().speed;
      const ahead = segment && !player.speech && segment.url ? Math.max(0, segment.seconds - audio.currentTime) / segment.speed * 1000 : 0;
      const left = target ? target - player.elapsed - ahead : Infinity;
      const mine = run, rounds = [], parts = [], cues = [];
      let length = 0;
      while (length < SEGMENT_SECONDS * speed * RATE && length / RATE / speed * 1000 < left) {
        const made = pending || nextRound();
        pending = null;
        if (!made) break;
        const sounds = await Promise.all(made.steps.map(s => s.text ? loadClip(s.clip) : null));
        if (mine !== run) return null;
        if (made.steps.some((s, i) => s.text && !sounds[i])) {
          if (!rounds.length) return { rounds: [made] };      // no url: spoken by the browser
          pending = made;
          break;
        }
        made.start = length / RATE;
        made.steps.forEach((s, i) => {
          const size = s.text ? sounds[i].length : Math.round(s.seconds * speed * RATE);
          if (s.text) parts.push({ at: length, samples: sounds[i] });
          cues.push({ start: length / RATE, end: (length + size) / RATE, phase: s.phase, spoken: !!s.text, round: made });
          length += size;
        });
        rounds.push(made);
      }
      return rounds.length ? { rounds, cues, speed, seconds: length / RATE, url: wavUrl(parts, length) } : null;
    }

    async function advance(mine) {
      player.loading = true;
      speechRun++;
      if (synth) synth.cancel();
      let next = await upcoming;
      upcoming = null;
      if (mine !== run) return;
      if (!next && (!target || player.elapsed < target)) next = await buildSegment();
      if (mine !== run) return;
      player.loading = false;
      if (!next) return finish();
      segment = next;
      player.speech = !next.url;
      if (next.url) {
        releaseScreen();
        setSource(next.url, next.speed);
        showCue(next.cues[0]);
        if (player.playing) playAudio();
        upcoming = buildSegment();
      } else {
        audio.pause();
        round = next.rounds[0]; step = 0;
        player.item = round.item;
        if (player.playing) runSpeech(mine);
      }
      changed();
    }

    function closeLesson() {
      saveTime();
      host.ended(player.lesson.deck, player.heard);
    }

    function finish() {
      closeLesson();
      Object.assign(player, { active: false, playing: false, finished: true, speech: false, phase: '' });
      releaseScreen();
      clearControls();
      setSource(chimeUrl(), 1);
      audio.play().catch(() => {});
      changed();
    }

    // ------------------------------------------------------------ while playing
    function showCue(cue) {
      if (round !== cue.round || player.phase !== cue.phase) {
        round = cue.round;
        player.item = round.item;
        player.phase = cue.phase;
        labelControls();
        changed();
      }
      const inPause = cue.phase === 'pause';
      player.pauseTotal = inPause ? cue.end - cue.start : 0;
      player.pauseLeft = inPause ? cue.end - audio.currentTime : 0;
    }

    function countHeard(done) {
      if (done.counted) return;
      done.counted = true;
      const { deck, mode } = player.lesson, now = Date.now();
      const progress = host.progress(deck.id), saved = cardState(deck.id, done.item.id);
      if (!saved.heardCount) player.fresh++;
      saved.heardCount++;
      saved.lastHeard = now;
      if (mode === 'read') progress.readAfter = done.item.id;
      player.heard.push(done.item);
      if (!record) {
        record = { at: now - Math.round(player.elapsed), mode, ms: 0, heard: 0, fresh: 0 };
        progress.sessions.push(record);
        if (progress.sessions.length > 300) progress.sessions.shift();
      }
      record.heard = player.heard.length;
      record.fresh = player.fresh;
      saveTime();
    }
    function saveTime() {
      if (!record) return;
      record.ms = Math.round(player.elapsed);
      host.save();
    }

    function follow() {
      if (!player.active || player.speech || player.loading || !segment || !segment.url) return;
      const now = audio.ended ? segment.seconds : audio.currentTime;
      if (now > lastTime) player.elapsed += (now - lastTime) / segment.speed * 1000;
      // A card counts as heard once its answer has been spoken through.
      for (const c of segment.cues) if (c.phase === 'answer' && c.spoken && c.end > lastTime && c.end <= now) countHeard(c.round);
      lastTime = now;
      showCue(segment.cues.find(c => now < c.end) || segment.cues[segment.cues.length - 1]);
      for (const listener of listeners) listener('tick');
    }
    audio.addEventListener('timeupdate', follow);
    audio.addEventListener('ended', () => {
      if (!player.active || player.speech || player.loading) return;
      follow();
      advance(run);
    });
    // A phone call or unplugged earbuds can pause the sound from outside.
    audio.addEventListener('pause', () => {
      if (!player.active || player.speech || player.loading || audio.ended || !player.playing) return;
      player.playing = false;
      changed();
    });
    audio.addEventListener('play', () => {
      if (!player.active || player.speech || player.loading || player.playing) return;
      player.playing = true;
      changed();
    });

    async function runSpeech(mine) {
      const turn = ++speechRun, speed = host.settings().speed;
      const current = () => mine === run && turn === speechRun;
      if (synth) synth.cancel();
      holdScreen();
      for (; step < round.steps.length; step++) {
        const now = round.steps[step], started = performance.now();
        player.phase = now.phase;
        player.pauseTotal = now.phase === 'pause' ? now.seconds : 0;
        changed();
        let counted = started;
        const beat = setInterval(() => {
          const time = performance.now();
          player.elapsed += time - counted;
          counted = time;
          player.pauseLeft = Math.max(0, player.pauseTotal - (time - started) / 1000);
          for (const listener of listeners) listener('tick');
        }, 200);
        if (now.text) await speak(now.text, now.lang, speed * (now.slow ? 0.75 : 1));
        else await new Promise(done => setTimeout(done, now.seconds * 1000));
        clearInterval(beat);
        if (!current()) return;
        player.elapsed += performance.now() - counted;
        if (now.phase === 'answer' && now.text) countHeard(round);
      }
      advance(mine);
    }

    // ------------------------------------------- lock-screen and earbud buttons
    const BUTTONS = {
      play: () => player.resume(), pause: () => player.pause(), stop: () => player.stop(),
      nexttrack: () => player.skip(), previoustrack: () => player.replay(),
    };
    function setupControls() {
      if (!session) return;
      for (const [name, action] of Object.entries(BUTTONS)) {
        try { session.setActionHandler(name, action); } catch { /* not offered on this phone */ }
      }
    }
    function labelControls() {
      if (!session || !player.item || !globalThis.MediaMetadata) return;
      const { deck, mode } = player.lesson, { item, phase } = player;
      const showAnswer = phase === 'answer' || phase === 'gap' || mode === 'read';
      session.metadata = new MediaMetadata({
        title: showAnswer ? item.answer : item.prompt, artist: item.group || deck.title, album: deck.title,
        artwork: host.artwork,
      });
      try {
        session.setPositionState({ duration: target ? Math.max(target, player.elapsed) / 1000 : Infinity, position: player.elapsed / 1000, playbackRate: 1 });
      } catch { /* older browsers */ }
    }
    function clearControls() {
      if (!session) return;
      session.playbackState = 'none';
      session.metadata = null;
      for (const name of Object.keys(BUTTONS)) { try { session.setActionHandler(name, null); } catch { /* same */ } }
    }

    // Only the browser's own voice needs the screen kept on.
    let screenLock = null;
    async function holdScreen() {
      if (screenLock || !navigator.wakeLock) return;
      try {
        screenLock = await navigator.wakeLock.request('screen');
        screenLock.addEventListener('release', () => { screenLock = null; });
        if (!player.speech || !player.playing) releaseScreen();
      } catch { screenLock = null; }
    }
    function releaseScreen() { if (screenLock) { screenLock.release(); screenLock = null; } }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && player.active && player.playing && player.speech) holdScreen();
    });

    // --------------------------------------------------------- saving for offline
    const offline = {
      total: 0, saved: 0, busy: false, failed: false,
      available: !embedded && host.offline && !!globalThis.caches && location.protocol.startsWith('http'),
      // wanted: clips to save now. known: every clip the app has; anything else is old.
      async sync(wantedClips, knownClips, tell) {
        if (!this.available || this.busy) return;
        this.busy = true; this.failed = false;
        try {
          const wanted = new Set(wantedClips.map(clipUrl)), known = new Set(knownClips.map(clipUrl));
          const cache = await caches.open(CACHE), here = new Set();
          for (const request of await cache.keys()) {
            const url = clipUrl(request.url.split('/').slice(-2).join('/'));
            if (wanted.has(url)) here.add(url); else if (!known.has(url)) await cache.delete(request);
          }
          this.total = wanted.size; this.saved = here.size;
          tell();
          const todo = [...wanted].filter(url => !here.has(url));
          await Promise.all(Array.from({ length: 4 }, async () => {
            while (todo.length && !this.failed) {
              try { await cache.add(todo.pop()); this.saved++; } catch { this.failed = true; }
              if (this.saved % 10 === 0) tell();
            }
          }));
        } catch { this.failed = true; }
        this.busy = false;
        tell();
      },
    };

    return Object.assign(player, { offline, voicesFor, langKey, audioElement: audio, host });
  }

  globalThis.AudioDeck = { parseDeck, deckToText, assignIds, slug, words, recallPause, roundSteps, makePicker, lesson, browserHost, createPlayer, TEMPLATE, CLAUDE_PROMPT, MINUTE };
})();
