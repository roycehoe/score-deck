"""Pastes for the deck, so Quote writes in T3's message box.

T3 gives a page no way to write there, but it takes a paste made anywhere in its window. The page copies its
line, hands the keyboard to T3 and asks this for the paste, at an address that only this computer can reach and
only the page knows. It is given no text and sends nothing. It runs apart from server.py, because T3 stops that
one while a deck is still open, and it ends after twelve hours without a call.
"""

import hashlib
import json
import os
import secrets
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
BUILT = Path(os.environ.get("SCORE_DECK_BUILT", Path.home() / ".cache/score-deck/t3"))
SWIFT, HELPER, RUNNING = HERE / "paste.swift", BUILT / "paste", BUILT / "paster.json"
PASTE = os.environ.get("PASTE_WITH", str(HELPER))  # The tests put a stand-in here, so they never press a key.
IDLE = 12 * 3600


def address():
    """Where the page can ask for a paste. Starts the paster if it isn't up. None where it can't run."""
    if sys.platform != "darwin":
        return None
    mark = hashlib.sha256(SWIFT.read_bytes() + Path(__file__).read_bytes()).hexdigest()[:16]
    if RUNNING.exists():
        now = json.loads(RUNNING.read_text())
        if now["mark"] == mark and answers(now["at"]):
            return now["at"]
    BUILT.mkdir(parents=True, exist_ok=True)
    subprocess.run(["swiftc", "-O", "-o", str(HELPER), str(SWIFT)], check=True, capture_output=True)
    paster = subprocess.Popen([sys.executable, __file__], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True, text=True)
    at = paster.stdout.readline().strip()
    if not at:
        raise RuntimeError("The paster didn't start")
    RUNNING.write_text(json.dumps({"mark": mark, "at": at, "pid": paster.pid}))
    return at


def answers(at):
    try:
        return urlopen(at, timeout=1).status == 200
    except OSError:
        return False


class Deck(BaseHTTPRequestHandler):
    token, last = secrets.token_urlsafe(16), time.monotonic()

    def do_GET(self):
        """/TOKEN says the paster is up. /TOKEN/paste makes one paste and says whether it could."""
        if self.path == f"/{self.token}":
            return self.answer(200, {})
        if self.path != f"/{self.token}/paste":
            return self.answer(404, None)
        Deck.last = time.monotonic()
        self.answer(200, {"pasted": subprocess.run([PASTE]).returncode == 0})

    def answer(self, status, found):
        body = json.dumps(found).encode()
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Deck)
    print(f"http://127.0.0.1:{server.server_port}/{Deck.token}", flush=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    while time.monotonic() - Deck.last < IDLE:
        time.sleep(1)


if __name__ == "__main__":
    main()
