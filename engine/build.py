"""Builds the Language Trainer app and its voice clips.

    py engine/build.py            check the decks and build dist/
    py engine/build.py audio      make any missing voice clips, then build
    py engine/build.py clean      delete voice clips no deck uses any more
    py engine/build.py install    put the voice maker (edge-tts) in engine/voice-maker

Everything here can also be done from the app's Computer tab (engine/server.py).
"""
import base64
import hashlib
import json
import sys
import time
from pathlib import Path

from deckfiles import AUDIO_DECK, extra_lines, number_drills, pack_to_deck, read_pack
import audio_deck
from audio_deck import ID_RE, assign_ids, deck_clips, describe_clip, parse_deck

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE.parent
SRC, DIST = ENGINE / "src", ROOT / "dist"
DECKS, PACKS = ROOT / "decks", ROOT / "packs"
AUDIO = DIST / "audio"
audio_deck.VOICE_LIB = ENGINE / "voice-maker"
STANDALONE_BYTES = 15_000_000


# ------------------------------------------------------------------- decks

def has_errors(entry):
    return any(i["level"] == "error" for i in entry["issues"])


def clip_path(deck_id, made):
    return AUDIO / deck_id / f"{made['hash']}.mp3"


def load_all():
    """Read every deck and pack, and work out which voice clips each one needs."""
    found = []
    for path in sorted(DECKS.glob("*/deck.txt")):
        deck_id, ids_path = path.parent.name, path.parent / "ids.json"
        deck, issues = parse_deck(path.read_text("utf-8-sig"))
        if not ID_RE.match(deck_id) or deck_id.startswith("pack-"):
            issues.insert(0, {"level": "error", "line": 0,
                              "text": f'Rename the folder "{deck_id}": use small letters, numbers and dashes.'})
        entry = {"deck": {"id": deck_id, **deck}, "issues": issues}
        old = json.loads(ids_path.read_text("utf-8")) if ids_path.exists() else {}
        ids = assign_ids(deck_id, deck["items"], dict(old))
        if ids != old and not has_errors(entry):
            write_json(ids_path, ids)
        found.append(entry)
    for path in sorted(PACKS.glob("*/pack.json")):
        pack, issues = read_pack(path.parent)
        deck, issues = pack_to_deck(pack, issues)
        found.append({"deck": deck, "issues": issues, "pack": pack})

    for entry in found:
        deck, clips = entry["deck"], {}

        def want(made):
            clips[made["hash"]] = made
            return f"{deck['id']}/{made['hash']}.mp3"

        # Words in a language also get a slow recording.
        per_item, per_group = deck_clips(deck, slow=lambda item: deck.get("pack") and "-s-" not in item["id"])
        for item, made in zip(deck["items"], per_item):
            item.pop("line", None)
            item["clips"] = {kind: want(clip) for kind, clip in made.items()}
        deck["groupClips"] = {g: want(clip) for g, clip in per_group.items()}
        if "pack" in entry:
            pack = entry["pack"]
            pack["drills"] = number_drills(pack)
            lines = [*extra_lines(pack), *(d["say"] for d in pack["drills"])]
            pack["sounds"] = {text: want(describe_clip(pack["ttsLang"], 1, text)) for text in lines}
        entry["clips"] = clips
        entry["missing"] = [c for c in clips.values() if not clip_path(deck["id"], c).exists()]
    return found


def unused_clips(found):
    wanted = {clip_path(e["deck"]["id"], c) for e in found for c in e["clips"].values()}
    return [p for p in AUDIO.glob("*/*.mp3") if p not in wanted] if AUDIO.exists() else []


# --------------------------------------------------------------- the bundle

def write_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text, "utf-8", newline="\n")
    temp.replace(path)


def write_json(path, value):
    write_text(path, json.dumps(value, ensure_ascii=False, indent=1) + "\n")


