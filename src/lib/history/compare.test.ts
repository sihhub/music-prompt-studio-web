import { describe, expect, it } from "vitest";
import { diffTags, splitTags } from "./compare";

describe("splitTags", () => {
  it("splits on commas and drops 'none' and trailing periods", () => {
    expect(splitTags("ambient, 92 BPM , A minor.")).toEqual([
      "ambient",
      "92 BPM",
      "A minor",
    ]);
    expect(splitTags("none")).toEqual([]);
  });
});

describe("diffTags", () => {
  it("marks tags only one side has, ignoring case and keeping order", () => {
    const [a, b] = diffTags(
      ["piano", "Strings", "no choir"],
      ["strings", "piano", "no drum kit"],
    );
    expect(a).toEqual([
      { label: "piano", shared: true },
      { label: "Strings", shared: true },
      { label: "no choir", shared: false },
    ]);
    expect(b.map((c) => c.shared)).toEqual([true, true, false]);
  });
});
