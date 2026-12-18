// Connects the Audio Deck Engine to this app's settings, progress and languages.
(() => {
  const { store } = LT;
  const player = AudioDeck.createPlayer({
    settings: () => store.data.settings,
    progress: deckId => store.progress(deckId),
    save: () => store.save(),
    // A language follows its own review schedule.
    due: deck => (deck.pack ? LT.readDueList(deck.pack, globalThis.localStorage, store.people.current) : null),
    // A language lesson counts toward that language's streak. Topic decks don't.
    ended(deck, heard) {
      if (!deck.pack || !heard.length) return;
      LT.learn.markDay(store.course(deck.pack), Date.now());
      store.saveCourse(deck.pack);
    },
    embedded: (globalThis.LT_DATA && LT_DATA.audio) || null,
    cache: 'lt-audio',
    offline: !globalThis.LT_STUDIO,
    artwork: location.protocol.startsWith('http') ? [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] : [],
  });
  Object.assign(LT, { player, offline: player.offline, voicesFor: player.voicesFor, langKey: player.langKey, audioElement: player.audioElement });
})();
