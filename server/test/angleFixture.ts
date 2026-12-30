import type { Db } from "../src/db/open.js";
import { addPaper, createCourse, mapOf, papersOf, questionsOf, replaceMap, replaceQuestions, setPaperFacts, setPartAnswers } from "../src/db/records.js";
import type { ExamMap, Kind } from "../src/types.js";

/*
 * A made-up course, "Larkmoor practical maths", written by hand for the tests, the simulation and the real-model check.
 * No question here comes from an exam paper; the island of Larkmoor, its papers and its currency (crowns) do not exist.
 * The angle graph and the angle of each part are the expected answer that a built angle map is compared with.
 * This file must stay free of the test runner, because commands load it too.
 */

export const COURSE_NAME = "Larkmoor practical maths";

export type FixtureTopic = { name: string; toolkit: string[]; usualMistakes: string[]; types: string[] };

/** `type` is the name of the one question type it belongs to; `requires` lists the keys of its prerequisite angles. */
export type FixtureAngle = { key: string; type: string; name: string; description: string; mistakes: string[]; requires: string[] };

/** `choices` and `mistakes` are present on choice parts only; there `answer` is the text of the right choice. */
export type FixturePart = {
  label: string; kind: Kind; angle: string; prompt: string; answer: string; steps: string[];
  choices?: string[]; mistakes?: Array<{ choice: string; mistake: string }>;
};
export type FixtureQuestion = { paper: string; ref: string; type: string; setup: string; parts: FixturePart[] };

const PERCENT = "Price after percentage changes";
const COMPOUND = "Amount growing at a compound rate";
const LINE = "Straight-line rule from a situation";
const QUADRATIC = "Best value of a quadratic";
const DRAWS = "Several draws from one container";
const UPDATE = "Working back from an observed result";

export const TOPICS: FixtureTopic[] = [
  {
    name: "Percentages and growth",
    toolkit: ["a change of r percent multiplies by 1 + r/100", "amount = start × (factor per period)^(number of periods)", "logarithms bring an unknown exponent down"],
    usualMistakes: ["adds percentages of different amounts", "uses a yearly rate for a shorter period"],
    types: [PERCENT, COMPOUND],
  },
  {
    name: "Linear and quadratic models",
    toolkit: ["rate = change in output / change in input", "y = fixed part + rate × x", "x(b - ax) is largest at x = b/(2a) when that x is allowed"],
    usualMistakes: ["divides the change in input by the change in output", "ignores the limits on the input"],
    types: [LINE, QUADRATIC],
  },
  {
    name: "Chance",
    toolkit: ["multiply along a branch, add across branches", "P(at least one) = 1 - P(none)", "P(A given B) = P(A and B) / P(B)"],
    usualMistakes: ["puts a drawn item back", "swaps the condition and the event"],
    types: [DRAWS, UPDATE],
  },
];

