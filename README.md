# Language Trainer

Hands-free audio lessons. It asks a question, waits while you answer out loud, then says the answer.
Works for any topic you can write as questions and answers, and for languages.

## Use it

Double-click **Start Language Trainer.cmd**. The app opens in your browser; keep the small black window open while you use it.

- **Decks**: pick a deck, a mode, a length and which groups, then Start.
- **Add**: write a deck, import a file, or copy a prompt that has Claude write one from your notes.
- **Settings**: size, pauses, speed, backups.
- **Computer**: only on the PC. Makes the recorded voices and shows any problems in your decks.

`dist/language-trainer.html` (made by the build, not kept in the repo) is the whole app in one file, voices included. It opens without the black window, but has no Computer tab, and keeps its own separate history.

## Folders

| Folder | What's in it |
| --- | --- |
| `decks/` | One folder per deck, with its `deck.txt`. `ids.json` links cards to their history, so leave it alone. |
| `packs/` | Language packs, in the format from the Language Trainer spec |
| `dist/` | The finished app. Generated, so don't edit it. |
| `engine/` | The code |

In `engine/`: `deckfiles.py` reads decks and packs, `build.py` makes the voices and the app, `server.py` runs it on the PC.
In `engine/src/`: `core.js` has the rules (what plays next, saving), `player.js` the sound, `screens.js` the screens, `app.js` starts it all.

## Writing a deck

```text
# Deck: Electrical basics
# Prompt voice: en-US
# Answer voice: en-US

## Group: Formulas
Q: What is Ohm's law?
A: V = I × R
Say: Voltage equals current times resistance.
Note: Shown on screen, never spoken.
Pause: 6
```

`Say:`, `Note:` and `Pause:` are optional. `Say:` replaces whichever line it follows, the Q or the A.

## On the phone

The app needs to be on a website for the phone to install it. `.github/workflows/pages.yml` puts `dist/` on GitHub Pages once this folder is a GitHub repo with Pages set to "GitHub Actions". Then open the address on the phone and choose "Add to Home screen". It saves all voices for offline use by itself.

## Tests and command line

With the app running, open http://localhost:8777/tests. Without the app: `py engine/build.py`, or `py engine/build.py audio` to make missing voices too.

## Good to know

- Making voices uses `edge-tts`, which sends the deck text to Microsoft's speech service. Nothing is sent while you listen.
- Once the Language Trainer's own review schedule exists, language decks follow it. Until then they use the same "longest since you heard it" rule as every other deck.
