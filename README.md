# Score deck

A tool to help you arrange music for a string quartet.

![Bar 12 of the nocturne in Second try, with a fast run in violin 1 in red and "Red notes changed from First try" on the display](docs/deck.png)

## How you use it

1. Copy this repo onto your computer and start an agent that can edit files in it, such as Claude or Astra.
2. Name your music folder.
3. Tell it to read [docs/folder.md](docs/folder.md).

Then paste the music you want transcribed into the chat. Start working from there to pick out the voicings in the original scoring that AI is unable to pick up.

## Licence

MIT, in [LICENSE](LICENSE). What other people made keeps its own licence:

- The string sounds are from MuseScore_General, under the MIT licence in `sounds/LICENSE.md`.
- The score is engraved by abcjs, under the MIT licence in `page/vendor/abcjs-LICENSE.md`.
- The fonts' licences are beside them in `page/fonts/`.
- The nocturne is from OpenScore, which is CC0.
