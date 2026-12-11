# Drill screen: design brief

Dec 10, 2026

## Who uses it

One engineering student revising for a multivariable calculus final. He sits at a laptop for an hour or more at a time, sometimes checks a question on his phone, and has used the real past papers, so he knows what the exam looks like on paper.

## The job of the screen

Read one exam question with its figure, answer it, find out what was wrong and why, and move on to the next. The question is the subject of the screen. Everything else is support.

## The content

- **A block:** a short setup paragraph, often one figure, and one to seven lettered parts.
- **Text is full of maths** written in TeX: integrals with limits, vectors, fractions. Maths must be as easy to read as in a printed paper.
- **The figure** is cut from a scanned or typeset exam page: black line art on a white background, sometimes a grid of six small labelled pictures. It cannot be recoloured and must stay legible.
- **Four kinds of part:** pick one of several choices; type a number (with a unit beside the field); type a formula (with a live preview); write a longer answer the student marks himself.
- **Three states of the screen:**
  1. *Answering*: the block, the answer controls, one "Check answers" button.
  2. *Waiting*: the next question is being written and checked, which takes about 30 seconds when none is ready. The screen says what is being prepared and for how long, and offers "Another topic" if it fails.
  3. *Feedback*: each part marked right or wrong, the student's answer beside the correct one, "This answer can come from: ..." under a wrong choice, the worked steps, the change in his level for the topic, then "Next question" and a quiet "This question is wrong".
- **A skill map:** thirteen topics, each with a level from 0 to 5 and its share of the exam. Always visible while drilling, never competing with the question.
- **A quiet line** above the block: topic, question type, difficulty.

## Constraints

- Works in light and dark. In dark, the figure keeps its white ground and must not glare.
- Works at phone width (360 px) with no horizontal page scroll. A wide formula or figure scrolls inside its own box.
- Visible keyboard focus; everything usable from the keyboard; reduced motion respected.
- Interface text is plain and specific: buttons say what happens.
- Fonts must be loadable from Google Fonts or be system fonts. KaTeX's own maths fonts are used for maths.

## What it must not be

A generic dashboard of cards, a chat app, or a flashcard game. No streaks, confetti or scores out of ten. It should feel like sitting down with a well-set exam paper that happens to answer back.

## Sample content for mock-ups

Use this made-up block in every direction, so they can be compared. Do not use text from any real exam.

> **Flux and the Divergence theorem · Flux through a capped surface · exam level**
>
> Let $E$ be the solid bounded below by the paraboloid $z = x^2 + y^2$ and above by the plane $z = 4$, and let $\mathbf{F} = \langle x z,\; y z,\; 3 \rangle$. The surface $S$ is the curved part of the boundary of $E$, oriented outward.
>
> *(figure: a line drawing of a paraboloid bowl closed by a flat disc, axes labelled $x$, $y$, $z$; draw a simple black-on-white SVG stand-in)*
>
> **(a)** Compute $\iiint_E \operatorname{div}\mathbf{F}\,dV$. *(a number)*
>
> **(b)** The flux of $\mathbf{F}$ through the top disc, with upward normal, is: *(choices)* $-12\pi$ · $0$ · $12\pi$ · $48\pi$
>
> **(c)** Write an iterated integral in cylindrical coordinates for the volume of $E$. *(a formula)*

Feedback state: (a) right, answer $\tfrac{128\pi}{3}$ (the mock-ups show $\tfrac{64\pi}{3}$, an error in the first version of this brief); (b) wrong, the student chose $0$, correct is $12\pi$, "This answer can come from: taking $\mathbf{F}\cdot\mathbf{k}$ to be zero on the disc"; (c) right. Show three or four worked steps for (b). Level for the topic stays at 2.

Skill map sample: Vectors and planes 3 (6%), Limits and continuity 2 (5%), Partial derivatives and the chain rule 2 (8%), Optimization 1 (6%), Multiple integrals 2 (14%), Change of variables 2 (7%), Parametric curves and line integrals 3 (8%), Conservative fields and Green's theorem 2 (10%), Parametric surfaces 1 (9%), Flux, Stokes and Divergence 2 (15%), Vector field plots 4 (5%), Graphs and level sets 3 (4%), Contour maps 2 (3%).

## The three directions and the choice

Three designers each produced one direction from this brief, with a different starting point: the typography, the figure, and the feedback state. The files are in `docs/design/directions/`. An independent reviewer, not told which starting point produced which file, looked at each one rendered at 1280 px and 360 px in light and dark and scored them.

| Direction | Maths | Figure | States | Map | Phone | Accessibility | Distinct | Ease of build | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1. Printed paper: hanging part letters, his answers in pen blue, marking in red | 5 | 3 | 4 | 3 | 4 | 4 | 4 | 5 | **32** |
| 2. Figure on a white plate in a grey mat, with a left rail | 3 | 5 | 3 | 4 | 4 | 3 | 4 | 3 | 29 |
| 3. Answer booklet with a marker's column down the right edge | 4 | 3 | 4 | 4 | 3 | 3 | 5 | 3 | 29 |

**Chosen: direction 1.** It is the only one where the question, the maths and the worked steps stay at printed-paper size in every state and at both widths. Its faults can be fixed by adding to it; the other two have structural faults (a narrow question column in 2, a squeezed phone layout in 3). It is also the simplest to build.

Tokens and layout: `docs/design/directions/direction-1.md` and `direction-1.html`.

**Changes required before it is built** (from the review):

1. Keep the skill map visible: sticky beside the question on a laptop; on a phone a one-line summary above the question ("Flux, Stokes and Divergence: level 2 of 5", "Show all") as a real disclosure button.
2. Give the figure direction 2's white plate: up to about 400 px, white ground dimmed slightly in dark, scrolling inside its own box, tested with a six-picture figure. Keep one column.
3. A strike-through does not reach rendered maths: mark a wrong answer with a label, not a line through it.
4. "Right" must not look like an error: keep the red tick and cross, but set the word "Right" in ink. Lay marks out in the grid, not by absolute position.
5. In feedback, show all the choices with text tags "your choice" and "correct", above "This answer can come from:".
6. End the feedback with a tally ("One part to revisit: (b) ...") beside the level line, and design the case where the level changes.
7. Number fields accept exact forms; show the hint "Write π as pi. Fractions are fine." Show a unit only when there is one.
8. The formula field grows and wraps (a textarea), so a long formula is not clipped at phone width.
9. Waiting and failed are two separate states.
10. The progress bar runs once and holds; the seconds counter sits outside the live region so it is not announced every second.
11. No italic accent on one phrase in the waiting headline.
12. The line above the block separates its three items with commas and uses the same topic name as the skill map.
13. Lining numerals, and no automatic hyphenation.
14. Design the self-marked part: a text area, then the model answer with "I had it right" and "I had it wrong".
15. No dimmed placeholder text; choice rows at least 44 px tall on a phone; the level number shown beside its bar; keep the custom radio buttons.

Item 7 changes the grading rule in the plan: a typed number may be an exact form such as `128pi/3`. The number parser accepts `pi` and `π` as factors.
