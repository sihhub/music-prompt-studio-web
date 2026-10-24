import { describe, expect, it } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import { PROMPT_SECTIONS } from "./build-prompt";
import { createMockSynthesizer } from "./mock-synthesizer";
import { parsePromptSections } from "./parse-sections";

describe("parsePromptSections", () => {
  it("parses every section of the mock output, including multi-line STRUCTURE", async () => {
    const events = await collect(
      createMockSynthesizer({ chunkDelayMs: 0 }).synthesize(sampleAnalysis, {
        signal: new AbortController().signal,
      }),
    );
    const text = events.map((e) => (e.type === "text" ? e.text : "")).join("");
    const sections = parsePromptSections(text);

    expect(Object.keys(sections)).toEqual([...PROMPT_SECTIONS]);
    expect(sections.STRUCTURE?.split("\n")).toHaveLength(4);
    expect(sections.EXCLUDE).toBe("drum kit, electric guitar, choir");
  });

  it("tolerates markdown around labels and ignores a preamble", () => {
    const sections = parsePromptSections(
      "Here is your prompt:\n\n**STYLE:** ambient, dreamy\n## Prompt: A slow piece.\n",
    );
    expect(sections).toEqual({
      STYLE: "ambient, dreamy",
      PROMPT: "A slow piece.",
    });
  });

  it("leaves out sections that never appeared (e.g. output cut off)", () => {
    expect(parsePromptSections("STYLE: ambient\nINSTRUMENTATION: pia")).toEqual(
      {
        STYLE: "ambient",
        INSTRUMENTATION: "pia",
      },
    );
    expect(parsePromptSections("just prose")).toEqual({});
  });
});
