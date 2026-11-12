import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import { buildUserMessage, SYSTEM_PROMPT } from "./build-prompt";
import type { PromptSynthesizer } from "./types";

/**
 * 2026-11-10 무료 등급 실측: 2.5 계열은 신규 키에 닫혀 있고(404), 나머지는 모델마다 몇 분 단위로
 * 혼잡(503)이 오갔다. 그래서 한 모델에 묶지 않고 텍스트가 나가기 전 실패면 다음 모델로 넘긴다.
 * 첫 모델은 GEMINI_MODEL로 바꿀 수 있다.
 */
export const GEMINI_DEFAULT_MODEL = "gemini-3.6-flash";
// 무료 등급 한도는 모델별이다(2026-11-12 콘솔): 3.6-flash 분당 5·하루 20회, flash-lite 둘은 분당 15·하루 500회.
// 세 방향을 동시에 보내면 첫 모델의 하루 한도가 금방 차서, 한도가 큰 모델을 둘 이어 둔다.
export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

/** SDK에서 합성기가 쓰는 부분 — 테스트가 가짜를 끼우는 자리. */
export type GeminiClient = Pick<GoogleGenAI, "models">;

const REFUSAL_REASONS = new Set<string>([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
]);

export function createGeminiSynthesizer(options: {
  apiKey?: string;
  model?: string;
  client?: GeminiClient;
}): PromptSynthesizer {
  const {
    model = GEMINI_DEFAULT_MODEL,
    client = new GoogleGenAI({ apiKey: options.apiKey }),
  } = options;
  const models = [...new Set([model, ...GEMINI_FALLBACK_MODELS])];

  return {
    id: "gemini",
    async *synthesize(analysis, { signal, direction }) {
      yield { type: "start", synthesizer: "gemini" };

      const request = {
        contents: buildUserMessage(analysis, direction),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          maxOutputTokens: 16000,
          // 생각 요약을 받아야 첫 텍스트 전에 "생각 중"을 띄울 수 있다. 내용은 화면에 쓰지 않는다.
          thinkingConfig: { includeThoughts: true },
          // SDK가 끊는 건 연결뿐이다 — 서버 쪽 생성은 끝까지 갈 수 있다(SDK 문서).
          abortSignal: signal,
          // SDK 재시도는 응답 헤더 전 실패에만 걸린다. 스트림 도중 실패는 아래에서 모델을 바꿔 다시 한다.
          // 429는 재시도에서 뺀다 — 1~2초 뒤 같은 모델은 여전히 한도라, 바로 다음 모델로 넘기는 게 빠르다.
          httpOptions: {
            retryOptions: {
              attempts: 2,
              httpStatusCodes: [408, 500, 502, 503, 504],
            },
          },
        },
      };
      let thinking = false;
      let textSent = false;

      for (const [i, model] of models.entries()) {
        try {
          const stream = await client.models.generateContentStream({
            ...request,
            model,
          });
          let finishReason: string | undefined;
          let blocked = false;
          let modelVersion: string | null = null;

          for await (const chunk of stream) {
            modelVersion = chunk.modelVersion ?? modelVersion;
            if (chunk.promptFeedback?.blockReason) blocked = true;
            const candidate = chunk.candidates?.[0];
            finishReason = candidate?.finishReason ?? finishReason;

            for (const part of candidate?.content?.parts ?? []) {
              if (part.thought) {
                if (!thinking) yield { type: "thinking" };
                thinking = true;
              } else if (part.text) {
                textSent = true;
                yield { type: "text", text: part.text };
              }
            }
          }

          yield {
            type: "done",
            stopReason: toStopReason(finishReason, blocked),
            model: modelVersion,
          };
          return;
        } catch (err) {
          // 사용자가 중지했거나 탭을 닫았다 — 알릴 상대가 없다.
          if (signal.aborted) return;
          // 혼잡·한도는 모델별이다. 503은 생각 요약이 흐르던 도중에도 온다(실측) —
          // 텍스트가 나가기 전이면 다음 모델로 처음부터 다시 해도 화면에 중복이 생기지 않는다.
          if (!textSent && isModelUnavailable(err) && i < models.length - 1) {
            continue;
          }
          console.error("[gemini-synthesizer]", err);
          yield { type: "error", message: describeError(err) };
          return;
        }
      }
    },
  };
}

function isModelUnavailable(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 503 || err.status === 429);
}

/** UI와 히스토리는 Claude의 stop_reason 어휘(end_turn·max_tokens·refusal)로 판단한다. */
function toStopReason(
  finishReason: string | undefined,
  blocked: boolean,
): string | null {
  if (blocked) return "refusal";
  if (finishReason === FinishReason.STOP) return "end_turn";
  if (finishReason === FinishReason.MAX_TOKENS) return "max_tokens";
  if (finishReason && REFUSAL_REASONS.has(finishReason)) return "refusal";
  return finishReason?.toLowerCase() ?? null;
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    // 잘못된 키는 401이 아니라 400(API_KEY_INVALID)으로 온다.
    if (err.status === 400 && err.message.includes("API_KEY_INVALID")) {
      return "Gemini API 키가 올바르지 않습니다. GEMINI_API_KEY를 확인하세요.";
    }
    if (err.status === 401 || err.status === 403) {
      return "Gemini API 인증에 실패했습니다. GEMINI_API_KEY를 확인하세요.";
    }
    if (err.status === 429) {
      return "Gemini 무료 한도에 걸렸습니다. 잠시 후 다시 시도하세요.";
    }
    if (err.status === 503) {
      return "Gemini 모델이 혼잡합니다. 잠시 후 다시 시도하세요.";
    }
    return `Gemini API 오류가 발생했습니다 (${err.status}).`;
  }
  return "프롬프트 생성 중 알 수 없는 오류가 발생했습니다.";
}
