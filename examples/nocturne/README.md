# Nocturne

The third movement of Borodin's String Quartet No. 2, to try the desk with.

- `1 Score.musicxml` is from [OpenScore String Quartets](https://github.com/OpenScore/StringQuartets), which are CC0. This is the Notturno alone, taken out of the whole quartet.
- `timing.csv` was made by `find_timing.py` from the recording below. Nobody has corrected it by ear.
- The recording is Musopen's, in the public domain. It isn't kept here, so fetch it first:

```
curl -L -o examples/nocturne/recording.mp3 "https://archive.org/download/MusopenCollectionAsFlac/Borodin_StringQuartetNo.2inDMajor/AlexanderBorodin-StringQuartetNo.2InDMajor-03-NocturneAndante.mp3"
python3 score_desk.py examples/nocturne
```

The score has 120 grace notes and 30 trills that the desk leaves out.
