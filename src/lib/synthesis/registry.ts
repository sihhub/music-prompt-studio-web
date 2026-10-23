import { mockDelay } from "@/lib/util";
import { createClaudeSynthesizer } from "./claude-synthesizer";
import { createMockSynthesizer } from "./mock-synthesizer";
import type { PromptSynthesizer } from "./types";

const synthesizers: Record<string, () => PromptSynthesizer> = {
  claude: () => createClaudeSynthesizer(),
  mock: () => createMockSynthesizer({ chunkDelayMs: mockDelay(40) }),
};

/**
 * SYNTHESIZER 미지정 시: API 키가 있으면 claude, 없으면 mock.
 * `??`가 아니라 `||` — .env.example을 복사하면 `SYNTHESIZER=`가 빈 문자열로 들어온다.
 */
export function getSynthesizer(): PromptSynthesizer {
  const id =
    process.env.SYNTHESIZER ||
    (process.env.ANTHROPIC_API_KEY ? "claude" : "mock");
  const create = synthesizers[id];
  if (!create) {
    throw new Error(
      `Unknown SYNTHESIZER "${id}". Available: ${Object.keys(synthesizers).join(", ")}`,
    );
  }
  return create();
}
