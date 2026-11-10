import { mockDelay } from "@/lib/util";
import { createClaudeSynthesizer } from "./claude-synthesizer";
import { createGeminiSynthesizer } from "./gemini-synthesizer";
import { createMockSynthesizer } from "./mock-synthesizer";
import type { PromptSynthesizer } from "./types";

const synthesizers: Record<string, () => PromptSynthesizer> = {
  claude: () => createClaudeSynthesizer(),
  gemini: () =>
    createGeminiSynthesizer({
      apiKey: process.env.GEMINI_API_KEY ?? "",
      model: process.env.GEMINI_MODEL || undefined,
    }),
  mock: () => createMockSynthesizer({ chunkDelayMs: mockDelay(40) }),
};

/**
 * SYNTHESIZER 미지정 시: ANTHROPIC_API_KEY가 있으면 claude, GEMINI_API_KEY가 있으면 gemini,
 * 둘 다 없으면 mock. `??`가 아니라 `||` — .env.example을 복사하면 빈 문자열로 들어온다.
 */
export function getSynthesizer(): PromptSynthesizer {
  const id =
    process.env.SYNTHESIZER ||
    (process.env.ANTHROPIC_API_KEY
      ? "claude"
      : process.env.GEMINI_API_KEY
        ? "gemini"
        : "mock");
  const create = synthesizers[id];
  if (!create) {
    throw new Error(
      `Unknown SYNTHESIZER "${id}". Available: ${Object.keys(synthesizers).join(", ")}`,
    );
  }
  return create();
}
