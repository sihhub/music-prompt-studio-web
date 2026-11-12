import { beforeEach, describe, expect, it, vi } from "vitest";
import { readNdjson } from "@/lib/ndjson";
import { SynthesisEventSchema } from "@/lib/synthesis/types";
import { collect, sampleAnalysis } from "@/test/helpers";
import { POST } from "./route";

function request(body: unknown): Request {
  return new Request("http://localhost/api/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/synthesize", () => {
  beforeEach(() => {
    vi.stubEnv("SYNTHESIZER", "mock");
    vi.stubEnv("MOCK_NO_DELAY", "1");
  });

  it("streams NDJSON synthesis events ending in done", async () => {
    const res = await POST(request({ analysis: sampleAnalysis }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/x-ndjson");

    const events = (await collect(readNdjson(res.body!))).map((e) =>
      SynthesisEventSchema.parse(e),
    );
    expect(events[0]).toEqual({ type: "start", synthesizer: "mock" });
    expect(events.at(-1)).toMatchObject({ type: "done" });
    const text = events.map((e) => (e.type === "text" ? e.text : "")).join("");
    expect(text).toContain("STYLE:");
  });

  it("writes the requested direction, faithful by default", async () => {
    const text = async (body: unknown) => {
      const res = await POST(request(body));
      const events = (await collect(readNdjson(res.body!))).map((e) =>
        SynthesisEventSchema.parse(e),
      );
      return events.map((e) => (e.type === "text" ? e.text : "")).join("");
    };

    expect(await text({ analysis: sampleAnalysis })).toContain(
      "[mock · faithful]",
    );
    expect(
      await text({ analysis: sampleAnalysis, direction: "experimental" }),
    ).toContain("[mock · experimental]");
  });

  it("rejects an unknown direction", async () => {
    const res = await POST(
      request({ analysis: sampleAnalysis, direction: "louder" }),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a malformed analysis payload", async () => {
    const res = await POST(request({ analysis: { bpm: "fast" } }));
    expect(res.status).toBe(400);
  });
});
