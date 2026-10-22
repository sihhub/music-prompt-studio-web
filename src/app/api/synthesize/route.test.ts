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

  it("rejects a malformed analysis payload", async () => {
    const res = await POST(request({ analysis: { bpm: "fast" } }));
    expect(res.status).toBe(400);
  });
});
