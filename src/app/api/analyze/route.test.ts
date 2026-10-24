import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnalysisResultSchema } from "@/lib/analysis/types";
import { MAX_UPLOAD_BYTES } from "@/lib/upload";
import { POST } from "./route";

function upload(file?: File): Request {
  const form = new FormData();
  if (file) form.append("file", file);
  return new Request("http://localhost/api/analyze", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/analyze", () => {
  beforeEach(() => {
    vi.stubEnv("ANALYZER", "mock");
    vi.stubEnv("MOCK_NO_DELAY", "1");
  });

  it("returns a normalized analysis for an audio file", async () => {
    const res = await POST(
      upload(new File([new Uint8Array(16)], "ref.mp3", { type: "audio/mpeg" })),
    );
    expect(res.status).toBe(200);
    const { analysis } = await res.json();
    expect(AnalysisResultSchema.safeParse(analysis).success).toBe(true);
  });

  it("accepts audio by extension when the MIME type is missing", async () => {
    const res = await POST(upload(new File([new Uint8Array(16)], "ref.flac")));
    expect(res.status).toBe(200);
  });

  it("rejects a request without a file", async () => {
    expect((await POST(upload())).status).toBe(400);
  });

  it("rejects non-audio files", async () => {
    const res = await POST(
      upload(new File(["hi"], "notes.txt", { type: "text/plain" })),
    );
    expect(res.status).toBe(415);
  });

  it("rejects formats the configured analyzer does not take, naming what it does", async () => {
    vi.stubEnv("ANALYZER", "cyanite");
    const res = await POST(
      upload(new File([new Uint8Array(16)], "ref.wav", { type: "audio/wav" })),
    );
    expect(res.status).toBe(413);
    expect((await res.json()).error).toContain("mp3");
  });

  it("rejects files over the upload limit", async () => {
    const res = await POST(
      upload(
        new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.wav", {
          type: "audio/wav",
        }),
      ),
    );
    expect(res.status).toBe(413);
  });
});
