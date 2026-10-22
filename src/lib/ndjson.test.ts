import { describe, expect, it } from "vitest";
import { chunkedStream, collect } from "@/test/helpers";
import { readNdjson, toNdjsonStream } from "./ndjson";

async function* fromArray<T>(items: T[]) {
  yield* items;
}

describe("ndjson", () => {
  it("round-trips values through the byte stream", async () => {
    const values = [{ type: "text", text: "hello" }, { n: 1 }, [1, 2]];
    const stream = toNdjsonStream(fromArray(values));
    expect(await collect(readNdjson(stream))).toEqual(values);
  });

  it("reassembles lines and multi-byte characters split across chunks", async () => {
    const values = [{ text: "몽환적인 첼레스타" }, { text: "🎹 felt piano" }];
    const bytes = new TextEncoder().encode(
      values.map((v) => JSON.stringify(v)).join("\n") + "\n",
    );
    // 1바이트씩 — 한글(3바이트)·이모지(4바이트)가 반드시 쪼개진다.
    expect(await collect(readNdjson(chunkedStream(bytes, 1)))).toEqual(values);
  });

  it("parses a final line without a trailing newline", async () => {
    const bytes = new TextEncoder().encode('{"a":1}\n{"b":2}');
    expect(await collect(readNdjson(chunkedStream(bytes, 4)))).toEqual([
      { a: 1 },
      { b: 2 },
    ]);
  });

  it("stops the source and calls onCancel when the consumer cancels", async () => {
    let cancelled = false;
    let sourceClosed = false;
    async function* endless() {
      try {
        for (let i = 0; ; i++) yield { i };
      } finally {
        sourceClosed = true;
      }
    }

    const stream = toNdjsonStream(endless(), () => (cancelled = true));
    for await (const value of readNdjson(stream)) {
      expect(value).toEqual({ i: 0 });
      break;
    }

    expect(cancelled).toBe(true);
    expect(sourceClosed).toBe(true);
  });
});
