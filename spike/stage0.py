star"""Stage 0 test script (throwaway).

Generates PHYS 212 displacement-current blocks, verifies each with an
independent request, and measures speed, cost and key agreement.

Usage: python stage0.py [count] [workers]
Writes spike/out/results.json and spike/out/blocks.md.
"""

import json
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import anthropic

MODEL = "claude-opus-5-5"
PRICE_IN, PRICE_OUT = 4.00, 20.00  # dollars per million tokens
GEN_EFFORT, VERIFY_EFFORT, AUDIT_EFFORT = "medium", "medium", "xhigh"
OUT = Path(__file__).parent / "out"

client = anthropic.Anthropic()

TOOLKIT = """\
Rules for this topic (PHYS 212, displacement current):
- Between circular plates at r < R: B = mu0 I r / (2 pi R^2). Derived from Ampere's law with I_D,enclosed = I r^2/R^2. Not on the formula sheet.
- Near the wire, or beyond the plate edge: B = mu0 I / (2 pi r). On the sheet.
- d(Phi_E)/dt = I / eps0. Sheet gives I_D = eps0 d(Phi_E)/dt, and I_D = I.
- Find I from the circuit first: RC at t = 0 gives V/R; RC later gives (V/R) e^(-t/RC); a series inductor gives I = 0 at t = 0; a full capacitor gives I = 0.
Constants: mu0 = 4 pi x 10^-7 T m/A, eps0 = 8.85 x 10^-12 C^2/(N m^2).

Usual mistakes that produce the wrong choices on real papers:
- wire-formula-inside: using mu0 I/(2 pi r) at a point between the plates.
- edge-value: using mu0 I/(2 pi R), the plate-edge field, for an interior point.
- inside-formula-outside: using the r/R^2 formula beyond the plate edge.
- skip-the-circuit: using V/eps0 or the wrong current instead of finding I from the circuit.
- t0-value-later: using the t = 0 current at a later time in an RC circuit.
- inductor-ignored: taking I = V/R at t = 0 when a series inductor holds I at zero.
- flux-vs-rate: confusing the flux (still growing) with its rate of change (decaying).
- ratio-not-squared: using R/r where (R/r)^2 is needed, or the reverse.
"""

STYLE_EXAMPLES = """\
Example block A
Setup: A capacitor has circular plates of radius R = 0.12 m, and a current I = 2.4 A flows into it. Point P is in the plane midway between the plates, 0.18 m from the centre. Point Q is midway between the plates, 0.060 m from the centre. Point W is 0.060 m from the wire, far from the plates.
1) What is the magnetic field at P?  (a) 6.0e-6 T  (b) 2.67e-6 T  (c) 4.0e-6 T
2) What is the ratio |B_W| / |B_Q|?  (a) 1  (b) 2  (c) 4
3) The plates are replaced by plates of radius 0.24 m, with the same current. The field at P would  (a) increase.  (b) decrease.  (c) not change.

Example block B
Setup: A battery, a resistor, an inductor and a capacitor are in series with an open switch. The capacitor has circular plates of radius 0.060 m. Points A and B are both midway between the plates: A is 0.010 m from the centre and B is 0.020 m from the centre. The switch closes at t = 0.
1) Immediately after the switch closes, compare the magnetic field at A and B.  (a) |B_A| > |B_B|  (b) |B_A| < |B_B|  (c) |B_A| = |B_B|
2) At the instant the current through the resistor is 1.2 A, what is the magnetic field at B?  (a) 1.33e-6 T  (b) 4.0e-6 T  (c) 1.2e-5 T  (d) 0 T  (e) 4.44e-7 T
3) At that same instant, compare the magnetic field at A and B.  (a) |B_A| > |B_B|  (b) |B_A| < |B_B|  (c) |B_A| = |B_B|
4) A long time after the switch closes, what is the magnetic field at B?  (a) The same as in question 2  (b) 0 T  (c) Larger than in question 2

Example block C
Setup: An ideal 20 V battery, a 50 ohm resistor, a switch and a 10 mF capacitor are in series. The capacitor has circular plates of radius 0.10 m and is initially uncharged. The switch closes at t = 0.
1) How fast is the electric flux between the plates changing just after the switch closes?  (a) 2.26e12 N m^2/(C s)  (b) 4.52e10 N m^2/(C s)  (c) 2.26e10 N m^2/(C s)
2) What is the magnetic field midway between the plates, 0.050 m from the centre, at t = 0.50 s?  (a) 4.0e-7 T  (b) 2.94e-7 T  (c) 1.47e-7 T  (d) 0 T
3) While the capacitor charges, the rate of change of electric flux between the plates  (a) increases.  (b) decreases.  (c) stays constant.
"""

