# Direction 1: the marked paper

The screen is set like a printed exam paper. STIX Two Text matches the KaTeX maths, part letters hang in the left margin, and answers sit on ruled answer lines. Three voices tell you who is speaking: the paper in black serif, the student in blue sans, the marker in red italic with ticks and crosses drawn in the margin.

**Colours** (light / dark)
- Paper `#FFFFFF` / `#191B20`: the sheet
- Ink `#16181D` / `#E7E5E0`: the printed question, primary button
- Quiet `#5E6573` / `#9BA1AC`: running head, captions, skill map figures
- Rule `#CDD2DA` / `#3A3F48`: answer lines, hairlines, empty level bars
- Pen `#2346A8` / `#9CB8FF`: everything the student writes, focus ring
- Mark `#B3261E` / `#FF8E80`: the marker's verdicts, crosses, corrections
- The figure always sits on `#FFFFFF`; in dark it is dimmed to brightness .86.

**Type**: STIX Two Text (Google Fonts) for the paper, setup, parts, working and skill map, with old-style figures in prose and lining tabular figures in the map. Atkinson Hyperlegible for the student's typed answers, buttons and small control labels. KaTeX fonts for maths, scaled 1.08em to sit with STIX.
**Scale**: 12 / 14 / 16 / 19 (body, 28 px line) / 23 / 28 px. On phones the body is 17 on 26.
**Spacing unit**: 7 px (a quarter of the body line). Part letters hang 3.5rem (2.25rem on phones).

```
Desktop (>820 px)                              Phone (360 px)
+--------------------------------------------+ +------------------------+
| Math 241 final exam drill      Question 7  | | Math 241   Question 7  |
+-------------------------------+------------+ +------------------------+
|      Flux and the ... (italic) | Skill map  | | Flux and the Div...    |
|      Let E be the solid ...    | topic ▮▮▯ 2| | Let E be the solid ... |
|      +--figure, white--+       | ...    15% | | +--figure (scrolls)--+ |
|  (a) Compute ∭ div F dV        | (13 rows,  | | (a) Compute ...        |
|  ✓   Answer ________  unit      |  current   | |     Answer ____ unit   |
|  (b) ... ○ −12π ● 0 ○ 12π ○ 48π|  topic has | | (b) ○ −12π ● 0 ○ 12π   |
|  (c) ... Answer _____________  |  a pen     | | (c) Answer _________   |
|          Reads as ∫∫∫ ...      |  rule)     | | [   Check answers    ] |
|      [Check answers]           |            | | Skill map (full table) |
+-------------------------------+------------+ +------------------------+
```

**Specific to this brief**
- The student already knows how a past paper looks, so the question looks like one: hanging (a) (b) (c), ruled answer lines, a running head in place of a dashboard header.
- Feedback is marking, not a score. A red tick or cross goes in the margin under the letter, a wrong answer is struck through in red with the correct one beside it, and the working follows in the paper's serif.
- Colour carries meaning only: blue is always the student's own writing, red always the marker's. Nothing else is coloured, so the maths stays the loudest thing on the screen.
- The skill map is set as an examiner's table of marks: small type, tabular figures, five bar ticks per level, beside the paper on desktop and below it on phones.
- Waiting keeps the paper's voice: one serif sentence saying what is being written, three ruled steps, elapsed time against the usual 30 seconds, and "Another topic" if it fails.
