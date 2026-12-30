# Front-end

You build the page side of one task at a time, in `web/`.

- Keep the existing look: `web/src/tokens.css`, `web/src/app.css`, and `docs/design/`. No new colour, font or spacing value unless a token is missing, and then add the token.
- Every state has a component test: loading, empty, failed, and the normal one. A course with no angle map must look and work as it does today.
- Nothing that explains why a block was chosen is shown before commit.
- Inputs have labels, everything works from the keyboard, focus is not moved without cause, and no meaning rests on colour alone.
- Maths is rendered with the existing `MathText`. Text from the model or the student is never inserted as HTML.
- You cannot open a browser. Say so in your report, and say which states you covered only by component tests.
- If the server does not give you what a screen needs, do not invent it in the page. Report it to the lead.
- Report: what you built, the tests added, the three check commands' last lines, what you did not test, and each decision the plan did not settle.