LAYOUTS = [
    "capacitor fed by a steady known current; points between the plates and beside the wire",
    "capacitor fed by a steady current; one point beyond the plate edge, one inside",
    "RC circuit just after the switch closes; rate of change of electric flux",
    "RC circuit at a later time t comparable to RC; field between the plates",
    "series RLC circuit with a switch; t = 0, an intermediate instant, and long after",
    "capacitor whose plate radius or point position is changed; what happens to the field",
    "capacitor discharging through a resistor; field between the plates during discharge",
    "current given as a rate of change of plate charge or of electric field; field at a point",
]
DIFFICULTIES = ["easy", "exam level", "stretch"]
STUDENT_LOGS = [
    "none yet",
    "wire-formula-inside (3 times), edge-value (1 time)",
    "t0-value-later (2 times), flux-vs-rate (2 times)",
    "inside-formula-outside (2 times), ratio-not-squared (1 time)",
]

BLOCK_SCHEMA = {
    "type": "object",
    "properties": {
        "setup": {"type": "string"},
        "parts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string"},
                    "choices": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "text": {"type": "string"},
                                "is_correct": {"type": "boolean"},
                                "mistake": {
                                    "type": "string",
                                    "description": "Named mistake that leads to this choice; empty for the correct choice.",
                                },
                            },
                            "required": ["text", "is_correct", "mistake"],
                            "additionalProperties": False,
                        },
                    },
                    "solution_steps": {"type": "array", "items": {"type": "string"}},
                    "deciding_step": {"type": "string"},
                },
                "required": ["prompt", "choices", "solution_steps", "deciding_step"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["setup", "parts"],
    "additionalProperties": False,
}

VERIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "answers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "part": {"type": "integer"},
                    "worked_value": {"type": "string"},
                    "choice": {
                        "type": "string",
                        "description": "Letter of the choice that matches, or NONE if no choice is correct, or AMBIGUOUS if more than one is defensible or the question cannot be answered as written.",
                    },
                    "problem": {"type": "string", "description": "Empty unless NONE or AMBIGUOUS."},
                },
                "required": ["part", "worked_value", "choice", "problem"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["answers"],
    "additionalProperties": False,
}


def call(prompt, schema, effort):
    """One self-contained request. Returns (data, seconds, usage dict)."""
    start = time.time()
    response = client.messages.create(
        model=MODEL,
        max_tokens=16000,
        output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        messages=[{"role": "user", "content": prompt}],
    )
    seconds = time.time() - start
    usage = {"in": response.usage.input_tokens, "out": response.usage.output_tokens}
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"stopped with {response.stop_reason}")
    text = next(b.text for b in response.content if b.type == "text")
    return json.loads(text), seconds, usage


def generate(spec):
    prompt = f"""Write one new exam block for the PHYS 212 hour exam on displacement current.

{TOOLKIT}
Three real-format blocks as style references. Match their length, wording and number format. Do not reuse their numbers or copy them.

{STYLE_EXAMPLES}
This block:
- Layout: {spec['layout']}
- Difficulty: {spec['difficulty']} (easy = one rule, one step; exam level = as in the references; stretch = an unfamiliar variation that still uses only the rules above)
- This student's logged mistakes on the topic: {spec['student_log']}

Requirements:
- A shared setup described fully in words (no figure), then 2 to 4 parts with 3 to 5 choices each.
- Every part has exactly one correct choice. Compute it yourself and check the arithmetic before writing the choices.
- Every wrong choice is the result of one named mistake from the list above, and is numerically distinct from the correct value. Prefer the student's logged mistakes.
- Give all quantities needed and no contradictory ones. Use only the rules above.
- Write maths as TeX between $ signs.
"""
    return call(prompt, BLOCK_SCHEMA, GEN_EFFORT)


def render(block, order, with_key=False):
    """Text of a block with choices in the given shuffled order."""
    lines = [f"Setup: {block['setup']}", ""]
    for i, part in enumerate(block["parts"]):
        lines.append(f"{i + 1}) {part['prompt']}")
        for letter, idx in zip("abcde", order[i]):
            choice = part["choices"][idx]
            mark = "  <-- key" if with_key and choice["is_correct"] else ""
            lines.append(f"   ({letter}) {choice['text']}{mark}")
        lines.append("")
    return "\n".join(lines)