export const ANGLES: FixtureAngle[] = [
  {
    key: "successive-changes", type: PERCENT, name: "Combining successive changes",
    description: "Combine percentage changes made one after another by multiplying their factors, because each change acts on a new amount.",
    mistakes: ["adds the percentages", "applies only the first change"],
    requires: [],
  },
  {
    key: "reverse-percentage", type: PERCENT, name: "Recovering the amount before a change",
    description: "Find the amount before a percentage change by dividing by the factor of the change.",
    mistakes: ["takes the percentage of the final amount", "multiplies by the factor instead of dividing"],
    requires: ["successive-changes"],
  },
  {
    key: "growth-periods", type: COMPOUND, name: "Matching rate and periods",
    description: "Turn the stated rate and time into a factor for one period and the number of those periods.",
    mistakes: ["uses the yearly rate for every month", "counts years when the factor is for a month"],
    requires: ["successive-changes"],
  },
  {
    key: "solve-time", type: COMPOUND, name: "Solving for the time",
    description: "Find how long growth takes to reach a target by dividing by the starting amount and taking logarithms.",
    mistakes: ["treats the growth as a straight line", "gives the number of periods as if it were the time"],
    requires: ["growth-periods"],
  },
  {
    key: "rate-from-two-points", type: LINE, name: "Rate from two readings",
    description: "Find the constant rate, with its sign, as the change in output divided by the change in input.",
    mistakes: ["divides the input change by the output change", "drops the sign of a falling quantity"],
    requires: [],
  },
  {
    key: "fixed-part", type: LINE, name: "Finding and reading the fixed part",
    description: "Find the value at input zero from the rate and one reading, and say what it means in the situation.",
    mistakes: ["takes the first reading as the fixed part", "reads the fixed part as a rate"],
    requires: ["rate-from-two-points"],
  },
  {
    key: "build-quadratic", type: QUADRATIC, name: "Building the product to optimise",
    description: "Use the linear rule that ties two quantities together to write their product in one variable.",
    mistakes: ["writes the linked quantity and forgets to multiply", "keeps one factor fixed while the other varies"],
    requires: ["fixed-part"],
  },
  {
    key: "best-within-limits", type: QUADRATIC, name: "Best value within the limits",
    description: "Compare the turning point with the inputs the situation allows, and use the nearest end when it lies outside them.",
    mistakes: ["gives the turning point although it is not allowed", "gives the best output when the best input is asked"],
    requires: ["build-quadratic"],
  },
  {
    key: "without-replacement", type: DRAWS, name: "Chances that change between draws",
    description: "Multiply the chances of draws in order, reducing the counts after each item is kept out.",
    mistakes: ["uses the first draw's chance for every draw", "reduces the total but not the count of the drawn kind"],
    requires: [],
  },
  {
    key: "at-least-one", type: DRAWS, name: "At least one by the complement",
    description: "Find the chance of at least one by subtracting the chance of none from 1.",
    mistakes: ["gives the chance of none", "gives the chance of exactly one"],
    requires: ["without-replacement"],
  },
  {
    key: "total-chance", type: UPDATE, name: "Total chance of the observed result",
    description: "Add the chance of the observed result over every group it can come from, each weighted by the size of the group.",
    mistakes: ["adds the rates without weighting them", "counts only the group of interest"],
    requires: ["without-replacement"],
  },
  {
    key: "reverse-condition", type: UPDATE, name: "Reversing the condition",
    description: "Find the chance of a group given the result by dividing that group's share of the result by the total chance of the result.",
    mistakes: ["gives the chance of the result given the group", "gives the joint chance without dividing"],
    requires: ["total-chance"],
  },
];

const FIRST = "larkmoor-2031";
const SECOND = "larkmoor-2032";

