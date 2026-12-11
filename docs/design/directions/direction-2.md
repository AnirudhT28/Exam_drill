# Direction 2: the plate

The figure is mounted like a print: a pure white plate inside a grey mat, and it is the only white on the screen, so the cool grey desk around it never fights the scan and dark mode only has to dim one object. The student writes in ballpoint blue and the marker answers in red pen, ticks and crosses in the margin, as on a returned paper.

**Colours** (light / dark)
- desk, the page ground: #E7E9EC / #181A1D
- mat, the ring around the figure: #D5D9DE / #34383E
- plate, the figure's ground: #FFFFFF / #FFFFFF at brightness 0.86
- ink, text and primary button: #1D2125 / #E2E5E8 (secondary text is ink mixed 68% into desk)
- ballpoint, the student's answers and focus ring: #2442C4 / #93A6FF
- red pen, ticks, crosses, "can come from": #B3202A / #FF8C86

**Type**: STIX Two Text for the question, parts and worked answers (it is built to sit beside maths, next to KaTeX); Atkinson Hyperlegible for every control, label and the skill map. Scale 13 / 15 / 19 / 23 px; question at 19/1.6 (17 on phone), interface at 15/1.5. TeX source field in the system monospace.

**Spacing**: 8 px unit; parts separated by one hairline and 20 px; mat 12 px (8 on phone).

```
desktop >1060                                    phone 360
+----------+----------------------------------+  [band: 13 shares, levels]
| skill    | quiet line                       |  quiet line
| map      | +--mat---------+  setup text     |  +--mat (bleeds)--+
| 13 rows  | | +--plate---+ |  (a) [field]    |  | +--plate-----+ |
| level    | | | figure   | |  (b) (o)(o)(o)  |  | | figure,    | |
| bars and | | +----------+ |  (c) [tex]      |  | | scrolls in | |
| share %  | +--------------+     preview     |  | +------------+ |
|          |  Figure 1 (sticky)               |  +----------------+
|          |               [Check answers]    |  setup, parts
+----------+----------------------------------+  [Check answers  ]
```

**Specific to this brief**
- The figure column is sticky on desktop, so part (c) is still answered beside the bowl, as on paper.
- Dark mode keeps the plate white but dims it and steps down through the mat, so there is no white edge on near-black.
- A six-picture figure keeps its paper size and scrolls inside the plate (min 480 px) rather than shrinking letters.
- Waiting shows the empty plate with registration corners: the space the figure will fill, not a spinner.
- On phone the skill map folds into one band whose segment widths are exam shares and whose fill is the level.
- Marking is red-pen symbol plus word, never colour alone; no scores, only "two of three parts right".
