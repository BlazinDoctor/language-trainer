"""Audio Deck Engine, the PC side: reads deck.txt files and records their voices.

    py audio_deck.py "My deck.txt"              make "My deck.html", a player with the voices inside
    py audio_deck.py "My deck.txt" --open       the same, then open it
    py audio_deck.py "My deck.txt" --no-voices  skip recording; the browser's own voice reads it

Or import it: parse_deck, deck_clips and make_clips are what an app needs.
The master copy is in AutoHotkey/Tools/Audio Deck Engine. Edit that one; apps
that use the engine take a copy of it.
"""
import asyncio
import base64
import hashlib
import importlib
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
VOICE_LIB = HERE / "voice-maker"     # where edge-tts is kept. An app can point this somewhere else.
CLIPS = HERE / "voice-clips"         # recordings made from the command line, reused next time

# Language code -> (prompt voice, answer voice). A deck can also name a voice
# outright, like "# Answer voice: en-US-AriaNeural".
VOICES = {
    "en-US": ("en-US-AndrewNeural", "en-US-AvaNeural"),
    "en-GB": ("en-GB-RyanNeural", "en-GB-SoniaNeural"),
    "de-DE": ("de-DE-ChristophNeural", "de-DE-TanjaNeural"),
    "es-MX": ("es-MX-JorgeNeural", "es-MX-DaliaNeural"),
    "es-ES": ("es-ES-AlvaroNeural", "es-ES-ElviraNeural"),
    "fr-FR": ("fr-FR-HenriNeural", "fr-FR-DeniseNeural"),
}

# --------------------------------------------------------------- deck text

MAX_ANSWER_WORDS = 25
VOICE_RE = re.compile(r"^[a-z]{2,3}-[A-Z]{2}(-[A-Za-z]+)?$")
ID_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")

# audio-deck.js has the same parser. Change them together.
KEYS = r"(Q|A|Say|Note|Pause)"
BOLD_KEY = re.compile(r"^(?:[-*]\s+)?\*\*\s*" + KEYS + r"\s*(?::\s*\*\*|\*\*\s*:)\s*(.*)$", re.I)
PLAIN_KEY = re.compile(r"^(?:[-*]\s+)?" + KEYS + r"\s*:\s*(.*)$", re.I)
HEADER = re.compile(r"^#\s*(Deck|Prompt voice|Answer voice)\s*:\s*(.*)$", re.I)
GROUP = re.compile(r"^#{2,}\s*(?:Group\s*:)?\s*(.*)$", re.I)
SECONDS = re.compile(r"^[0-9]+(\.[0-9]+)?$")
SYMBOLS = re.compile(r"[=×÷√²³≤≥≈±π→^]")


