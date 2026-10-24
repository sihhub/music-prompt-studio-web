import { mockDelay } from "@/lib/util";
import { createCyaniteAnalyzer } from "./cyanite-analyzer";
import { createMockAnalyzer } from "./mock-analyzer";
import type { AudioAnalyzer } from "./types";

const analyzers: Record<string, () => AudioAnalyzer> = {
  cyanite: () =>
    createCyaniteAnalyzer({
      accessToken: process.env.CYANITE_ACCESS_TOKEN ?? "",
    }),
  mock: () => createMockAnalyzer({ latencyMs: mockDelay(800) }),
};

/**
 * ANALYZER 미지정 시: Cyanite 토큰이 있으면 cyanite, 없으면 mock.
 * `??`가 아니라 `||` — .env.example을 복사하면 빈 문자열로 들어온다.
 */
export function getAnalyzer(): AudioAnalyzer {
  const id =
    process.env.ANALYZER ||
    (process.env.CYANITE_ACCESS_TOKEN ? "cyanite" : "mock");
  const create = analyzers[id];
  if (!create) {
    throw new Error(
      `Unknown ANALYZER "${id}". Available: ${Object.keys(analyzers).join(", ")}`,
    );
  }
  return create();
}
