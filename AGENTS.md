# Score deck

This repo is public, with its whole history. Anything committed here stays readable, even after it is deleted.

- Never commit a recording, a score still in copyright, or anyone's private notes. Tests and examples use music in the public domain.
- The deck takes a recording, one or more versions of a string quartet, and the time of each bar in the recording. Its code doesn't transcribe or arrange. The agent in the chat does, and [docs/folder.md](docs/folder.md) tells it how to start from a recording alone.
- The agent writes the music. The person says what they want, such as a triplet or a trill, Quote tells the agent where, the agent changes the score and the person listens again. So the page has no way to write or edit notes, on purpose. The piano is for playing along to find the note to ask for.
- It works with any agent and in an ordinary browser. Anything that only one chat app needs stays in its own small part, and the deck runs without it.
- String quartets only.
- Keep paths on one person's computer out of the code.
- To change notes in somebody's quartet, read [docs/folder.md](docs/folder.md).

## Working on the code

- Run the tests before a commit: `node tests/music.mjs && node --test --test-concurrency=4 tests/*.test.mjs`, about a minute and a half. They need Node 22 and the headless browser that `npx playwright install chromium` fetches.
- `tests/music.mjs` makes the music they run on. Add a sign to its `study` when a test needs one.
- The page fits in 760 px of height at T3 Code's width, and nothing on it moves when the line or the version changes.
- A page for T3 Code stays under 5 MB, which is its limit.
- `deck/musicxml.py` counts every sign it can't show in `left_out`. A sign that is dropped without being counted is a bug.
- An agent knows only `docs/folder.md`. When the deck learns a sign, add how to write it there, and try the page on an agent that has read nothing else.
