"""Runs the app on this PC, with the Computer tab for editing decks and making voices.

    py engine/server.py           start it and open the browser

It only answers this PC, and only pages it sent itself.
"""
import json
import os
import secrets
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import build as builder
from build import DECKS, DIST, ENGINE, ROOT, SRC, write_json, write_text
from deckfiles import AUDIO_DECK
from audio_deck import ID_RE, assign_ids, parse_deck, slug

PORT = 8777
TOKEN = secrets.token_hex(16)
lock = threading.RLock()
job = {"name": "", "running": False, "log": [], "done": 0, "total": 0, "error": ""}


def own_deck(deck_id):
    """True for a deck folder the app may change. Packs and odd paths are refused."""
    return bool(ID_RE.match(deck_id)) and not deck_id.startswith("pack-")


def status(_):
    with lock:
        found = builder.load_all()
    return {
        "voiceMaker": builder.voice_maker() is not None,
        "unused": len(builder.unused_clips(found)),
        "job": job,
        "decks": [{"id": e["deck"]["id"], "title": e["deck"]["title"] or e["deck"]["id"],
                   "pack": bool(e["deck"].get("pack")), "cards": len(e["deck"]["items"]),
                   "clips": len(e["clips"]), "missing": len(e["missing"]), "issues": e["issues"]} for e in found],
    }


def start_job(sent):
    """Run one slow piece of work in the background, then rebuild the app."""
    global job
    work = {"audio": builder.make_audio,
            "install": lambda log, progress: builder.install_voice_maker(log),
            "clean": lambda log, progress: builder.clean_audio(log),
            "build": lambda log, progress: None}[sent["name"]]
    with lock:
        if job["running"]:
            return {"ok": False}
        this = job = {"name": sent["name"], "running": True, "log": [], "done": 0, "total": 0, "error": ""}

    def run():
        try:
            work(this["log"].append, lambda done, total: this.update(done=done, total=total))
        except Exception as error:
            this["error"] = str(error)
        try:
            with lock:
                builder.build()
            this["log"].append("App rebuilt.")
        except Exception as error:
            this["error"] = this["error"] or f"Build failed: {error}"
        this["running"] = False

    threading.Thread(target=run, daemon=True).start()
    return {"ok": True}


def save_deck(sent):
    deck_id, text, ids = sent.get("id"), sent["text"], sent.get("ids")
    deck, issues = parse_deck(text)
    if any(i["level"] == "error" for i in issues):
        return {"ok": False, "issues": issues}
    with lock:
        if not deck_id:
            base = deck_id = slug(deck["title"])
            number = 2
            while (DECKS / deck_id).exists():
                deck_id, number = f"{base}-{number}", number + 1
        if not own_deck(deck_id):
            return {"ok": False, "issues": [{"level": "error", "line": 0, "text": "Pick a different title."}]}
        folder = DECKS / deck_id
        if ids and not (folder / "ids.json").exists():
            # A deck that started on the phone keeps its IDs, and so its history.
            write_json(folder / "ids.json", {str(k): str(v) for k, v in ids.items()})
        write_text(folder / "deck.txt", text.replace("\r\n", "\n").strip() + "\n")
        builder.build()
    return {"ok": True, "id": deck_id, "issues": issues}


def remove_deck(sent):
    """Move a deck folder to removed-decks/. Nothing is deleted."""
    folder = DECKS / sent["id"]
    if not own_deck(sent["id"]) or not folder.is_dir():
        return {"ok": False}
    with lock:
        target = ROOT / "removed-decks" / f"{sent['id']}-{time.strftime('%Y%m%d-%H%M%S')}"
        target.parent.mkdir(exist_ok=True)
        folder.rename(target)
        builder.build()
    return {"ok": True}


def deck_text(sent):
    if not own_deck(sent["id"]):
        raise ValueError("bad deck id")
    return {"text": (DECKS / sent["id"] / "deck.txt").read_text("utf-8-sig")}


def open_folder(_):
    os.startfile(DECKS)
    return {"ok": True}


def parse_only(sent):
    """Used by the tests page, to compare this parser with the one in the app."""
    deck, issues = parse_deck(sent["text"])
    ids = assign_ids("test", deck["items"], sent.get("ids") or {})
    return {"deck": deck, "issues": issues, "ids": ids, "slug": slug(deck["title"])}


ROUTES = {"/api/status": status, "/api/job": lambda _: job, "/api/start": start_job, "/api/save": save_deck,
          "/api/remove": remove_deck, "/api/text": deck_text, "/api/folder": open_folder, "/api/parse": parse_only}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DIST), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def reply(self, data, kind="application/json", code=200):
        self.send_response(code)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def from_here(self):
        return self.headers.get("Host", "") in (f"localhost:{PORT}", f"127.0.0.1:{PORT}")

    def do_GET(self):
        if not self.from_here():
            return self.send_error(403)
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            page = (DIST / "index.html").read_text("utf-8")
        elif path == "/tests":
            page = (ENGINE / "tests.html").read_text("utf-8")
            page = page.replace("/*AUDIO-DECK*/", (AUDIO_DECK / "audio-deck.js").read_text("utf-8"))
            for name in ("core", "learn"):
                page = page.replace(f"/*{name.upper()}*/", (SRC / f"{name}.js").read_text("utf-8"))
        else:
            return super().do_GET()
        self.reply(page.replace("/*STUDIO*/null", json.dumps(TOKEN)).encode(), "text/html")

    def do_POST(self):
        if not self.from_here() or not secrets.compare_digest(self.headers.get("X-Studio", ""), TOKEN):
            return self.send_error(403)
        size = int(self.headers.get("Content-Length") or 0)
        if size > 5_000_000:
            return self.send_error(413)
        handle = ROUTES.get(self.path)
        if not handle:
            return self.send_error(404)
        try:
            result, code = handle(json.loads(self.rfile.read(size) or b"{}")), 200
        except Exception as error:
            result, code = {"error": f"{type(error).__name__}: {error}"}, 500
        self.reply(json.dumps(result, ensure_ascii=False).encode(), code=code)


class Server(ThreadingHTTPServer):
    allow_reuse_address = False  # or Windows lets a second copy share the port
    daemon_threads = True


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    url, show = f"http://localhost:{PORT}/", "--no-browser" not in sys.argv
    try:
        server = Server(("127.0.0.1", PORT), Handler)
    except OSError:
        print("Language Trainer is already running.")
        return show and webbrowser.open(url)
    builder.report(builder.build())
    print(f"\nLanguage Trainer is running at {url}\nKeep this window open while you use it. Close it to stop.", flush=True)
    if show:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
