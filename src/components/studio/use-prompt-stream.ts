import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisResult } from "@/lib/analysis/types";
import { readNdjson } from "@/lib/ndjson";
import {
  applySynthesisEvent,
  initialPromptStreamState,
  type PromptStreamState,
} from "@/lib/synthesis/stream-state";
import { SynthesisEventSchema } from "@/lib/synthesis/types";
import { readRequestError, RequestError } from "./api";

export function usePromptStream() {
  const [state, setState] = useState(initialPromptStreamState);
  const runRef = useRef<AbortController | null>(null);

  useEffect(() => () => runRef.current?.abort(), []);

  const start = useCallback(
    async (
      analysis: AnalysisResult,
      options: { onDone?: (result: PromptStreamState) => void } = {},
    ) => {
      runRef.current?.abort();
      const run = new AbortController();
      runRef.current = run;
      // 이 실행의 최종 상태를 onDone에 넘기려고 렌더와 별도로 들고 있는다.
      let current = initialPromptStreamState;
      // 이전 실행에서 늦게 도착한 이벤트가 새 실행의 화면을 덮어쓰지 않게 한다.
      const update = (fn: (s: PromptStreamState) => PromptStreamState) => {
        current = fn(current);
        if (runRef.current === run) setState(current);
      };

      update(() => ({ ...initialPromptStreamState, status: "connecting" }));
      try {
        const res = await fetch("/api/synthesize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ analysis }),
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
        if (current.status === "done" && runRef.current === run) {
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

  /** 진행 중인 생성을 멈춘다. 이미 받은 텍스트는 남긴다. */
  const cancel = useCallback(() => runRef.current?.abort(), []);

  /** 새 파일을 올릴 때 — 진행 중인 것을 끊고 화면을 비운다. */
  const reset = useCallback(() => {
    runRef.current?.abort();
    runRef.current = null;
    setState(initialPromptStreamState);
  }, []);

  return { state, start, cancel, reset };
}
