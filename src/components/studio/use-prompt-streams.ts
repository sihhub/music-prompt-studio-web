import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisResult } from "@/lib/analysis/types";
import { readNdjson } from "@/lib/ndjson";
import {
  PROMPT_DIRECTIONS,
  type PromptDirection,
} from "@/lib/synthesis/directions";
import {
  applySynthesisEvent,
  initialPromptStreamState,
  type PromptStreamState,
} from "@/lib/synthesis/stream-state";
import { SynthesisEventSchema } from "@/lib/synthesis/types";
import { readRequestError, RequestError } from "./api";

export type PromptStreams = Record<PromptDirection, PromptStreamState>;

const initialStreams = Object.fromEntries(
  PROMPT_DIRECTIONS.map((direction) => [direction, initialPromptStreamState]),
) as PromptStreams;

/**
 * 방향마다 독립된 생성 스트림. 요청과 AbortController를 방향별로 따로 들고 있어서
 * 하나를 멈추거나 다시 생성해도, 하나가 실패해도 나머지는 그대로 흐른다.
 */
export function usePromptStreams() {
  const [streams, setStreams] = useState(initialStreams);
  const runsRef = useRef(new Map<PromptDirection, AbortController>());

  useEffect(() => {
    const runs = runsRef.current;
    return () => runs.forEach((run) => run.abort());
  }, []);

  const start = useCallback(
    async (
      direction: PromptDirection,
      analysis: AnalysisResult,
      options: { onDone?: (result: PromptStreamState) => void } = {},
    ) => {
      const runs = runsRef.current;
      runs.get(direction)?.abort();
      const run = new AbortController();
      runs.set(direction, run);
      // 이 실행의 최종 상태를 onDone에 넘기려고 렌더와 별도로 들고 있는다.
      let current = initialPromptStreamState;
      // 같은 방향의 이전 실행에서 늦게 도착한 이벤트가 새 실행의 화면을 덮어쓰지 않게 한다.
      const update = (fn: (s: PromptStreamState) => PromptStreamState) => {
        current = fn(current);
        if (runs.get(direction) !== run) return;
        const next = current;
        setStreams((s) => ({ ...s, [direction]: next }));
      };

      update(() => ({ ...initialPromptStreamState, status: "connecting" }));
      try {
        const res = await fetch("/api/synthesize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ analysis, direction }),
          signal: run.signal,
        });
        if (!res.ok || !res.body) throw await readRequestError(res);

        for await (const raw of readNdjson(res.body)) {
          const parsed = SynthesisEventSchema.safeParse(raw);
          if (!parsed.success) {
            console.warn("[prompt-stream] unknown event", raw);
            continue;
          }
          update((s) => applySynthesisEvent(s, parsed.data));
        }
        // done/error 없이 스트림이 닫혔다 = 서버가 중간에 죽었다(타임아웃 등).
        update((s) =>
          s.status === "done" || s.status === "error"
            ? s
            : { ...s, status: "error", error: "응답이 중간에 끊겼습니다." },
        );
        if (current.status === "done" && runs.get(direction) === run) {
          options.onDone?.(current);
        }
      } catch (err) {
        if (run.signal.aborted) {
          update((s) => ({ ...s, status: "cancelled" }));
          return;
        }
        update((s) => ({
          ...s,
          status: "error",
          error:
            err instanceof RequestError
              ? err.message
              : "네트워크 오류로 연결이 끊겼습니다.",
        }));
      }
    },
    [],
  );

  /** 진행 중인 생성을 멈춘다. 이미 받은 텍스트는 남긴다. 끝난 방향에는 아무 일도 없다. */
  const cancel = useCallback(
    (direction: PromptDirection) => runsRef.current.get(direction)?.abort(),
    [],
  );

  const cancelAll = useCallback(
    () => runsRef.current.forEach((run) => run.abort()),
    [],
  );

  /** 새 파일을 올릴 때 — 진행 중인 것을 전부 끊고 화면을 비운다. */
  const reset = useCallback(() => {
    runsRef.current.forEach((run) => run.abort());
    runsRef.current.clear();
    setStreams(initialStreams);
  }, []);

  return { streams, start, cancel, cancelAll, reset };
}
