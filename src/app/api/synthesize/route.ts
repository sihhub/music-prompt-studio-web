import { z } from "zod";
import {
  type AnalysisResult,
  AnalysisResultSchema,
} from "@/lib/analysis/types";
import { toNdjsonStream } from "@/lib/ndjson";
import {
  type PromptDirection,
  PromptDirectionSchema,
} from "@/lib/synthesis/directions";
import { getSynthesizer } from "@/lib/synthesis/registry";
import type { SynthesisEvent } from "@/lib/synthesis/types";

export const maxDuration = 120;

/**
 * 요청 하나에 방향 하나. 세 방향은 클라이언트가 요청을 따로 보낸다 — 한 스트림에 섞으면
 * 하나만 중지하거나, 하나가 실패해도 나머지를 살리는 처리를 프로토콜에 다시 만들어야 해서.
 */
const RequestSchema = z.object({
  analysis: AnalysisResultSchema,
  direction: PromptDirectionSchema.default("faithful"),
});

export async function POST(request: Request) {
  const parsed = RequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json(
      { error: "analysis·direction 형식이 올바르지 않습니다." },
      { status: 400 },
    );
  }

  // 클라이언트가 끊는 경로가 둘이다: 요청 자체의 abort, 응답 스트림의 cancel.
  // 어느 쪽이든 LLM 호출까지 끊어야 토큰이 계속 나가지 않는다.
  // 배포(Vercel)에서는 끊김이 여기까지 오지 않는다 — CLAUDE.md 「알려진 제약」.
  const cancel = new AbortController();
  const signal = AbortSignal.any([request.signal, cancel.signal]);
  const events = synthesizeSafely(parsed.data, signal);

  return new Response(
    toNdjsonStream(events, () => cancel.abort()),
    {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

/** 합성기가 처리하지 못한 예외도 스트림을 깨뜨리지 않고 error 이벤트로 끝낸다. */
async function* synthesizeSafely(
  {
    analysis,
    direction,
  }: { analysis: AnalysisResult; direction: PromptDirection },
  signal: AbortSignal,
): AsyncGenerator<SynthesisEvent> {
  try {
    yield* getSynthesizer().synthesize(analysis, { signal, direction });
  } catch (err) {
    if (signal.aborted) return;
    console.error("[synthesize]", err);
    yield { type: "error", message: "프롬프트 생성 중 오류가 발생했습니다." };
  }
}