export const QUESTIONS: FixtureQuestion[] = [
  {
    paper: FIRST, ref: "1", type: PERCENT,
    setup: "The harbour shop on Larkmoor changes its prices with the season. All prices are in crowns.",
    parts: [
      {
        label: "a", kind: "choice", angle: "successive-changes",
        prompt: "A kettle costs 60 crowns. Its price is raised by 20% in spring and the new price is cut by 15% in autumn. What does it cost after both changes?",
        choices: ["63 crowns", "61.2 crowns", "72 crowns", "81 crowns"], answer: "61.2 crowns",
        steps: ["The factors are 1.20 and 0.85.", "60 × 1.20 × 0.85 = 61.2."],
        mistakes: [
          { choice: "63 crowns", mistake: "adds the percentages to get a 5% rise" },
          { choice: "72 crowns", mistake: "applies only the first change" },
          { choice: "81 crowns", mistake: "treats the cut as a second rise and adds the percentages" },
        ],
      },
      {
        label: "b", kind: "value", angle: "reverse-percentage",
        prompt: "After a 15% cut a lantern costs 51 crowns. What did it cost, in crowns, before the cut?",
        answer: "60", steps: ["The cut multiplied the old price by 0.85.", "51 / 0.85 = 60."],
      },
    ],
  },
  {
    paper: FIRST, ref: "2", type: COMPOUND,
    setup: "A boat fund holds 2000 crowns. It earns interest at 6% a year, added monthly at one twelfth of the yearly rate. Nothing is paid in or taken out.",
    parts: [
      {
        label: "a", kind: "expression", angle: "growth-periods",
        prompt: "Write an expression for the amount in the fund, in crowns, after 3 years.",
        answer: "2000(1.005)^{36}", steps: ["The monthly factor is 1 + 0.06/12 = 1.005.", "Three years hold 36 months, so the amount is 2000(1.005)^{36}."],
      },
      {
        label: "b", kind: "value", angle: "solve-time",
        prompt: "After how many whole months does the fund first hold at least 2400 crowns?",
        answer: "37", steps: ["Solve 1.005^n = 2400/2000 = 1.2.", "n = ln 1.2 / ln 1.005 ≈ 36.6, so the first whole month is 37."],
      },
    ],
  },
  {
    paper: FIRST, ref: "3", type: LINE,
    setup: "The island ferry charges for a crate by a straight-line rule in its mass. A 4 kg crate costs 19 crowns and a 10 kg crate costs 37 crowns.",
    parts: [
      {
        label: "a", kind: "value", angle: "rate-from-two-points",
        prompt: "How many crowns does each extra kilogram add?",
        answer: "3", steps: ["The charge rises by 37 - 19 = 18 crowns over 10 - 4 = 6 kg.", "18 / 6 = 3."],
      },
      {
        label: "b", kind: "value", angle: "fixed-part",
        prompt: "What is the fixed part of the charge, in crowns?",
        answer: "7", steps: ["At 4 kg the mass adds 3 × 4 = 12 crowns.", "19 - 12 = 7."],
      },
      {
        label: "c", kind: "choice", angle: "fixed-part",
        prompt: "What does the fixed part of the charge mean here?",
        choices: ["The charge for each extra kilogram", "The mass carried free of charge", "The part of the charge that does not depend on the mass", "The charge for the lightest crate listed"],
        answer: "The part of the charge that does not depend on the mass",
        steps: ["The fixed part is the value of the rule at mass zero.", "It is therefore paid on every crate, whatever its mass."],
        mistakes: [
          { choice: "The charge for each extra kilogram", mistake: "reads the fixed part as a rate" },
          { choice: "The mass carried free of charge", mistake: "reads an amount of money as a mass" },
          { choice: "The charge for the lightest crate listed", mistake: "takes the first reading as the fixed part" },
        ],
      },
    ],
  },
  {
    paper: FIRST, ref: "4", type: QUADRATIC,
    setup: "A goat pen is a rectangle built against a long wall, with 40 m of fence used for the other three sides. The two sides that meet the wall are each x metres long. A path limits x to at most 8.",
    parts: [
      {
        label: "a", kind: "expression", angle: "build-quadratic",
        prompt: "Write the area of the pen, in square metres, in terms of x only.",
        answer: "x(40 - 2x)", steps: ["The side along the wall is 40 - 2x.", "The area is the product x(40 - 2x)."],
      },
      {
        label: "b", kind: "value", angle: "best-within-limits",
        prompt: "What is the largest area the pen can have, in square metres?",
        answer: "192", steps: ["The turning point is at x = 10, which is not allowed.", "The area rises up to x = 10, so the best allowed value is x = 8.", "8 × (40 - 16) = 192."],
      },
    ],
  },
  {
    paper: FIRST, ref: "5", type: DRAWS,
    setup: "A tin holds 5 red beads and 3 blue beads. Two beads are taken at random, one after the other, and neither is put back.",
    parts: [
      {
        label: "a", kind: "value", angle: "without-replacement",
        prompt: "What is the probability that both beads are red?",
        answer: "5/14", steps: ["The first is red with probability 5/8 and then the second with probability 4/7.", "5/8 × 4/7 = 5/14."],
      },
      {
        label: "b", kind: "choice", angle: "at-least-one",
        prompt: "What is the probability that at least one bead is blue?",
        choices: ["5/14", "15/28", "39/64", "9/14"], answer: "9/14",
        steps: ["No blue bead means both are red, which has probability 5/14.", "1 - 5/14 = 9/14."],
        mistakes: [
          { choice: "5/14", mistake: "gives the chance of none" },
          { choice: "15/28", mistake: "gives the chance of exactly one" },
          { choice: "39/64", mistake: "puts the first bead back before the second draw" },
        ],
      },
    ],
  },
  {
    paper: FIRST, ref: "6", type: UPDATE,
    setup: "One in ten of the valves on the island's water main leaks. A sensor sounds an alarm at 80% of leaking valves and, by mistake, at 5% of sound ones. A valve is picked at random and tested.",
    parts: [
      {
        label: "a", kind: "value", angle: "total-chance",
        prompt: "What is the probability that the alarm sounds?",
        answer: "0.125", steps: ["Leaking and alarm: 0.1 × 0.8 = 0.08.", "Not leaking and alarm: 0.9 × 0.05 = 0.045.", "0.08 + 0.045 = 0.125."],
      },
      {
        label: "b", kind: "choice", angle: "reverse-condition",
        prompt: "The alarm sounds. What is the probability that the valve leaks?",
        choices: ["0.64", "0.8", "0.08", "0.36"], answer: "0.64",
        steps: ["Leaking valves give 0.08 of the total alarm chance of 0.125.", "0.08 / 0.125 = 0.64."],
        mistakes: [
          { choice: "0.8", mistake: "gives the chance of an alarm given a leak" },
          { choice: "0.08", mistake: "gives the joint chance without dividing" },
          { choice: "0.36", mistake: "gives the chance that the valve does not leak" },
        ],
      },
    ],
  },
  {
    paper: SECOND, ref: "1", type: PERCENT,
    setup: "Two rowing clubs on Larkmoor compare their membership from year to year.",
    parts: [
      {
        label: "a", kind: "choice", angle: "successive-changes",
        prompt: "The north club loses 20% of its members one year and gains 25% on the new number the next year. How does its membership compare with the start?",
        choices: ["It is 5% higher", "It is the same", "It is 5% lower", "It is 45% higher"], answer: "It is the same",
        steps: ["The factors are 0.80 and 1.25.", "0.80 × 1.25 = 1, so the membership is unchanged."],
        mistakes: [
          { choice: "It is 5% higher", mistake: "adds the percentages" },
          { choice: "It is 5% lower", mistake: "adds the percentages and reverses the sign" },
          { choice: "It is 45% higher", mistake: "adds the percentages and counts the loss as a gain" },
        ],
      },
      {
        label: "b", kind: "self_marked", angle: "reverse-percentage",
        prompt: "The south club has 132 members after a 10% rise. A member says it had 132 less 10% of 132 before. Explain the error and give the right number.",
        answer: "The 10% was taken of the earlier number, not of 132. The earlier number is 132 / 1.10 = 120.",
        steps: ["The rise multiplied the earlier number by 1.10, so 10% of 132 is not the number who joined.", "132 / 1.10 = 120."],
      },
    ],
  },
  {
    paper: SECOND, ref: "2", type: COMPOUND,
    setup: "A patch of moss covers 3 square centimetres of a harbour wall. Its area doubles every 5 days.",
    parts: [
      {
        label: "a", kind: "value", angle: "growth-periods",
        prompt: "What area does it cover, in square centimetres, after 20 days?",
        answer: "48", steps: ["20 days hold 20 / 5 = 4 doubling periods.", "3 × 2^4 = 48."],
      },
      {
        label: "b", kind: "choice", angle: "solve-time",
        prompt: "How long does it take to cover 30 square centimetres?",
        choices: ["$\\log_2 10$ days", "45 days", "$5\\log_2 30$ days", "$5\\log_2 10$ days"], answer: "$5\\log_2 10$ days",
        steps: ["Solve 3 × 2^{t/5} = 30, so 2^{t/5} = 10.", "t/5 = log_2 10, so t = 5 log_2 10."],
        mistakes: [
          { choice: "$\\log_2 10$ days", mistake: "gives the number of doubling periods as if it were days" },
          { choice: "45 days", mistake: "treats the growth as a straight line, 3 square centimetres every 5 days" },
          { choice: "$5\\log_2 30$ days", mistake: "does not divide the target by the starting area" },
        ],
      },
    ],
  },
  {
    paper: SECOND, ref: "3", type: LINE,
    setup: "A rain tank drains at a steady rate. It holds 54 litres 3 minutes after the tap is opened and 30 litres 9 minutes after.",
    parts: [
      {
        label: "a", kind: "choice", angle: "rate-from-two-points",
        prompt: "What is the rate of change of the volume, in litres per minute?",
        choices: ["4", "-0.25", "-4", "-24"], answer: "-4",
        steps: ["The volume changes by 30 - 54 = -24 litres over 9 - 3 = 6 minutes.", "-24 / 6 = -4."],
        mistakes: [
          { choice: "4", mistake: "drops the sign of a falling quantity" },
          { choice: "-0.25", mistake: "divides the change in time by the change in volume" },
          { choice: "-24", mistake: "gives the whole change without dividing by the time" },
        ],
      },
      {
        label: "b", kind: "expression", angle: "fixed-part",
        prompt: "Write the volume in litres, t minutes after the tap is opened, while the tank still drains.",
        answer: "66 - 4t", steps: ["At t = 3 the tank has already lost 4 × 3 = 12 litres, so it started with 54 + 12 = 66.", "The volume is 66 - 4t."],
      },
    ],
  },
  {
    paper: SECOND, ref: "4", type: QUADRATIC,
    setup: "A stall sells 40 buns a day at 2 crowns each. Every rise of 1 crown in the price loses 10 sales a day, and the sales follow a straight line. The price p, in crowns, can be any value from 1 to 5.",
    parts: [
      {
        label: "a", kind: "choice", angle: "build-quadratic",
        prompt: "Which expression gives the day's takings, in crowns?",
        choices: ["$60 - 10p$", "$p(60 - 10p)$", "$p(40 - 10p)$", "$2(60 - 10p)$"], answer: "$p(60 - 10p)$",
        steps: ["The sales are 40 - 10(p - 2) = 60 - 10p.", "The takings are price times sales, p(60 - 10p)."],
        mistakes: [
          { choice: "$60 - 10p$", mistake: "writes the sales and forgets to multiply by the price" },
          { choice: "$p(40 - 10p)$", mistake: "takes the sales at 2 crowns as the sales at price zero" },
          { choice: "$2(60 - 10p)$", mistake: "keeps the price fixed at 2 crowns while the sales vary" },
        ],
      },
      {
        label: "b", kind: "value", angle: "best-within-limits",
        prompt: "Which price, in crowns, gives the largest takings?",
        answer: "3", steps: ["p(60 - 10p) turns at p = 60 / 20 = 3.", "3 lies between 1 and 5, so it is allowed."],
      },
      {
        label: "c", kind: "self_marked", angle: "best-within-limits",
        prompt: "The market now sets a lowest price of 4 crowns. The highest stays at 5. State the best price and justify it.",
        answer: "4 crowns. The takings fall as the price goes above 3, so the lowest allowed price is best.",
        steps: ["The turning point p = 3 is no longer allowed.", "Beyond it the takings fall, from 80 crowns at p = 4 to 50 at p = 5, so p = 4 is best."],
      },
    ],
  },
  {
    paper: SECOND, ref: "5", type: DRAWS,
    setup: "A bowl holds 10 raffle tickets, 4 of them winners. Three tickets are drawn at random, one after the other, and kept.",
    parts: [
      {
        label: "a", kind: "value", angle: "without-replacement",
        prompt: "What is the probability that the first two tickets win and the third does not?",
        answer: "1/10", steps: ["The chances in order are 4/10, 3/9 and 6/8.", "4/10 × 3/9 × 6/8 = 1/10."],
      },
      {
        label: "b", kind: "value", angle: "at-least-one",
        prompt: "What is the probability that at least one of the three tickets wins?",
        answer: "5/6", steps: ["None wins with probability 6/10 × 5/9 × 4/8 = 1/6.", "1 - 1/6 = 5/6."],
      },
    ],
  },
  {
    paper: SECOND, ref: "6", type: UPDATE,
    setup: "Two machines fill the island's jam jars. The old one fills 60% of the jars and leaves 2% of its jars unsealed. The new one fills the rest and leaves 7% of its jars unsealed.",
    parts: [
      {
        label: "a", kind: "value", angle: "total-chance",
        prompt: "What is the probability that a jar picked at random is unsealed?",
        answer: "0.04", steps: ["Old machine: 0.6 × 0.02 = 0.012. New machine: 0.4 × 0.07 = 0.028.", "0.012 + 0.028 = 0.04."],
      },
      {
        label: "b", kind: "value", angle: "reverse-condition",
        prompt: "A jar is found unsealed. What is the probability that the new machine filled it?",
        answer: "0.7", steps: ["The new machine gives 0.028 of the total 0.04.", "0.028 / 0.04 = 0.7."],
      },
    ],
  },
  {
    paper: SECOND, ref: "7", type: PERCENT,
    setup: "The price of a sack of flour rises by 10% in May and by 10% again in June. It then costs 36.3 crowns.",
    parts: [
      {
        label: "a", kind: "value", angle: "reverse-percentage",
        prompt: "What did the sack cost, in crowns, before the two rises?",
        answer: "30", steps: ["The two rises multiplied the price by 1.1 × 1.1 = 1.21.", "36.3 / 1.21 = 30."],
      },
      {
        label: "b", kind: "value", angle: "successive-changes",
        prompt: "What single percentage rise has the same effect as the two rises together?",
        answer: "21", steps: ["1.1 × 1.1 = 1.21.", "A factor of 1.21 is a rise of 21%."],
      },
    ],
  },
  {
    paper: SECOND, ref: "8", type: LINE,
    setup: "The island printer charges a set-up fee and the same amount for every poster. An order of 20 posters costs 65 crowns and an order of 50 posters costs 125 crowns.",
    parts: [
      {
        label: "a", kind: "value", angle: "rate-from-two-points",
        prompt: "What does each poster cost, in crowns, once the set-up fee is paid?",
        answer: "2", steps: ["30 more posters cost 125 - 65 = 60 crowns more.", "60 / 30 = 2."],
      },
      {
        label: "b", kind: "value", angle: "fixed-part",
        prompt: "What is the set-up fee, in crowns?",
        answer: "25", steps: ["20 posters cost 20 × 2 = 40 crowns without the fee.", "65 - 40 = 25."],
      },
    ],
  },
];

