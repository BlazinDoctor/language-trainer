// Plays lessons, with no screen needed once started.
//
// Phones stop a page's timers when the screen locks, and hide the lock-screen
// buttons for very short sounds. So clips and pauses are joined into one
// recording of 20 seconds or more, and the pauses are real silence inside it.
// Decks without clips use the browser's own voice, which needs the screen on.
(() => {
  const RATE = 24000;            // samples per second, the same as the clips
  const SEGMENT_SECONDS = 20;
  const CACHE = 'lt-audio';
  const embedded = (globalThis.LT_DATA && LT_DATA.audio) || null;
  const clipUrl = clip => `audio/${clip}`;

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
      const choices = voicesFor(lang), wanted = LT.store.data.settings.voices[langKey(lang)];
      const voice = choices.find(v => v.name === wanted) || choices[0];
      if (voice) line.voice = voice;
      line.lang = voice ? voice.lang : langKey(lang);
      line.rate = speed;
      // Some phones never report the end of a sentence, so don't wait forever.
      const limit = setTimeout(done, 4000 + LT.words(text) * 900 / speed);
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
      const progress = LT.store.progress(lesson.deck.id);
      Object.assign(this, { active: true, playing: true, loading: true, finished: false, speech: false, blocked: false,
        lesson, item: null, phase: '', elapsed: 0, pauseLeft: 0, heard: [], fresh: 0 });
      target = lesson.minutes * LT.MINUTE;
      picker = LT.makePicker({ items: lesson.items, mode: lesson.mode, minutes: lesson.minutes, progress,
        newPer10: Math.max(0, LT.store.data.settings.newPer10 + progress.pace), startAfter: lesson.startAfter,
        due: lesson.deck.pack ? LT.readDueList(lesson.deck.pack, globalThis.localStorage, LT.store.people.current) : null });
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
      LT.store.item(this.lesson.deck.id, this.item.id).hard = hard;
      LT.store.save();
      changed();
    },

    // One word or sentence, for the language screens. Stops a lesson if one is on.
    async say({ text, lang, clip, slow = false }) {
      if (this.active) this.stop();
      const mine = ++run, speed = LT.store.data.settings.speed * (slow ? 0.7 : 1);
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
      const mine = ++run, steps = LT.roundSteps(item, { mode: 'learn', deck, settings: LT.store.data.settings }).filter(s => s.text);
      if (synth) synth.cancel();
      audio.pause();
      const parts = [steps[0], steps[steps.length - 1]];
      const clips = await Promise.all(parts.map(s => loadClip(s.clip)));
      if (mine !== run) return;
      if (clips.every(Boolean)) {
        const second = clips[0].length + RATE * 0.5;
        setSource(wavUrl([{ at: 0, samples: clips[0] }, { at: second, samples: clips[1] }], second + clips[1].length), LT.store.data.settings.speed);
        audio.play().catch(() => {});
      } else {
        for (const part of parts) if (mine === run) await speak(part.text, part.lang, LT.store.data.settings.speed);
      }
    },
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
    const steps = LT.roundSteps(item, { mode, deck, repeat, settings: LT.store.data.settings, announceGroup: item.group !== lastGroup });
    lastGroup = item.group;
    return { item, steps, counted: false };
  }

  async function buildSegment() {
    const speed = LT.store.data.settings.speed;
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

  // A language lesson counts toward that language's streak. Topic decks don't.
  function closeLesson() {
    saveTime();
    const { pack } = player.lesson.deck;
    if (!pack || !player.heard.length) return;
    LT.learn.markDay(LT.store.course(pack), Date.now());
    LT.store.saveCourse(pack);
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
    const progress = LT.store.progress(deck.id), saved = LT.store.item(deck.id, done.item.id);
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
    LT.store.save();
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
    const turn = ++speechRun, speed = LT.store.data.settings.speed;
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
      artwork: location.protocol.startsWith('http') ? [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] : [],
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
    available: !embedded && !globalThis.LT_STUDIO && !!globalThis.caches && location.protocol.startsWith('http'),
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

  Object.assign(LT, { player, offline, voicesFor, langKey, audioElement: audio });
})();
