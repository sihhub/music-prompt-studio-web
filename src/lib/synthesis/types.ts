import { z } from "zod";
import type { AnalysisResult } from "@/lib/analysis/types";
import type { PromptDirection } from "./directions";

/**
 * /api/synthesize 가 NDJSON 한 줄씩 내보내는 이벤트.
 * 텍스트만 흘리면 스트림 도중 에러·종료 사유를 전달할 길이 없어서 이벤트로 감쌌다.
 */
export const SynthesisEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), synthesizer: z.string() }),
  /** 첫 텍스트 전 모델이 생각하는 구간 — UI가 "멈춘 것"과 구분해 보여주려고. */
  z.object({ type: z.literal("thinking") }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("done"),
    stopReason: z.string().nullable(),
    /** 실제로 응답한 모델. 서버 측 폴백이 돌면 요청한 모델과 다를 수 있다. */
    model: z.string().nullable(),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

export type SynthesisEvent = z.infer<typeof SynthesisEventSchema>;

/** 분석 결과 → 생성 프롬프트. LLM 공급자를 바꿔도 라우트·UI는 그대로다. */
export interface PromptSynthesizer {
  readonly id: string;
  synthesize(
    analysis: AnalysisResult,
    /** direction이 없으면 faithful. */
    options: { signal: AbortSignal; direction?: PromptDirection },
  ): AsyncIterable<SynthesisEvent>;
}
