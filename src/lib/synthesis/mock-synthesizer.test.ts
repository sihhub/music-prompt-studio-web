import { describe, expect, it } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import { PROMPT_SECTIONS, SYSTEM_PROMPT } from "./build-prompt";
import { createMockSynthesizer } from "./mock-synthesizer";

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