def verify(block, order, effort):
    prompt = f"""Solve this physics exam block yourself. You are checking it before it is shown to a student, and you have not seen an answer key.

For each part, work out the answer from the setup alone, then pick the choice that matches. If no choice matches your value, answer NONE. If the part is missing information, contradicts the setup, or has more than one defensible choice, answer AMBIGUOUS. Do not pick the nearest choice to be agreeable.

Constants: mu0 = 4 pi x 10^-7 T m/A, eps0 = 8.85 x 10^-12 C^2/(N m^2).

{render(block, order)}"""
    return call(prompt, VERIFY_SCHEMA, effort)


def key_letters(block, order):
    letters = []
    for i, part in enumerate(block["parts"]):
        correct = [j for j, c in enumerate(part["choices"]) if c["is_correct"]]
        if len(correct) != 1:
            letters.append("BADKEY")
        else:
            letters.append("abcde"[order[i].index(correct[0])])
    return letters


def picked(result, n_parts):
    by_part = {a["part"]: a["choice"].strip().strip("()").lower() for a in result["answers"]}
    return [by_part.get(i + 1, "missing") for i in range(n_parts)]


def run_one(n):
    rng = random.Random(n)
    spec = {
        "layout": LAYOUTS[n % len(LAYOUTS)],
        "difficulty": DIFFICULTIES[n % len(DIFFICULTIES)],
        "student_log": STUDENT_LOGS[n % len(STUDENT_LOGS)],
    }
    record = {"n": n, "spec": spec}
    try:
        block, t_gen, u_gen = generate(spec)
        order = [rng.sample(range(len(p["choices"])), len(p["choices"])) for p in block["parts"]]
        key = key_letters(block, order)
        check, t_ver, u_ver = verify(block, order, VERIFY_EFFORT)
        audit, t_aud, u_aud = verify(block, order, AUDIT_EFFORT)
        ver, aud = picked(check, len(key)), picked(audit, len(key))
        record.update(
            block=block, order=order, key=key, verify=ver, audit=aud,
            verify_raw=check, audit_raw=audit,
            verified=ver == key, audit_agrees=aud == key,
            t_gen=t_gen, t_ver=t_ver, t_aud=t_aud,
            u_gen=u_gen, u_ver=u_ver, u_aud=u_aud,
        )
    except Exception as error:  # throwaway script: record the failure and move on
        record["error"] = f"{type(error).__name__}: {error}"
    print(f"block {n}: " + (record.get("error") or f"verified={record['verified']} audit={record['audit_agrees']} "
                                                   f"gen {record['t_gen']:.0f}s verify {record['t_ver']:.0f}s"), flush=True)
    return record


def dollars(usage):
    return usage["in"] / 1e6 * PRICE_IN + usage["out"] / 1e6 * PRICE_OUT


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    workers = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    OUT.mkdir(exist_ok=True)
    with ThreadPoolExecutor(workers) as pool:
        records = list(pool.map(run_one, range(count)))
    (OUT / "results.json").write_text(json.dumps(records, indent=1))

    done = [r for r in records if "error" not in r]
    md = []
    for r in done:
        md.append(f"## Block {r['n']}: {r['spec']['layout']} ({r['spec']['difficulty']})\n")
        md.append(f"verified: {r['verified']} | audit agrees: {r['audit_agrees']} | key {r['key']} | verifier {r['verify']} | audit {r['audit']}\n")
        md.append("```\n" + render(r["block"], r["order"], with_key=True) + "```\n")
        for i, part in enumerate(r["block"]["parts"]):
            md.append(f"- **{i + 1}) decides:** {part['deciding_step']}")
        md.append("")
    (OUT / "blocks.md").write_text("\n".join(md))

    if not done:
        print("no blocks completed")
        return
    serve = sorted(r["t_gen"] + r["t_ver"] for r in done)
    cost = [dollars(r["u_gen"]) + dollars(r["u_ver"]) for r in done]
    print(f"\ncompleted {len(done)}/{count}; errors {count - len(done)}")
    print(f"verifier agrees with key: {sum(r['verified'] for r in done)}/{len(done)}")
    print(f"of verified, audit also agrees: {sum(r['audit_agrees'] for r in done if r['verified'])}/{sum(r['verified'] for r in done)}")
    print(f"generate+verify seconds: median {serve[len(serve) // 2]:.0f}, max {serve[-1]:.0f}")
    print(f"generate seconds median {sorted(r['t_gen'] for r in done)[len(done) // 2]:.0f}; "
          f"verify median {sorted(r['t_ver'] for r in done)[len(done) // 2]:.0f}")
    print(f"cost per block (generate+verify): mean ${sum(cost) / len(cost):.3f}; audit extra mean "
          f"${sum(dollars(r['u_aud']) for r in done) / len(done):.3f}")
    print(f"total spend this run: ${sum(cost) + sum(dollars(r['u_aud']) for r in done):.2f}")


if __name__ == "__main__":
    main()
