import { z } from "zod";

/**
 * 분석 결과의 벤더 중립 모델.
 *
 * Cyanite(태그·BPM·키), Mureka(스타일), Gemini(서술형) 등 어떤 분석기를 붙여도
 * 이 모양으로 정규화해서 넘긴다. 벤더마다 주는 값이 달라서 대부분 nullable이다 —
 * 예: Gemini는 description만 채우고 bpm은 null일 수 있다.
 */
export const TagSchema = z.object({
  label: z.string().min(1),
  /** 0..1 신뢰도. 벤더 점수 체계가 다르면 어댑터에서 정규화한다. */
  score: z.number().min(0).max(1),
});

export const AnalysisResultSchema = z.object({
  /** 이 결과를 만든 어댑터 id ("mock", "cyanite", ...) */
  analyzer: z.string().min(1),
  source: z.object({
    fileName: z.string(),
    durationSec: z.number().positive().nullable(),
  }),
  bpm: z.number().positive().nullable(),
  key: z.string().nullable(),
  energy: z.number().min(0).max(1).nullable(),
  vocals: z.enum(["none", "male", "female", "mixed"]).nullable(),
  genres: z.array(TagSchema),
  moods: z.array(TagSchema),
  instruments: z.array(TagSchema),
  /** 서술형 분석 (LLM 기반 분석기용). 태그로 안 담기는 구간·편곡 묘사. */
  description: z.string().nullable(),
});

export type Tag = z.infer<typeof TagSchema>;
export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;

/**
 * 분석 API 어댑터. 새 벤더는 이 인터페이스 하나만 구현해서
 * `registry.ts`에 등록하면 된다. 비동기 폴링·웹훅 같은 벤더 사정은
 * 구현 안에 가둔다 — 호출부는 Promise 하나만 본다.
 */
export interface AudioAnalyzer {
  readonly id: string;
  /** 받는 확장자. null이면 오디오 전부. 벤더가 포맷을 제한하면(Cyanite는 mp3만) 여기서 알린다. */
  readonly acceptedExtensions: readonly string[] | null;
  analyze(file: File): Promise<AnalysisResult>;
}

/**
 * 사용자에게 그대로 보여줄 수 있는 분석 실패. 벤더 에러 → 한국어 메시지 변환은 어댑터 안에서 하고,
 * 라우트는 status와 message만 옮긴다. 그 외 예외는 라우트가 일반 메시지로 감싼다.
 */
export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly status: 429 | 502 | 504 = 502,
  ) {
    super(message);
    this.name = "AnalysisError";
  }
}