/** The key the topic map uses for a reference question: "<paper>:<ref>". */
export const questionKey = (q: { paper: string; ref: string }): string => `${q.paper}:${q.ref}`;

/** The expected angle of every reference part, in paper, question and part order. */
export const PART_ANGLES: Array<{ question: string; part: string; angle: string }> = QUESTIONS.flatMap((q) =>
  q.parts.map((p) => ({ question: questionKey(q), part: p.label, angle: p.angle })));

export type SeededAngleFixture = {
  courseId: number;
  /** The stored question type of each type name. */
  typeIds: Record<string, number>;
  /** `PART_ANGLES`, in the same order, with the stored part's id. */
  parts: Array<{ question: string; part: string; angle: string; partId: number }>;
};

/**
 * Stores the course's reference questions with their answers, and its topics and types, as ingestion would leave them.
 * The angles are not stored: they are what a build is expected to produce. For a test or temporary database only.
 */
export function seedAngleFixture(db: Db, name: string = COURSE_NAME): SeededAngleFixture {
  const courseId = createCourse(db, name).id;
  for (const stem of new Set(QUESTIONS.map((q) => q.paper))) {
    const written = QUESTIONS.filter((q) => q.paper === stem);
    const paper = addPaper(db, { courseId, stem, kind: "blank", blankId: null, sha256: `fixture-${stem}`, pdfPath: `${stem}.pdf` });
    setPaperFacts(db, paper.id, { format: "short answers and multiple choice", timeLimitMinutes: 60, allowedAids: "calculator" });
    replaceQuestions(db, paper.id, written.map((q) => ({
      ref: q.ref, firstNumber: Number(q.ref), setup: q.setup, figures: [],
      parts: q.parts.map((p) => ({ label: p.label, prompt: p.prompt, kind: p.kind, choices: p.choices ?? [], points: null, figures: [] })),
    })));
    questionsOf(db, paper.id).forEach((stored, qi) => stored.parts.forEach((part, pi) => {
      const { answer, steps, mistakes } = written[qi]!.parts[pi]!;
      setPartAnswers(db, part.id, { officialAnswer: answer, officialSteps: steps, answerLegible: true, mistakes: mistakes ?? null });
    }));
  }

  const map: ExamMap = {
    topics: TOPICS.map((t) => ({
      name: t.name, toolkit: t.toolkit, usualMistakes: t.usualMistakes,
      types: t.types.map((type) => ({ name: type, questionKeys: QUESTIONS.filter((q) => q.type === type).map(questionKey) })),
    })),
  };
  replaceMap(db, courseId, map);

  const types = mapOf(db, courseId).topics.flatMap((t) => t.types);
  const partIds = papersOf(db, courseId).flatMap((p) => questionsOf(db, p.id).flatMap((q) => q.parts.map((part) => part.id)));
  return {
    courseId,
    typeIds: Object.fromEntries(types.map((t) => [t.name, t.id])),
    parts: PART_ANGLES.map((p, i) => ({ ...p, partId: partIds[i]! })),
  };
}
