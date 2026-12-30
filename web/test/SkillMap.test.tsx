import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CourseMap } from "../src/api";
import { Drill } from "../src/Drill";
import { SkillMap } from "../src/SkillMap";
import { course, fakeApi, map } from "./fixtures";

afterEach(() => vi.restoreAllMocks());

/** The fixture's map in a course with an angle map: `mastered` of 4 angles in Flux, none of 3 and 0 in the others. */
const mapped = (mastered = 1): CourseMap => ({
  ...map,
  topics: map.topics.map((t) => ({
    ...t, mastery: t.topicId === 2 ? { mastered, total: 4 } : { mastered: 0, total: t.topicId === 1 ? 3 : 0 },
  })),
});

const show = (m: CourseMap | null, failed = false) => render(
  <SkillMap map={m} failed={failed} current="Flux, Stokes and Divergence" currentNote="this question" onFocus={() => {}} focusProblem={null} />,
);
const levelCell = (topic: string) => {
  const row = screen.getByRole("checkbox", { name: `Focus on ${topic}` }).closest("tr")!;
  return within(row).getAllByRole("cell")[1]!.textContent;
};
const summary = () => document.querySelector(".mapline span")!.textContent;

describe("skill map", () => {
  it("shows the angles mastered of all angles beside each topic's level, and on the phone's line", () => {
    show(mapped());
    expect(levelCell("Flux, Stokes and Divergence")).toBe("21 of 4 angles mastered");
    expect(levelCell("Multiple integrals")).toBe("20 of 3 angles mastered");
    expect(levelCell("Change of variables")).toBe("10 of 0 angles mastered");
    expect(summary()).toBe("Flux, Stokes and Divergence: level 2 of 5, 1 of 4 angles mastered");
    expect(screen.getByText(/^Your level in each topic, 0 to 5, the angles you have mastered in it, and its share of the exam\./)).toBeTruthy();
  });

  it("a topic with one angle is counted in the singular", () => {
    show({ ...map, topics: map.topics.map((t) => ({ ...t, mastery: { mastered: 1, total: 1 } })) });
    expect(levelCell("Multiple integrals")).toBe("21 of 1 angle mastered");
  });

  it("without an angle map, says nothing of angles", () => {
    show(map);
    expect(levelCell("Flux, Stokes and Divergence")).toBe("2");
    expect(summary()).toBe("Flux, Stokes and Divergence: level 2 of 5");
    expect(screen.getByText("Your level in each topic, 0 to 5, and its share of the exam. Tick topics to drill only those.")).toBeTruthy();
    expect(screen.getByRole("complementary").textContent).not.toMatch(/angle|mastered/i);
  });

  it("while loading, says so and shows no table", () => {
    show(null);
    expect(screen.getByText("Loading the topics…")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("when loading failed, says so instead of loading for ever", () => {
    show(null, true);
    expect(screen.getByText("The topics could not be loaded. Reload the page to try again.")).toBeTruthy();
    expect(screen.queryByText("Loading the topics…")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("with no topics, shows the table's heading row only", () => {
    show({ ...map, topics: [] });
    expect(screen.getAllByRole("row")).toHaveLength(1);
    expect(summary()).toBe("Skill map");
  });
});

describe("skill map in the drill", () => {
  const answered = async (api: ReturnType<typeof fakeApi>) => {
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    await screen.findByText(/Compute the volume/);
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "The field points inward.");
    return user;
  };
  const flux = (count: number) => waitFor(() => expect(levelCell("Flux, Stokes and Divergence")).toBe(`2${count} of 4 angles mastered`));

  it("reads the counts again after the check, after a self-mark and after a report", async () => {
    const api = fakeApi();
    api.map.mockResolvedValue(mapped(1));
    const user = await answered(api);
    await flux(1);
    api.map.mockResolvedValue(mapped(2));
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await flux(2);
    api.map.mockResolvedValue(mapped(3));
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    await flux(3);
    api.map.mockResolvedValue(mapped(0));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    await flux(0);
  });

  it("keeps the counts in the answer to a change of focus", async () => {
    const api = fakeApi();
    api.map.mockResolvedValue(mapped(1));
    api.setFocus.mockResolvedValue({ ...mapped(2), focus: [2] });
    const user = await answered(api);
    await user.click(screen.getByRole("checkbox", { name: "Focus on Flux, Stokes and Divergence" }));
    await flux(2);
  });

  it("says the topics could not be loaded, and shows them once a later read works", async () => {
    const api = fakeApi();
    api.map.mockRejectedValueOnce(new TypeError("no answer"));
    const user = await answered(api);
    expect(await screen.findByText(/^The topics could not be loaded/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await waitFor(() => expect(levelCell("Flux, Stokes and Divergence")).toBe("2"));
    expect(screen.queryByText(/^The topics could not be loaded/)).toBeNull();
  });

  it("a read that fails after marking leaves the last known counts", async () => {
    const api = fakeApi();
    api.map.mockResolvedValue(mapped(1));
    const user = await answered(api);
    api.map.mockRejectedValue(new TypeError("no answer"));
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await screen.findByText(/This answer can come from:/);
    await flux(1);
    expect(screen.queryByText(/^The topics could not be loaded/)).toBeNull();
  });
});
