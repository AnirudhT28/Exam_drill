import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DESCRIBE_VERSION, describeFigure } from "../src/ingest/describe.js";
import { FakeAskSeq, makePng, tmpDir } from "./fixtures.js";

describe("describeFigure", () => {
  it("sends one image and returns the parsed reply", async () => {
    const imagePath = join(tmpDir(), "fig.png");
    writeFileSync(imagePath, await makePng(40, 30, [[5, 5, 20, 20]]));
    const answer = { printed: ["$x$", "5 cm"], description: "A rectangle.", handwriting: false };
    const fake = new FakeAskSeq([answer]);
    const result = await describeFigure({ imagePath, context: "Find x.", courseId: 3, ask: fake.ask });
    expect(result).toEqual(answer);
    expect(DESCRIBE_VERSION).toBe(1);
    const request = fake.requests[0]!;
    expect(request).toMatchObject({ step: "describe", courseId: 3, effort: "low", maxTokens: 2000 });
    expect(request.content.filter((b) => b.type === "image")).toEqual([{ type: "image", path: imagePath }]);
    const t = request.content.find((b) => b.type === "text");
    expect(t && t.type === "text" && t.text).toContain("Find x.");
    expect(request.schema).toMatchObject({ required: ["printed", "description", "handwriting"] });
  });
});