def parse_deck(text):
    """Return (deck, issues). Any issue with level "error" means the deck can't be used yet."""
    deck = {"title": "", "voices": {"prompt": "en-US", "answer": "en-US"}, "items": []}
    issues = []
    group = item = field = None

    def issue(level, line, message):
        issues.append({"level": level, "line": line, "text": message})

    def finish():
        nonlocal item, field
        if item:
            if not item["prompt"]:
                issue("error", item["line"], "This Q: line is empty.")
            elif not item["answer"]:
                issue("error", item["line"], "This question has no A: line.")
            else:
                deck["items"].append(item)
        item = field = None

    lines = text.lstrip("﻿").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for number, raw in enumerate(lines, 1):
        line = raw.strip()
        if not line:
            field = None
            continue
        if line.startswith("```"):
            continue

        match = HEADER.match(line)
        if match:
            finish()
            key, value = match[1].lower(), match[2].strip()
            if key == "deck":
                deck["title"] = value
            elif VOICE_RE.match(value):
                deck["voices"]["prompt" if key == "prompt voice" else "answer"] = value
            else:
                issue("error", number, f'"{value}" is not a voice code. Use one like en-US or de-DE.')
            continue

        match = GROUP.match(line)
        if match:
            finish()
            group = match[1].strip() or None
            continue
        if line.startswith("#"):
            continue

        match = BOLD_KEY.match(line) or PLAIN_KEY.match(line)
        if not match:
            if item and field:
                item[field] = f"{item[field] or ''} {line}".strip()
            else:
                issue("warning", number, "This line isn't part of any card, so it was ignored.")
            continue

        key, value = match[1].lower(), match[2].strip()
        if key == "q":
            finish()
            item = {"group": group, "prompt": value, "answer": "", "say": None,
                    "promptSay": None, "note": None, "pause": None, "line": number}
            field = "prompt"
        elif not item:
            issue("error", number, f"This {match[1]}: line has no Q: before it.")
        elif key == "pause":
            field = None
            seconds = float(value) if SECONDS.match(value) else 0
            if 1 <= seconds <= 60:
                item["pause"] = int(seconds) if seconds == int(seconds) else seconds
            else:
                issue("error", number, "Pause: needs a number of seconds from 1 to 60.")
        elif key == "a":
            if item["answer"]:
                issue("error", number, "This question has two A: lines. Give the second one its own Q:.")
            else:
                field = "answer"
                item["answer"] = value
        else:
            # A Say: line belongs to whichever line it follows, the Q: or the A:.
            field = "note" if key == "note" else "say" if item["answer"] else "promptSay"
            item[field] = value or None
    finish()

    if not deck["title"]:
        issue("error", 1, 'Add a title at the top, like "# Deck: My topic".')
    if not deck["items"]:
        issue("error", 1, "No cards found. A card is a Q: line followed by an A: line.")
    seen = {}
    for entry in deck["items"]:
        words = len(entry["answer"].split())
        if words > MAX_ANSWER_WORDS:
            issue("warning", entry["line"], f"This answer is {words} words. Over {MAX_ANSWER_WORDS} is hard to recall in one go, so split it up.")
        key = entry["prompt"].lower()
        if key in seen:
            issue("warning", entry["line"], f"Same question as line {seen[key]}.")
        else:
            seen[key] = entry["line"]
        if SYMBOLS.search(entry["answer"]) and not entry["say"]:
            issue("warning", entry["line"], "This answer has symbols. Add a Say: line so it is read out properly.")
    issues.sort(key=lambda i: i["line"])
    return deck, issues


def assign_ids(deck_id, items, ids):
    """Give every item a permanent ID, keyed by its prompt, and update ids to match.

    Editing an answer keeps the ID, so the listening history stays with the card.
    """
    numbers = [int(m[1]) for m in (re.search(r"-([0-9]+)$", v) for v in ids.values()) if m]
    top, seen = max(numbers, default=0), {}
    for item in items:
        prompt = item["prompt"]
        seen[prompt] = seen.get(prompt, 0) + 1
        key = prompt if seen[prompt] == 1 else f"{prompt} #{seen[prompt]}"
        if key not in ids:
            top += 1
            ids[key] = f"{deck_id}-{top:04d}"
        item["id"] = ids[key]
    return ids


def slug(title):
    plain = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode().lower()
    return "-".join(re.findall(r"[a-z0-9]+", plain))[:40].strip("-") or "deck"


# ------------------------------------------------------------------- voices

def describe_clip(voice_code, role, text, rate="+0%"):
    """A clip is named by what it says, so changed text always gets a new clip."""
    voice = VOICES.get(voice_code, (voice_code, voice_code))[role]
    name = hashlib.sha1(f"{voice}|{rate}|{text}".encode()).hexdigest()[:16]
    return {"hash": name, "voice": voice, "rate": rate, "text": text}


def deck_clips(deck, slow=lambda item: False):
    """Every clip a deck needs. Returns (per item, per group), each clip as describe_clip makes it."""
    ask, reply = deck["voices"]["prompt"], deck["voices"]["answer"]
    items = []
    for item in deck["items"]:
        spoken = item["say"] or item["answer"]
        clips = {"prompt": describe_clip(ask, 0, item["promptSay"] or item["prompt"]), "answer": describe_clip(reply, 1, spoken)}
        if slow(item):
            clips["slow"] = describe_clip(reply, 1, spoken, "-25%")
        items.append(clips)
    groups = dict.fromkeys(i["group"] for i in deck["items"] if i["group"])
    return items, {g: describe_clip(ask, 0, f"Section: {g}") for g in groups}


def voice_maker():
    """The edge-tts package, or None if it isn't installed."""
    if str(VOICE_LIB) not in sys.path:
        sys.path.insert(0, str(VOICE_LIB))
    importlib.invalidate_caches()
    try:
        import edge_tts
        return edge_tts
    except ImportError:
        return None


def install_voice_maker(log=print):
    log("Downloading the voice maker (edge-tts)…")
    done = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--quiet",
                           "--upgrade", "--target", str(VOICE_LIB), "edge-tts"], capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError("Install failed: " + (done.stderr.strip().splitlines() or ["unknown error"])[-1])
    log("Voice maker installed.")


