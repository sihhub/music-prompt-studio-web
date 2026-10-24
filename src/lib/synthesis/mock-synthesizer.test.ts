import { describe, expect, it } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import { PROMPT_SECTIONS, SYSTEM_PROMPT } from "./build-prompt";
import { createMockSynthesizer } from "./mock-synthesizer";
import { parsePromptSections } from "./parse-sections";

describe("createMockSynthesizer", () => {
  it("streams text in the same section format the real prompt asks for", async () => {
    const events = await collect(
      createMockSynthesizer({ chunkDelayMs: 0 }).synthesize(sampleAnalysis, {
        signal: new AbortController().signal,
      }),
    );
    const text = events.map((e) => (e.type === "text" ? e.text : "")).join("");

    for (const section of PROMPT_SECTIONS) {
      expect(SYSTEM_PROMPT).toContain(`${section}:`);
      expect(text).toContain(`${section}:`);
    }
    expect(events.at(-1)).toMatchObject({ type: "done" });
  });

  it("follows the prompt's rules: instruments by prominence, exclusions never empty", async () => {
    const analysis = {
      ...sampleAnalysis,
      vocals: "none" as const,
      instruments: [
        { label: "string pad", score: 0.5 },
        { label: "felt piano", score: 0.9 },
        { label: "drum kit", score: 0.7 },
      ],
    };
    const events = await collect(
      createMockSynthesizer({ chunkDelayMs: 0 }).synthesize(analysis, {
        signal: new AbortController().signal,
      }),
    );
    const sections = parsePromptSections(
      events.map((e) => (e.type === "text" ? e.text : "")).join(""),
    );

    expect(sections.INSTRUMENTATION).toBe("felt piano, drum kit, string pad");
    expect(sections.STYLE).toContain("instrumental");
    expect(sections.EXCLUDE).toContain("vocals");
    expect(sections.EXCLUDE).not.toContain("drum kit");
    expect(sections.STRUCTURE).toMatch(/Outro \(\d:\d\d-3:00\)/);
  });

  it("stops emitting once the signal is aborted", async () => {
    const controller = new AbortController();
    const events = [];
    for await (const event of createMockSynthesizer({
      chunkDelayMs: 0,
    }).synthesize(sampleAnalysis, { signal: controller.signal })) {
      events.push(event);
      if (event.type === "text") controller.abort();
    }

    expect(events.filter((e) => e.type === "text")).toHaveLength(1);
    expect(events.some((e) => e.type === "done")).toBe(false);
  });
});
