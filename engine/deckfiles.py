"""Reads deck.txt files and language packs, and turns both into the same deck shape."""
import json
import random
import re
import unicodedata

MAX_ANSWER_WORDS = 25
VOICE_RE = re.compile(r"^[a-z]{2,3}-[A-Z]{2}(-[A-Za-z]+)?$")
ID_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")

# engine/src/core.js has the same parser, for decks imported on the phone.
# engine/tests.html checks that the two agree. Change them together.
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
    for unit in pack["units"]:
        for note in unit["grammar"]:
            if len(note["body"].split()) > 200:
                issues.append({"level": "warning", "line": 0, "text": f"{note['id']}: keep grammar notes under 200 words"})
        for talk in unit.get("dialogues", []):
            for line in talk["lines"]:
                options = line.get("options")
                if options is not None and sum(o["correct"] for o in options) != 1:
                    issues.append({"level": "error", "line": 0, "text": f"{unit['id']}, {talk['title']}: each reply needs exactly one right option"})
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


def extra_lines(pack):
    """Everything in the target language that isn't an item: examples and dialogues."""
    for unit in pack["units"]:
        for note in unit["grammar"]:
            yield from (x["target"] for x in note["examples"])
        for talk in unit.get("dialogues", []):
            for line in talk["lines"]:
                yield from (o["target"] for o in line["options"] if o["correct"]) if "options" in line else (line["target"],)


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
            "voices": {"prompt": "en-US", "answer": pack["ttsLang"]}, "items": items}, issues
