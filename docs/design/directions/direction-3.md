# Direction 3: the answer booklet with a marker's margin

The sheet is an answer booklet with a ruled "for the marker" column down its right edge: empty while he answers, filling with checks while the next question is prepared, and carrying hand-drawn ticks and crosses once it is marked. Two inks, his blue-black pen and the examiner's crimson, tell apart what he wrote from what the paper says back.

## Colours (light / dark)
- Desk, page ground: `#E4E7EC` / `#121418`
- Sheet, the booklet: `#FFFFFF` / `#1D2026` (figure always on `#FFFFFF`, dimmed with brightness .86 in dark)
- Print, question text and buttons: `#1B1D22` / `#E3E5E9`
- Pen, everything the student enters: `#1E3A8A` / `#9DB6FF`
- Marker, ticks, crosses, correct answers, the named mistake, level change: `#B0153A` / `#FF8FA3`
- Rule, margin lines and quiet text: `#868D98` / `#7D8590`

## Type
- STIX Two Text: the question, worked steps, the named mistake (italic). Chosen to sit beside KaTeX like a typeset paper.
- Instrument Sans: interface, skill map, the student's typed answers, labels.
- KaTeX fonts for all maths. Scale 13 / 15 / 18 / 22 / 28 px; question body 18 px at 1.6 line height (17 px on phone), max 64ch.

## Spacing and layout
Unit 8 px. Sheet padding 32 x 40 px (20 x 16 on phone). Margin column 88 px (56 on phone), set off by a double rule.

Desktop
```
Skill map     quiet line: topic, type, difficulty
name ●●○○○ 6% +--------------------------------+------+
>Flux ●●○ 15% | setup paragraph + figure       |marker|
...           | (a) ...  You wrote / Answer    |  ✓   |
              | (b) choices, cause, steps 1-4  |  ✗   |
              +===== level 2, unchanged =======+------+
              [Next question]  This question is wrong
```
Phone (360)
```
| Flux...: level 2 of 5   Show all |
| setup, figure          |  mark   |
| (a) ...                |   ✓     |
[Next question]
```

## Specific to this brief
Right and wrong are carried by the shape of a marker's tick or cross plus a word, not colour alone. The wrong choice is ringed in his ink and the correct one in the marker's, with the cause written directly under it. The waiting state reuses the margin: each check on the new question earns a tick. The skill map shows the level as five dots and the exam share as a plain percentage, and folds to one line on a phone.
