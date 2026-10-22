import { mockDelay } from "@/lib/util";
import { createMockAnalyzer } from "./mock-analyzer";
import type { AudioAnalyzer } from "./types";

/**
 * ANALYZER 환경변수로 어댑터를 고른다. 실제 벤더(cyanite / mureka / gemini)는
 * 키·과금 확인 후 여기에 한 줄씩 추가한다.
 */
const analyzers: Record<string, () => AudioAnalyzer> = {
  mock: () => createMockAnalyzer({ latencyMs: mockDelay(800) }),
};

export function getAnalyzer(): AudioAnalyzer {
  const id = process.env.ANALYZER ?? "mock";
  const create = analyzers[id];
  if (!create) {
    throw new Error(
      `Unknown ANALYZER "${id}". Available: ${Object.keys(analyzers).join(", ")}`,
    );
  }
  return create();
}
