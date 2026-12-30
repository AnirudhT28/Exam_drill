<img src="assets/icon.svg" width="64" height="64" alt="">

# Exam Drill

Give it a course's past exam papers. It writes new questions in that exam's format, works out why you got one wrong, and chooses the next question from that.

![A wrong answer, the line the student typed about what they did, and the app's reading of what went wrong](docs/media/diagnosis.png)

It runs on your own computer, for one student, in the browser.

## Why

I used to study from question packs that I asked Claude to write from past papers. The questions were good. The pack was the same whatever I got wrong, and I spent most of my time on questions I could already do.

The idea behind this project is that every exam has a small set of problems that covers every angle it tests, and that the fastest way through it is different for each student. So the app keeps a map of those angles, a record of where I stand on each one, and the reason for every miss. The promise is the fewest questions to mastery, not an endless supply of them.

## How it works

```mermaid
flowchart LR
  A[Past papers, PDF] --> B[Topics, question types<br>and the angles inside them]
  B --> C[Writer: a new question<br>in the exam's format]
  C --> D[Separate request solves it<br>without seeing the key]
  D -- disagrees --> C
  D -- agrees --> E[You answer]
  E -- wrong --> F[You type what you did;<br>the cause is worked out]
  F --> G[Next question chosen<br>from the cause]
  E -- right --> G
  G --> C
```

1. **Read the papers.** Questions, figures and answers are pulled out of the PDFs and sorted into topics and question types. Inside each type it names the *angles*: the separate ideas you have to be able to handle, and which ones depend on which.
2. **Write a question, then try to break it.** One request writes a new question. A second request solves it without seeing the answer key. If the two disagree, the question is thrown away.
3. **Ask why.** After a wrong answer you type one line about what you did. The app sorts the miss into a cause: wrong method, right method set up wrong, a slip, a missing earlier skill, or a misread question.
4. **Choose the next question from the cause.** A wrong method gets questions where the only task is to pick the method. A wrong set-up gets the same idea with a different set-up. A slip gets one quick check. A missing skill sends you back to it first.
5. **Count what is mastered.** An angle is mastered after three right answers without help, on at least two questions, at least two days apart.

Below, a student added +30% and −20% as if they were +10%. Two questions later this follow-up arrived. It asks only which calculation to use, and that mistake is one of the wrong choices.

![A follow-up question that asks only which calculation gives the price after two percentage changes](docs/media/loop-4.png)

## Results

Nothing here shows that anyone learns faster. No student has used the app for a real exam yet. What has been measured is whether the parts do what they are meant to.

**Simulated students** (`npm run simulate`; no model involved). Each student is a written rule, for example "cannot set up one angle until it has had two follow-ups of the right kind". 200 students per case went through the app's real selection rules on a made-up course of 12 angles, and through three other ways of choosing questions. The targets were fixed before the code was written.

| Student | This app | Fixed set, same for everyone | Random |
| --- | --- | --- | --- |
| No weakness | 36 | 36 | 82 |
| One weakness | 39 | 91 | 110 |
| Two weaknesses | 42 | 93 | 120 |
| One weakness, every cause read wrongly | 41 | 85 | 107 |

Median questions until every angle is mastered. [Full tables](docs/reports/f7-simulation.md) and [what they do not show](docs/reports/f7-findings.md).

Two targets were missed, and are left as they are:

- **Finding the weakness within 6 questions:** target 90% of students, measured 55 to 78%. The app checks earlier skills first, which delays the first question on the weak one.
- **Fewer questions than the fixed set for 90% of students:** met in 10 of 11 cases. For a student who slips only half the time it was 85.5%, because some never slipped and tied. In that same case 40 of 200 weak angles were called mastered too early: three right answers are not enough evidence for a student like that.

**The real model, on the made-up course** (one run, $0.80; [report with every question](docs/reports/realcheck-2026-12-30.md)):

| Check | Result |
| --- | --- |
| Cause of a miss matches the cause each of 20 written cases was built around | 19 of 20 |
| Question written and passed the separate solver, for each of the six purposes | 6 of 6 |
| A judge shown only the question picks the mistake it was written for | 4 of 6 (a guess is right 1 in 4) |
| Angle map: hand-written angles the model's map also has | 12 of 12, though it built 18 |

Twenty cases is a first look, not an accuracy figure.

**Answer keys.** On an earlier version, two reviewers solved 55 question parts written from a real calculus final before opening the keys, and found none wrong. The reviewers were the same model family as the writer, so that number is weaker than it looks.

## Decisions

- **A second request checks every key, and disagreement discards the question.** A wrong key costs more trust than a slow question. It adds about a quarter to the cost of each question.
- **A typed line, not a photo of working.** One line is quick to give and cheap to read. It tells the app less than the working would.
- **Nothing that could cue the answer is shown before you commit.** That includes the reason a follow-up was chosen, because knowing "this one is about your sign error" would make the result worthless as evidence.
- **Targets before measurements.** The simulation's pass marks were written first, and the two that failed were reported rather than moved.
- **Questions can be prepared ahead at half price.** A live question costs about 10 cents and takes 30 to 45 seconds. A set sent to the batch service costs about half and is ready with no wait, but cannot react to mistakes you have not made yet.

## Limits

- No real student has used it for an exam. Whether it raises a score is unknown.
- Since the angle map was added it has only run on a made-up course.
- Figures are reused from the papers, never drawn. About one crop in five from scanned papers is wrong and has to be excluded by hand.
- The original past-paper questions are used as references only. Serving them as practice is not built.
- One student, one computer. No accounts and no hosting.
- Reading 8 papers took about 6 minutes and $8.

## Try it

You need Node 24 and a Claude API credential.

```sh
npm install
npm run demo
```

This stores a small made-up maths course, starts the app at http://127.0.0.1:5180 and opens it. Questions are written as you go at about 10 cents each, up to a $5 limit the command sets. For the credential it uses `ANTHROPIC_API_KEY` if set, or a sign-in from the [`ant`](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart) command (`ant auth login`).

To use your own papers, and for every other command, see [docs/usage.md](docs/usage.md).

## How it was built

The adaptive part was built by a team of five AI agents: a lead that planned and checked but wrote no product code, two builders, one that owned the measurements, and a reviewer that read every change without seeing the builder's account of it. I set the goal and the direction; the detailed rules were proposed along the way and are marked as such in the design. The [role briefs](docs/agents/README.md), the [design with its pass marks](docs/superpowers/specs/2026-12-23-adaptive-mastery-design.md) and the [log of what each agent did and what the reviewers caught](docs/agents/STATUS.md) are in the repository. Twice the reviewers caught the progress view giving away why a question had been chosen before it was answered; both were fixed before anything was merged.

## Next

- Use it for a real course and record what changes.
- Make finding a weakness faster, and ask for more evidence before calling an angle mastered.
- Put the real past-paper questions into the set.
