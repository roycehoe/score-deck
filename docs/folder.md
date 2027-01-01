# A folder of music

The desk opens one folder. It reads the files in it and never changes them.

```
my-piece/
  recording.mp3            the original recording
  1 Draft.musicxml         the first version of the quartet
  2 Second try.musicxml    the next version
  timing.csv               when each beat happens in the recording
```

Open it with `python3 score_desk.py my-piece`. It needs Python 3.9 or later and ffmpeg, and opens in the browser.

## The files

**recording** is one sound file called `recording`, with any ending ffmpeg can read.

**Versions** are MusicXML files, which MuseScore, Sibelius, Finale and Dorico all export, plain (`.musicxml`) or compressed (`.mxl`). The number in front sets the order and the rest is the name on the key. Changed notes show in red against the version before.

- Each has four parts, in the order violin 1, violin 2, viola, cello.
- All versions have the same bars. One whose bars differ from the newest is left out.
- Bar 1 is the first bar in the file, whatever number the score prints there.
- Rehearsal marks become the places the Theme keys go to, so "Chorus" is more use than "A".
- Chord symbols show over the score. Without them, the desk names the chords from the notes.

**timing.csv** says where the score is in the recording:

```
bar,beat,seconds
1,1,0.00
1,3,1.96
2,1,2.90
```

Beats count quarter notes from 1, whatever the meter, so the second dotted beat of a 6/8 bar is beat 2.5. Not every beat needs a row, because the desk spreads the time evenly between two rows. Without the file the desk guesses from the tempo marks, and says so on its display.

`python3 find_timing.py my-piece` writes the file by matching the recording's sound to the newest version. It needs numpy, and a version that follows the recording bar for bar. Turn the metronome on and listen to check it. Where the clicks drift, correct the rows there.

**A finished performance** of the newest version can go in too, as a sound file with the same name, such as `2 Second try.mp3`. Without one, the desk plays the notes itself.

## For an agent

The person listening presses Quote and pastes a line like this into your chat, then says what is wrong:

```
1:03.7, bar 22, Second try: D4 beat 1, F#4 beat 2.5. the viola should have this
```

It gives the time in the recording, the bar, the version they heard and any notes they played on the desk's piano, with the beats they played them on. Beats count quarter notes, as in timing.csv.

1. Copy the newest version to a file with the next number, such as `3 Third try.musicxml`. Leave the older ones as they are, because the red notes compare against them.
2. Change the notes they asked about in the copy, and no others. A bar must still add up. In MusicXML, find the bar by counting `<measure>` elements from 1 inside the player's `<part>`.
3. Save. The page takes the new version in by itself once the music has stopped. The terminal says so, or says why it can't read the file.

## What it can't show yet

The desk names these when it opens a folder, and leaves them out of the score and the sound:

- grace notes, trills, turns and mordents, and tremolo between two notes
- fermatas, glissandos and rolled chords
- repeat signs, so a repeated passage has to be written out

It shows `sf` and `fz` as accents, `fp` as `p` with an accent, and two voices on one staff as chords.

It refuses a score with a rhythm finer than a 32nd note or in groups of five or seven, and one that isn't for four players.
