"""Reads language packs and turns them into ordinary decks for the Audio Deck Engine."""
import json
import random
import re
import sys
from pathlib import Path

# The engine's master copy is in AutoHotkey/Tools. The copy in engine/audio-deck keeps
# this folder working on its own, and is refreshed here whenever the master changes.
ENGINE = Path(__file__).resolve().parent
AUDIO_DECK = ENGINE / "audio-deck"
MASTER = ENGINE.parent.parent / "Tools" / "Audio Deck Engine"


def refresh_audio_deck():
    AUDIO_DECK.mkdir(exist_ok=True)
    for name in ("audio-deck.js", "audio_deck.py"):
        master, copy = MASTER / name, AUDIO_DECK / name
        if master.is_file() and (not copy.exists() or copy.read_bytes() != master.read_bytes()):
            copy.write_bytes(master.read_bytes())


refresh_audio_deck()
sys.path.insert(0, str(AUDIO_DECK))


def read_pack(folder):
    """Load a language pack with its units in order. Returns (pack, issues)."""
    pack, issues, units = json.loads((folder / "pack.json").read_text("utf-8")), [], {}
    for path in sorted((folder / "units").glob("*.json")):
        unit = json.loads(path.read_text("utf-8"))
        units[unit["id"]] = unit
    for unit_id in pack["units"]:
        if unit_id not in units:
            issues.append({"level": "error", "line": 0, "text": f"{unit_id}: listed in pack.json but has no unit file"})
    pack["units"] = [units[u] for u in pack["units"] if u in units]
    pictures = json.loads((folder.parent / "pictures.json").read_text("utf-8"))
    for item in (i for unit in pack["units"] for i in unit["items"]):
        item["pic"] = pictures[item["id"]] if item["id"] in pictures else pictures.get(item["en"][0])
    for unit in pack["units"]:
        for note in unit["grammar"]:
            if len(note["body"].split()) > 200:
                issues.append({"level": "warning", "line": 0, "text": f"{note['id']}: keep grammar notes under 200 words"})
        for talk in unit.get("dialogues", []):
            for line in talk["lines"]:
                options = line.get("options")
                if options is not None and sum(o["correct"] for o in options) != 1:
                    issues.append({"level": "error", "line": 0, "text": f"{unit['id']}, {talk['title']}: each reply needs exactly one right option"})
        for story in unit.get("stories", []):
            for line in story["lines"]:
                if "ask" in line and sum(o["correct"] for o in line["options"]) != 1:
                    issues.append({"level": "error", "line": 0, "text": f"{unit['id']}, {story['title']}: each question needs exactly one right answer"})
                elif "ask" not in line and not (line.get("target") and line.get("en")):
                    issues.append({"level": "error", "line": 0, "text": f"{unit['id']}, {story['title']}: each line needs target and en"})
    return pack, issues


def number_drills(pack):
    """Numbers, prices, times and phone numbers to listen for. The same list every build."""
    pick, words, style = random.Random(7), pack["numberWords"], pack["drills"]
    drills = [{"kind": "number", "say": word, "answer": str(n), "show": f"{n}: {word}"} for n, word in enumerate(words)]
    for _ in range(40):
        a, b = pick.randint(1, 60), pick.choice([5, 10, 20, 25, 40, 50, 60, 75, 80, 90, 95, 99])
        say = style["price"].format(a=a, b=b)
        drills.append({"kind": "price", "say": say, "answer": f"{a}.{b:02d}", "show": say})
    for _ in range(40):
        h = pick.randint(0, 23) if style["clock24"] else pick.randint(1, 12)
        m = pick.choice([0, 5, 10, 15, 20, 30, 40, 45, 50])
        drills.append({"kind": "time", "say": style["time"].format(h=h, m=m), "answer": f"{h}:{m:02d}", "show": f"{h}:{m:02d}"})
    for _ in range(25):
        digits = [pick.randint(0, 9) for _ in range(6)]
        drills.append({"kind": "phone", "say": ", ".join(words[d] for d in digits), "answer": "".join(map(str, digits)), "show": " ".join(map(str, digits))})
    return list({d["kind"] + d["say"]: d for d in drills}.values())


def verb_lines(pack, verb):
    """Each form with its pronoun, as spoken. learn.js (verbForms) builds the same lines."""
    if verb.get("impersonal"):
        return [f"{pack['impersonal']} {verb['present'][2]}".strip()]
    return [f"{who.split('/')[0]} {form}" for who, form in zip(pack["pronouns"], verb["present"])]


def extra_lines(pack):
    """Everything in the target language that isn't an item: examples, verb forms, dialogues and stories."""
    for unit in pack["units"]:
        for item in unit["items"]:
            if item["pos"] == "verb":
                yield from verb_lines(pack, item)
        for note in unit["grammar"]:
            yield from (x["target"] for x in note["examples"])
        for talk in unit.get("dialogues", []):
            for line in talk["lines"]:
                yield from (o["target"] for o in line["options"] if o["correct"]) if "options" in line else (line["target"],)
        for story in unit.get("stories", []):
            yield from (line["target"] for line in story["lines"] if "target" in line)


def pack_to_deck(pack, issues):
    """Turn a language pack into an ordinary deck, in memory only.

    Items keep their pack IDs, so the Language Trainer's own review schedule
    (which uses those IDs) can decide what the audio player brings up.
    """
    items, known = [], set()

    def issue(where, message, level="error"):
        issues.append({"level": level, "line": 0, "text": f"{where}: {message}"})

    def add(source, group, english, target, note):
        if not re.match(rf"^{pack['id']}-[nvawps]-[0-9]{{4}}$", source["id"]):
            issue(source["id"], "not a valid ID")
        if source["id"] in known:
            issue(source["id"], "this ID is used twice")
        known.add(source["id"])
        if not source.get("retired"):
            items.append({"id": source["id"], "group": group, "prompt": english, "answer": target,
                          "promptSay": f"How do you say: {english.rstrip('.!?')}?",
                          "say": None, "note": note or None, "pause": None})

    for unit in pack["units"]:
        for item in unit["items"]:
            english, target, notes = item["en"][0], item["target"], []
            if item["pos"] == "noun":
                gender = pack["genders"].get(item.get("gender"))
                if not gender or "plural" not in item:
                    issue(item["id"], "a noun needs a gender and a plural")
                    continue
                target, english = f"{gender['article']} {target}", f"the {english}"
                if item["plural"]:
                    notes.append(f"Plural: {item['plural']}.")
            elif item["pos"] == "verb":
                if len(item.get("present", [])) != len(pack["pronouns"]) or not item.get("participle") or not item.get("aux"):
                    issue(item["id"], "a verb needs a present form for every pronoun, a participle and an auxiliary")
                    continue
                notes.append(", ".join(f"{p} {f}" for p, f in zip(pack["pronouns"], item["present"])) + ".")
            if item.get("note"):
                notes.append(item["note"])
            add(item, unit["title"], english, target, " ".join(notes))
        for sentence in unit.get("sentences", []):
            for used in sentence.get("uses", []):
                if used not in known:
                    issue(sentence["id"], f"uses {used}, which hasn't been taught yet", "warning")
            add(sentence, unit["title"], sentence["en"][0], sentence["target"], sentence.get("note"))

    return {"id": f"pack-{pack['id']}", "title": pack["name"], "pack": pack["id"],
            "slowFirst": True,
            "voices": {"prompt": "en-US", "answer": pack["ttsLang"]}, "items": items}, issues
