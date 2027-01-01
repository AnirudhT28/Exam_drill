# Exam Drill

Local web app that turns past exam papers into practice questions, works out why you got one
wrong, and picks the next one from that. Results and limits: [docs/results.md](docs/results.md).

![A wrong answer, what the student typed, and the cause the app found](docs/media/diagnosis.png)

## Why

I wanted to spend less time studying for the same grade. My theory is that every quantitative
exam has an ideal set of questions: solve those and you are ready for an A. Studying is then a
matter of finding the next one, the question just outside what you already know.

Over a semester I had Claude write me sets of 70 to 100 questions. They were good, but they
didn't adapt to me. Exam Drill does: it aims to make every next question the one you need most.

The biggest limitation today is the source material. The better the past papers you provide, the
more useful the app.

## Try it

Needs Node 24 and `ANTHROPIC_API_KEY`, or a sign-in from `ant auth login`.

```
npm install
npm run demo       # made-up maths course, opens in the browser
```

About 10 cents a question, capped at $5. For your own papers see [docs/usage.md](docs/usage.md).

## How it works

1. Reads the PDFs and maps every skill the exam tests.
2. Writes a new question. A second request solves it blind; if they disagree, it is thrown away.
3. You get one wrong and type a line about what you did.
4. Wrong method, bad set-up, slip or missing skill: each gets a different next question.

Simulated students with one weak spot master the course in about 40 questions, against 66 to 91
for a fixed set. No real student has used it for an exam yet.

## Develop

```
npm test
npm run typecheck
npm run build:web
npm run simulate   # simulated students, offline and free
```

## Layout

- `server/src/ingest/`: PDFs to questions, figures, topics and skills
- `server/src/drill/`: writing, checking, diagnosis, choosing what comes next
- `server/src/llm/ask.ts`: the only file that calls the model, and where spend is capped
- `server/src/sim/`: simulated students and the demo course
- `web/src/`: the page
- `docs/agents/`: briefs and log of the AI agents that built the adaptive part
- `CLAUDE.md`: house rules, from bugs that actually happened
