# Score desk

Plays a recording and a string quartet made from it, in step, over the quartet's score. Switch between the two at any bar, quote the place to an agent and say what you want there. The agent writes the music, so the page has no tools for it. Its piano is for finding the note to ask for.

```
python3 score_desk.py FOLDER
```

It needs Python 3.9 or later and ffmpeg. [docs/folder.md](docs/folder.md) says what goes in the folder and how an agent changes the notes. [examples/nocturne](examples/nocturne/README.md) is a piece to try.

## What is where

- `score_desk.py` opens a folder in the browser. `find_timing.py` works out where the beats are in a recording.
- `desk/` reads the folder and builds the page, and `page/` is the page. `sounds/` holds the strings it plays with.
- `t3/` shows the same page inside a T3 Code thread. The desk runs without it.
- `tests/` runs with `node tests/music.mjs && node --test --test-concurrency=4 tests/*.test.mjs`. It needs Node 22 and the headless browser that `npx playwright install chromium` fetches.

## Licence

MIT, in [LICENSE](LICENSE). What other people made keeps its own licence:

- The string sounds are from MuseScore_General, under the MIT licence in `sounds/LICENSE.md`.
- The score is engraved by abcjs, under the MIT licence in `page/vendor/abcjs-LICENSE.md`.
- The fonts' licences are beside them in `page/fonts/`.
- The nocturne is from OpenScore, which is CC0.
