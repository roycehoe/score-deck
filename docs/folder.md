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

Where the recording takes a repeat, list the bars again in the order they are played, under the numbers they have in the score. After bar 8 comes bar 1 again, at a later time. Where the recording leaves the repeat out, so does the file, and the desk plays and shows the bars in the order the file gives.

`python3 find_timing.py my-piece` writes the file by matching the recording's sound to the newest version, and works out which repeats the recording takes. It needs numpy, and a version that follows the recording bar for bar. Turn the metronome on and listen to check it. Where the clicks drift, correct the rows there.

**A finished performance** of the newest version can go in too, as a sound file with the same name, such as `2 Second try.mp3`. Without one, the desk plays the notes itself.

## For an agent

The desk has no way to write notes, on purpose. The person listens, says what they want and you write it. The piano on the desk is there for them to find the note they mean, and the red notes are there for them to check what you did.

They press Quote and paste a line like this into your chat, then say what they want:

```
1:03.7, bar 22, Second try: D4 beat 1, F#4 beat 2.5. the viola should have this
```

It gives the time in the recording, the bar, the version they heard and any notes they played on the desk's piano, with the beats they played them on. Beats count quarter notes, as in timing.csv. "Bar 12, 2nd time" is the second time round a repeat. Bar 12 is in the file once, so a change to it is heard both times. If they want it different the second time, write the repeat out or give it a second ending, and tell them the bars after it have new numbers.

1. Copy the newest version to a file with the next number and a short name for the key, such as `3 Third try.musicxml`. Leave the older ones as they are, because the red notes compare against them. An `.mxl` file is a zip with the score inside, so save the copy as plain `.musicxml`.
2. Change what they asked about in the copy, and nothing else. In MusicXML, find the bar by counting `<measure>` elements from 1 inside the player's `<part>`.
3. Run `python3 score_desk.py my-piece --check`. It says why it can't read the file, or lists every bar whose notes, signs, loudness or words changed, as it was and as it is now. Beats there are decimals, so the second 64th of beat 3 is on 3.0625. If it lists a bar nobody asked about, put that bar back.
4. Tell them what you changed. The open page takes the new version in by itself once the music has stopped.

### Writing it in MusicXML

`<divisions>`, in the first bar, is how many parts a quarter note is cut into, and every `<duration>` counts those. If a new rhythm doesn't come out whole, multiply `<divisions>` and every `<duration>`, `<offset>` and `<forward>` or `<backup>` in that part by the same number. The durations in a bar must still add up to the bar.

The examples below have 480 to a quarter note. In a file with 24, divide their durations by 20. Inside a `<note>` the order is `<grace>`, `<chord>`, `<pitch>` or `<rest>`, `<duration>`, `<tie>`, `<voice>`, `<type>`, `<dot>`, `<accidental>`, `<time-modification>`, `<stem>`, `<notehead>`, `<beam>`, `<notations>`.

`<alter>` is 1 for a sharp and -1 for a flat, and a note needs it even when the key signature already says so. An F sharp in D major is `<step>F</step><alter>1</alter>`.

**A group of three, five, six, seven or any other number.** Each note has the value it is printed with, how many go in the time of how many, and its real length. Five 16ths in the time of four take one beat, so each lasts 96. Three eighths in the time of two last 160 each.

```xml
<note><pitch><step>D</step><octave>5</octave></pitch><duration>96</duration><type>16th</type>
  <time-modification><actual-notes>5</actual-notes><normal-notes>4</normal-notes></time-modification>
  <notations><tuplet type="start"/></notations></note>
<!-- three more, without the tuplet tag -->
<note><pitch><step>A</step><octave>5</octave></pitch><duration>96</duration><type>16th</type>
  <time-modification><actual-notes>5</actual-notes><normal-notes>4</normal-notes></time-modification>
  <notations><tuplet type="stop"/></notations></note>
```

**Fast runs.** A 32nd is `<type>32nd</type>` and lasts 60, and a 64th is `<type>64th</type>` and lasts 30. The desk joins notes with beams by the beat in a bar that has no `<beam>` at all. In a bar that has some, write them for the new notes too, `<beam number="1">begin</beam>` on the first note under a beam, `continue` on those between and `end` on the last. Number 1 is enough, because the desk works out how many lines the beam has.

**Grace notes** go right before the note they lead to, and have no duration. `slash="yes"` draws the stroke through a quick one.

```xml
<note><grace slash="yes"/><pitch><step>C</step><alter>1</alter><octave>5</octave></pitch><type>eighth</type></note>
```

**Signs on a note** go in its `<notations>`:

```xml
<notations><ornaments><trill-mark/></ornaments></notations>
```

| Inside | Signs |
|---|---|
| `<ornaments>` | `<trill-mark/>`, `<turn/>`, `<inverted-turn/>`, `<mordent/>`, `<inverted-mordent/>`, `<tremolo type="single">3</tremolo>` |
| `<articulations>` | `<staccato/>`, `<staccatissimo/>`, `<accent/>`, `<strong-accent/>`, `<tenuto/>`, `<breath-mark/>` |
| `<technical>` | `<up-bow/>`, `<down-bow/>`, `<open-string/>`, `<harmonic/>`, `<snap-pizzicato/>`, `<thumb-position/>` |
| nothing | `<fermata/>`, `<arpeggiate/>`, `<slur type="start" number="1"/>` and its `stop` |

A trill goes to the next note of the key. `<accidental-mark>sharp</accidental-mark>` after `<trill-mark/>` raises that note, and `flat` or `natural` do the same. The tremolo's number is its strokes. Three is as fast as possible, and one or two are played and shown as the repeated notes they stand for.

**Loudness, hairpins and words** are `<direction>` elements before the note they start on:

```xml
<direction><direction-type><dynamics><mf/></dynamics></direction-type></direction>
<direction><direction-type><wedge type="crescendo"/></direction-type></direction>
<direction><direction-type><wedge type="stop"/></direction-type></direction>
<direction><direction-type><words>pizz.</words></direction-type></direction>
```

The `stop` goes before the note the hairpin leads to, which may be the first of the next bar.

`<sf/>`, `<sfz/>` and `<fp/>` work like `<mf/>`. After `pizz.` every note of that player is plucked until the word `arco`.

**Repeats** go in every player's bar. The first goes at the start of its bar and the second at the end:

```xml
<barline location="left"><repeat direction="forward"/></barline>
<barline location="right"><repeat direction="backward"/></barline>
```

First and second endings are `<ending number="1" type="start"/>` and `type="stop"` in barlines of the same kind, before the `<repeat>`. D.C., D.S., Fine and To Coda are read from their words.

## What it can't show yet

When it opens a folder, the desk names every sign it leaves out or shows another way, and how many there are. The common ones in printed quartets are these:

- Two voices on one staff are shown as chords.
- A slur inside another slur, a glissando, a fingering and a caesura are left out.
- Notes under a line such as 8va are shown where they sound.
- Notes shorter than a 64th are drawn as 64ths, at the speed they have.
- A change of clef inside a bar takes over in the next bar.

A fermata is shown but doesn't stretch the time, because timing.csv already says how long the recording holds the note.

It refuses a score that isn't for four players, one with quarter tones, and one whose players have different key signatures.
