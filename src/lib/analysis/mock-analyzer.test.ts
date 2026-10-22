import { describe, expect, it } from "vitest";
import { createMockAnalyzer } from "./mock-analyzer";
import { AnalysisResultSchema } from "./types";

const audio = (name: string, size = 1024) =>
  new File([new Uint8Array(size)], name, { type: "audio/mpeg" });

describe("createMockAnalyzer", () => {
  const analyzer = createMockAnalyzer({ latencyMs: 0 });

  it("returns a schema-valid result", async () => {
    const result = await analyzer.analyze(audio("reference.mp3"));
    expect(AnalysisResultSchema.parse(result)).toEqual(result);
    expect(result.analyzer).toBe("mock");
    expect(result.source.fileName).toBe("reference.mp3");
  });

  it("is deterministic for the same file", async () => {
    const a = await analyzer.analyze(audio("reference.mp3"));
    const b = await analyzer.analyze(audio("reference.mp3"));
    const c = await analyzer.analyze(audio("other.mp3", 2048));
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });
});
