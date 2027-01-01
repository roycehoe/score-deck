#!/usr/bin/env python3
"""Opens a folder of music on the score deck, in the browser.

    python3 score_deck.py FOLDER

The folder holds a recording and the versions of a string quartet made from it. docs/folder.md describes it. When a
file in the folder changes, or a new version is added, the page takes it in by itself. Stop it with Control-C.

    python3 score_deck.py FOLDER --check

opens nothing. It reads the folder, says what the deck can't show, and lists the bars the newest version changed.
"""

import argparse
import os
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "deck"))
import build  # noqa: E402
import changes  # noqa: E402

BUILT = Path(os.environ.get("SCORE_DECK_BUILT", Path.home() / ".cache/score-deck/browser"))
LOOK = 1  # seconds between two looks at the folder


class Deck:
    """The page as it stands, kept in step with the folder."""

    def __init__(self, path):
        self.path, self.page, self.mark, self.told = path, b"", "", []
        self.update(build.Folder(path))

    def update(self, folder):
        mark = folder.mark()
        file, notices = build.built(folder.path, BUILT)
        live = f'<script>const MARK = "{mark}";\n{(build.PAGE / "live.js").read_text()}</script>'
        self.page, self.mark = (file.read_text() + live).encode(), mark
        for notice in notices:
            if notice not in self.told:
                print(notice)
        self.told = notices

    def watch(self):
        """Build again once the folder has changed and then stayed the same for one look, so a half-written file is left alone."""
        last, refused = self.mark, None
        while True:
            time.sleep(LOOK)
            try:
                folder = build.Folder(self.path)
                mark = folder.mark()
                if mark == last and mark not in (self.mark, refused):
                    try:
                        self.update(folder)
                        print(f"Took in the changes to {folder.path.name}. The newest version is {build.label(folder.versions[-1].stem)}.")
                    except build.Refused as error:
                        refused = mark
                        print(f"The page stays as it was. {error}")
                last = mark
            except (build.Refused, OSError) as error:
                # A file is being replaced, or something the deck needs has gone.
                if str(error) != last:
                    print(f"The page stays as it was. {error}")
                last = str(error)


def handler(deck):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            # Another site's page could otherwise reach this address under a name of its own.
            if self.headers.get("Host", "").split(":")[0] not in ("127.0.0.1", "localhost"):
                return self.answer(403, b"", "text/plain")
            if self.path == "/":
                return self.answer(200, deck.page, "text/html; charset=utf-8")
            if self.path == "/mark":
                return self.answer(200, deck.mark.encode(), "text/plain")
            self.answer(404, b"", "text/plain")

        def answer(self, status, body, kind):
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    return Handler


def check(path):
    data, notices = build.read(build.Folder(path))
    print("\n".join([*notices, changes.report(data)]))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("folder", type=Path)
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true", help="print the address and open nothing")
    p.add_argument("--check", action="store_true", help="only read the folder, and list what the newest version changed")
    args = p.parse_args()
    sys.stdout.reconfigure(line_buffering=True)
    try:
        if args.check:
            return check(args.folder)
        deck = Deck(args.folder)
    except build.Refused as error:
        sys.exit(str(error))
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), handler(deck))
    except OSError:
        sys.exit(f"Port {args.port} is taken, perhaps by another deck. Choose another with --port.")
    threading.Thread(target=deck.watch, daemon=True).start()
    at = f"http://127.0.0.1:{server.server_port}/"
    print(f"The deck is open at {at}")
    if not args.no_browser:
        webbrowser.open(at)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
