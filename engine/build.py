"""Builds the Language Trainer app and its voice clips.

    py engine/build.py            check the decks and build dist/
    py engine/build.py audio      make any missing voice clips, then build
    py engine/build.py clean      delete voice clips no deck uses any more
    py engine/build.py install    put the voice maker (edge-tts) in engine/voice-maker

Everything here can also be done from the app's Computer tab (engine/server.py).
"""
import asyncio
import base64
import hashlib
import importlib
import json
import subprocess
import sys
import time
from pathlib import Path

from deckfiles import ID_RE, assign_ids, extra_lines, number_drills, pack_to_deck, parse_deck, read_pack

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE.parent
SRC, DIST = ENGINE / "src", ROOT / "dist"
DECKS, PACKS = ROOT / "decks", ROOT / "packs"
AUDIO = DIST / "audio"
VOICE_LIB = ENGINE / "voice-maker"
STANDALONE_BYTES = 15_000_000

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


# ------------------------------------------------------------------- decks

def has_errors(entry):
    return any(i["level"] == "error" for i in entry["issues"])


def describe_clip(voice_code, role, text, rate="+0%"):
    """A clip is named by what it says, so changed text always gets a new clip."""
    voice = VOICES.get(voice_code, (voice_code, voice_code))[role]
    name = hashlib.sha1(f"{voice}|{rate}|{text}".encode()).hexdigest()[:16]
    return {"hash": name, "voice": voice, "rate": rate, "text": text}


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

        ask, reply = deck["voices"]["prompt"], deck["voices"]["answer"]
        for item in deck["items"]:
            item.pop("line", None)
            spoken = item["say"] or item["answer"]
            item["clips"] = {"prompt": want(describe_clip(ask, 0, item["promptSay"] or item["prompt"])),
                             "answer": want(describe_clip(reply, 1, spoken))}
            if deck.get("pack") and "-s-" not in item["id"]:
                item["clips"]["slow"] = want(describe_clip(reply, 1, spoken, "-25%"))
        groups = dict.fromkeys(i["group"] for i in deck["items"] if i["group"])
        deck["groupClips"] = {g: want(describe_clip(ask, 0, f"Section: {g}")) for g in groups}
        if "pack" in entry:
            pack = entry["pack"]
            pack["drills"] = number_drills(pack)
            lines = [*extra_lines(pack), *(d["say"] for d in pack["drills"])]
            pack["sounds"] = {text: want(describe_clip(reply, 1, text)) for text in lines}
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
    log("Downloading edge-tts into engine/voice-maker…")
    done = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--quiet",
                           "--upgrade", "--target", str(VOICE_LIB), "edge-tts"], capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError("Install failed: " + (done.stderr.strip().splitlines() or ["unknown error"])[-1])
    log("Voice maker installed.")


def make_audio(log=print, progress=lambda done, total: None):
    """Make every clip that doesn't exist yet. Finished clips are kept if it stops early."""
    edge = voice_maker()
    if not edge:
        raise RuntimeError("The voice maker isn't installed yet.")
    jobs = [(clip_path(e["deck"]["id"], c), c) for e in load_all() if not has_errors(e) for c in e["missing"]]
    if not jobs:
        return log("Every deck already has its voice clips.")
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
