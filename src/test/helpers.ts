import type { AnalysisResult } from "@/lib/analysis/types";

export async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) out.push(item);
  return out;
}

/** 바이트 배열을 원하는 크기로 잘라 흘려보내는 스트림 — 네트워크 청크 경계 재현용. */
export function chunkedStream(
  bytes: Uint8Array,
  chunkSize: number,
): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

export const sampleAnalysis: AnalysisResult = {
  analyzer: "test",
  source: { fileName: "reference.mp3", durationSec: 180 },
  bpm: 92,
  key: "A minor",
  energy: 0.4,
  vocals: "female",
  genres: [{ label: "ambient", score: 0.9 }],
  moods: [{ label: "dreamy", score: 0.8 }],
  instruments: [{ label: "celesta", score: 0.7 }],
  description: "Soft music-box intro.",
};
