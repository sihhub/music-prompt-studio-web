import Anthropic from "@anthropic-ai/sdk";
import { buildUserMessage, SYSTEM_PROMPT } from "./build-prompt";
import type { PromptSynthesizer } from "./types";

export const CLAUDE_MODEL = "claude-opus-5-5";

export function createClaudeSynthesizer(
  client: Anthropic = new Anthropic(),
): PromptSynthesizer {
  return {
    id: "claude",
    async *synthesize(analysis, { signal, direction }) {
      yield { type: "start", synthesizer: "claude" };

      try {
        const stream = client.beta.messages.stream(
          {
            model: CLAUDE_MODEL,
            max_tokens: 16000,
            // Opus 5.5는 thinking을 끌 수 없다. 첫 토큰까지의 대기는 effort로만 조절한다
            // (이 모델의 기본값이 medium이라 명시해둔다).
            output_config: { effort: "medium" },
            // 안전 분류기가 거절하면 서버가 권장 모델로 같은 스트림에서 이어 쓴다.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system: SYSTEM_PROMPT,
            messages: [
              { role: "user", content: buildUserMessage(analysis, direction) },
            ],
          },
          { signal },
        );

        for await (const event of stream) {
          if (
            event.type === "content_block_start" &&
            event.content_block.type === "thinking"
          ) {
            yield { type: "thinking" };
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            yield { type: "text", text: event.delta.text };
          }
        }

        const message = await stream.finalMessage();
        yield {
          type: "done",
          stopReason: message.stop_reason,
          model: message.model,
        };
      } catch (err) {
        // 사용자가 중지했거나 탭을 닫았다 — 알릴 상대가 없다.
        if (signal.aborted) return;
        console.error("[claude-synthesizer]", err);
        yield { type: "error", message: describeError(err) };
      }
    },
  };
}

function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) {
    return "Claude API 인증에 실패했습니다. ANTHROPIC_API_KEY를 확인하세요.";
  }
  // 크레딧 부족은 다른 잘못된 요청과 같은 400으로 와서 메시지로만 가를 수 있다.
  if (
    err instanceof Anthropic.BadRequestError &&
    err.message.includes("credit balance")
  ) {
    return "Claude API 크레딧이 부족합니다. Console의 Plans & Billing을 확인하세요.";
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "요청이 몰려 잠시 제한되었습니다. 잠시 후 다시 시도하세요.";
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "Claude API에 연결하지 못했습니다.";
  }
  if (err instanceof Anthropic.APIError) {
    return `Claude API 오류가 발생했습니다 (${err.status}).`;
  }
  return "프롬프트 생성 중 알 수 없는 오류가 발생했습니다.";
}
