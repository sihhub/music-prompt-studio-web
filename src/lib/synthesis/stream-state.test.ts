import { describe, expect, it } from "vitest";
import {
  applySynthesisEvent,
  initialPromptStreamState,
  type PromptStreamState,
} from "./stream-state";
import type { SynthesisEvent } from "./types";

function run(events: SynthesisEvent[]): PromptStreamState {
  return events.reduce(applySynthesisEvent, initialPromptStreamState);
}

describe("applySynthesisEvent", () => {
  it("accumulates text through a normal run", () => {
    const state = run([
      { type: "start", synthesizer: "claude" },
      { type: "thinking" },
      { type: "text", text: "STYLE: " },
      { type: "text", text: "ambient" },
      { type: "done", stopReason: "end_turn", model: "claude-opus-5-5" },
    ]);

    expect(state).toEqual({
      status: "done",
      text: "STYLE: ambient",
      synthesizer: "claude",
      model: "claude-opus-5-5",
      stopReason: "end_turn",
      error: null,
    });
  });

  it("shows thinking only before the first text arrives", () => {
    expect(run([{ type: "thinking" }]).status).toBe("thinking");
    expect(
      run([{ type: "text", text: "a" }, { type: "thinking" }]).status,
    ).toBe("streaming");
  });

  it("keeps partial text when an error arrives mid-stream", () => {
    const state = run([
      { type: "text", text: "partial" },
      { type: "error", message: "boom" },
    ]);
    expect(state.status).toBe("error");
    expect(state.text).toBe("partial");
    expect(state.error).toBe("boom");
  });
});