def make_clips(jobs, log=print, progress=lambda done, total: None):
    """Make the clips in jobs, a list of (path, clip). Finished ones are kept if it stops early."""
    edge = voice_maker()
    if not edge:
        raise RuntimeError("The voice maker isn't installed yet.")
    failed, finished, looked_up = [], 0, {}

    async def one(gate, path, made):
        nonlocal finished
        async with gate:
            for attempt in range(4):
                try:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    temp = path.with_suffix(".tmp")
                    voice = looked_up.get(made["voice"], made["voice"])
                    await edge.Communicate(made["text"], voice, rate=made["rate"]).save(str(temp))
                    if temp.stat().st_size < 500:
                        raise RuntimeError("the clip came back empty")
                    temp.replace(path)
                    break
                except Exception as error:
                    if attempt == 3:
                        failed.append(made)
                        log(f'Could not make "{made["text"][:50]}": {error}')
                    else:
                        await asyncio.sleep(1.5 * 2 ** attempt)
            finished += 1
            progress(finished, len(jobs))

    async def run():
        # A language that isn't in VOICES gets the first voice on offer for it.
        plain = {made["voice"] for _, made in jobs if made["voice"].count("-") == 1}
        if plain:
            for voice in await edge.list_voices():
                if voice["Locale"] in plain:
                    looked_up.setdefault(voice["Locale"], voice["ShortName"])
        gate = asyncio.Semaphore(5)
        await asyncio.gather(*(one(gate, path, made) for path, made in jobs))

    log(f"Making {len(jobs)} voice clips…")
    asyncio.run(run())
    log(f"Made {len(jobs) - len(failed)} of {len(jobs)} clips.")
    if failed:
        raise RuntimeError(f"{len(failed)} clips failed. Check the internet connection, then run it again.")


# ------------------------------------------------------------ command line

def make_player(deck, voices=True, log=print):
    """One HTML page with the deck, the player and, if wanted, the recorded voices."""
    items, groups = deck_clips(deck)
    sound = {}
    if voices:
        wanted = {c["hash"]: c for c in [*(c for i in items for c in i.values()), *groups.values()]}
        jobs = [(CLIPS / f"{name}.mp3", c) for name, c in wanted.items() if not (CLIPS / f"{name}.mp3").exists()]
        if jobs:
            if not voice_maker():
                install_voice_maker(log)
            make_clips(jobs, log)
        for item, clips in zip(deck["items"], items):
            item["clips"] = {kind: c["hash"] for kind, c in clips.items()}
        deck = {**deck, "groupClips": {g: c["hash"] for g, c in groups.items()}}
        sound = {name: base64.b64encode((CLIPS / f"{name}.mp3").read_bytes()).decode() for name in wanted}
    data = json.dumps({"decks": [deck], "audio": sound}, ensure_ascii=False, separators=(",", ":"))
    for bad, safe in (("<", "\\u003c"), ("\u2028", "\\u2028"), ("\u2029", "\\u2029")):
        data = data.replace(bad, safe)
    page, engine = (HERE / "player.html").read_text("utf-8"), (HERE / "audio-deck.js").read_text("utf-8")
    return page.replace('<script src="audio-deck.js"></script>', f"<script>\n{engine}</script>").replace("/*DATA*/null", data)


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    names, flags = [a for a in sys.argv[1:] if not a.startswith("--")], [a for a in sys.argv[1:] if a.startswith("--")]
    if not names or set(flags) - {"--open", "--no-voices"}:
        sys.exit(__doc__)
    for source in map(Path, names):
        if not source.is_file():
            sys.exit(f"There is no file called {source}")
        deck, issues = parse_deck(source.read_text("utf-8-sig"))
        for problem in issues:
            print(f"{problem['level'].upper()} line {problem['line']}: {problem['text']}")
        if any(i["level"] == "error" for i in issues):
            sys.exit(f"Fix the errors in {source.name} first.")
        out = source.with_suffix(".html")
        try:
            page = make_player(deck, "--no-voices" not in flags)
        except RuntimeError as error:
            sys.exit(str(error))
        out.write_text(page, "utf-8", newline="\n")
        print(f"Made {out} ({len(deck['items'])} cards)")
        if "--open" in flags:
            import webbrowser
            webbrowser.open(out.resolve().as_uri())


if __name__ == "__main__":
    main()