def script_json(value):
    """JSON that is safe inside a <script> tag."""
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return text.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def build():
    """Bundle everything into dist/. Decks with errors are left out and reported."""
    found, decks, packs, sound = load_all(), [], [], {}
    for entry in found:
        if has_errors(entry):
            continue
        deck = entry["deck"]
        missing = {f"{deck['id']}/{c['hash']}.mp3" for c in entry["missing"]}
        items = [{**i, "clips": {k: v for k, v in i["clips"].items() if v not in missing}} for i in deck["items"]]
        decks.append({**deck, "items": items,
                      "groupClips": {k: v for k, v in deck["groupClips"].items() if v not in missing}})
        if "pack" in entry:
            pack = entry["pack"]
            packs.append({**pack, "sounds": {k: v for k, v in pack["sounds"].items() if v not in missing}})
        write_json(AUDIO / deck["id"] / "index.json",
                   {i["id"]: {k: Path(v).stem for k, v in i["clips"].items()} for i in items})
        for made in entry["clips"].values():
            path = clip_path(deck["id"], made)
            if path.exists():
                sound[f"{deck['id']}/{path.name}"] = path

    page = (SRC / "index.html").read_text("utf-8")
    page = page.replace("/*STYLES*/", (SRC / "styles.css").read_text("utf-8"))
    page = page.replace("/*AUDIO-DECK*/", (AUDIO_DECK / "audio-deck.js").read_text("utf-8"))
    for name in ("core", "learn", "player", "screens", "course", "practice", "app"):
        page = page.replace(f"/*{name.upper()}*/", (SRC / f"{name}.js").read_text("utf-8"))
    worker = (SRC / "sw.js").read_text("utf-8")
    version = hashlib.sha1((page + worker + script_json([decks, packs])).encode()).hexdigest()[:10]
    data = {"version": version, "built": time.strftime("%Y-%m-%d"), "decks": decks, "packs": packs}

    write_text(DIST / "index.html", page.replace("/*DATA*/null", script_json(data)))
    # The same app as one file that opens anywhere, with as many clips inside as
    # fit. Anything left out is spoken by the browser's own voice.
    data["audio"], room = {}, STANDALONE_BYTES
    for name, path in sound.items():
        room -= path.stat().st_size
        if room < 0:
            break
        data["audio"][name] = base64.b64encode(path.read_bytes()).decode()
    write_text(DIST / "language-trainer.html", page.replace("/*DATA*/null", script_json(data)))
    write_text(DIST / "sw.js", worker.replace("VERSION", version))
    write_text(DIST / "manifest.webmanifest", (SRC / "manifest.webmanifest").read_text("utf-8"))
    (DIST / "icons").mkdir(exist_ok=True)
    for icon in (SRC / "icons").glob("*.png"):
        (DIST / "icons" / icon.name).write_bytes(icon.read_bytes())
    return found


# ------------------------------------------------------------- voice clips

def voice_maker():
    return audio_deck.voice_maker()


def install_voice_maker(log=print):
    audio_deck.install_voice_maker(log)


def make_audio(log=print, progress=lambda done, total: None):
    """Make every clip that doesn't exist yet."""
    jobs = [(clip_path(e["deck"]["id"], c), c) for e in load_all() if not has_errors(e) for c in e["missing"]]
    if not jobs:
        return log("Every deck already has its voice clips.")
    audio_deck.make_clips(jobs, log, progress)


def clean_audio(log=print):
    found = load_all()
    unused, decks = unused_clips(found), {e["deck"]["id"] for e in found}
    for path in unused:
        path.unlink()
    for folder in (p for p in AUDIO.glob("*") if p.is_dir() and p.name not in decks):
        (folder / "index.json").unlink(missing_ok=True)
        if not any(folder.iterdir()):
            folder.rmdir()
    log(f"Deleted {len(unused)} unused clips.")


# ------------------------------------------------------------ command line

def report(found):
    """Print the state of every deck. Returns True if none has errors."""
    for entry in found:
        deck, total = entry["deck"], len(entry["clips"])
        print(f"{deck['id']}: {len(deck['items'])} cards, {total - len(entry['missing'])} of {total} voice clips")
        for problem in entry["issues"]:
            where = f"line {problem['line']}: " if problem["line"] else ""
            print(f"  {problem['level'].upper()} {where}{problem['text']}")
    unused = unused_clips(found)
    if unused:
        print(f"{len(unused)} clips are no longer used: {', '.join(p.parent.name + '/' + p.name for p in unused[:10])}")
    return not any(has_errors(e) for e in found)


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    command = sys.argv[1] if len(sys.argv) > 1 else "build"
    trouble = None
    try:
        if command == "audio":
            make_audio(progress=lambda done, total: done % 25 == 0 and print(f"  {done} of {total}", flush=True))
        elif command == "clean":
            clean_audio()
        elif command == "install":
            return install_voice_maker()
        elif command != "build":
            sys.exit(__doc__)
    except RuntimeError as error:
        trouble = str(error)
    clean = report(build())
    sys.exit(trouble or (0 if clean else 1))


if __name__ == "__main__":
    main()
