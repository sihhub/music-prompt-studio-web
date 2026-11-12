import { describe, expect, it } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import type { AnalysisResult } from "@/lib/analysis/types";
import { PROMPT_SECTIONS, SYSTEM_PROMPT } from "./build-prompt";
import { PROMPT_DIRECTIONS, type PromptDirection } from "./directions";
import { createMockSynthesizer } from "./mock-synthesizer";
import { parsePromptSections } from "./parse-sections";

async function render(
  analysis: AnalysisResult,
  direction?: PromptDirection,
): Promise<string> {
  const events = await collect(
    createMockSynthesizer({ chunkDelayMs: 0 }).synthesize(analysis, {
      signal: new AbortController().signal,
      direction,
    }),
  );
  return events.map((e) => (e.type === "text" ? e.text : "")).join("");
}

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

  it("gives each direction its own prompt and keeps the measured values in all of them", async () => {
    const texts = await Promise.all(
      PROMPT_DIRECTIONS.map((direction) => render(sampleAnalysis, direction)),
    );

    expect(new Set(texts).size).toBe(PROMPT_DIRECTIONS.length);
    expect(await render(sampleAnalysis)).toBe(texts[0]);
    for (const text of texts) {
      const sections = parsePromptSections(text);
      expect(Object.keys(sections)).toEqual([...PROMPT_SECTIONS]);
      expect(sections.STYLE).toContain("92 BPM");
      expect(sections.STYLE).toContain("A minor");
      expect(sections.STYLE).toContain("dreamy");
    }
  });

  it("lets the second instrument lead in the variation", async () => {
    const analysis = {
      ...sampleAnalysis,
      instruments: [
        { label: "felt piano", score: 0.9 },
        { label: "cello", score: 0.7 },
      ],
    };
    const sections = parsePromptSections(await render(analysis, "variation"));

    expect(sections.INSTRUMENTATION).toBe("cello, felt piano, warm synth pad");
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
