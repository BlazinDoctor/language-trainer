# Language Trainer

German and Spanish for beginners, up to about level A1, with quizzes that come back when you're about to forget.
It also plays hands-free audio lessons, for the languages and for any topic you can write as questions and answers.

## Use it

Double-click **Start Language Trainer.cmd**. The app opens in your browser; keep the small black window open while you use it.

- **Learn**: review what's due or learn new words. Words are taught three at a time, with a picture, a sentence and every verb form, then asked several ways in the same set. Also here: a story for each unit (tap any word for its meaning), speaking practice that records you next to the voice, practice for your recent mistakes, sentences, role-play, numbers, worksheets and a prompt for talking with Claude.
- **Browse**: every unit, word, sentence and grammar note, with search.
- **Listen**: hands-free lessons. **Add a deck** writes your own, or copies a prompt that has Claude write one from your notes.
- **Stats**: answers per day, what trips you up, and words that keep slipping.
- **Settings**: size, people, trip, daily reminder, placement test, backups.
- **Computer**: only on the PC. Makes the recorded voices and shows any problems in your decks.

`dist/language-trainer.html` (made by the build, not kept in the repo) is the whole app in one file, with as many voices as fit. It opens without the black window, but has no Computer tab, and keeps its own separate history.

## Folders

| Folder | What's in it |
| --- | --- |
| `decks/` | One folder per deck, with its `deck.txt`. `ids.json` links cards to their history, so leave it alone. |
| `packs/` | The languages. `pack.json` has the settings, `units/` has one file per unit, and `pictures.json` the picture for each meaning. Item IDs link to saved progress, so never change or reuse one. |
| `dist/` | The finished app. Generated, so don't edit it. |
| `engine/` | The code |

The audio player is its own tool, the Audio Deck Engine. Its master copy is in `AutoHotkey/Tools/Audio Deck Engine`; each build refreshes the copy in `engine/audio-deck/`, which keeps this folder working by itself. Edit the master, not the copy.

In `engine/`: `deckfiles.py` reads language packs, `build.py` makes the voices and the app, `server.py` runs it on the PC.
In `engine/src/`: `learn.js` has the rules for languages (when a card comes back, whether an answer is right) and `core.js` does the saving. `player.js` connects the audio engine. The screens are in `course.js` (Learn, Browse, Stats), `practice.js` (everything you answer) and `screens.js` (the rest). `app.js` starts it all.

## Stories

Each unit file can have `stories`: a title and lines. A line is `{"who": "Tom", "target": "...", "en": "..."}` (leave out `who` for the narrator), or a question: `{"ask": "...", "options": [{"text": "...", "correct": true}, ...]}`. Every word you can tap needs a meaning: words the pack teaches have one already, and the rest go in `words` in `pack.json` (or in the story). The tests list any word that has none, and any line without a voice. Run `py engine/build.py audio` to record new lines.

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

The app needs to be on a website for the phone to install it. `.github/workflows/pages.yml` puts `dist/` on GitHub Pages once this folder is a GitHub repo with Pages set to "GitHub Actions". Then open the address on the phone and choose "Add to Home screen". It saves your decks and open units for offline use by itself; Settings can save everything.

## Tests and command line

With the app running, open http://localhost:8777/tests. Without the app: `py engine/build.py`, or `py engine/build.py audio` to make missing voices too.

## Good to know

- Making voices uses `edge-tts`, which sends the deck text to Microsoft's speech service. Nothing is sent while you listen.
- Hands-free language lessons play the cards that are due for review first. Listening doesn't change when they come back; only answering does.
- Speaking practice records you only on the device. **Check what I said** uses the browser's own speech service, which may send the sound online; it only suggests, and you decide.
- The German and Spanish were written by Claude and not checked by a native speaker. If something looks wrong, use Report next to the word.
