import type { SynthesisEvent } from "./types";

export type PromptStreamStatus =
  | "idle"
  | "connecting"
  | "thinking"
  | "streaming"
  | "done"
  | "error"
  | "cancelled";

export interface PromptStreamState {
  status: PromptStreamStatus;
  text: string;
  synthesizer: string | null;
  model: string | null;
  stopReason: string | null;
  error: string | null;
}

export const initialPromptStreamState: PromptStreamState = {
  status: "idle",
  text: "",
  synthesizer: null,
  model: null,
  stopReason: null,
  error: null,
};

export function isStreamRunning(status: PromptStreamStatus): boolean {
  return (
    status === "connecting" || status === "thinking" || status === "streaming"
  );
}

/** 이벤트 하나를 화면 상태에 반영한다. 순수 함수라 훅 없이 테스트한다. */
export function applySynthesisEvent(
  state: PromptStreamState,
  event: SynthesisEvent,
): PromptStreamState {
  switch (event.type) {
    case "start":
      return { ...state, synthesizer: event.synthesizer };
    case "thinking":
      // 이미 글이 나오는 중이면(폴백 모델이 이어 쓸 때 등) "생각 중"으로 되돌리지 않는다.
      return state.text ? state : { ...state, status: "thinking" };
    case "text":
      return { ...state, status: "streaming", text: state.text + event.text };
    case "done":
      return {
        ...state,
        status: "done",
        stopReason: event.stopReason,
        model: event.model,
      };
    case "error":
      return { ...state, status: "error", error: event.message };
  }
}
