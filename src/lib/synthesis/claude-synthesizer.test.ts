import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import { CLAUDE_MODEL, createClaudeSynthesizer } from "./claude-synthesizer";

/** SDK의 stream()이 돌려주는 것 중 합성기가 쓰는 부분(이벤트 순회 + finalMessage)만 흉내 낸다. */
function fakeClient(options: {
  events?: object[];
  finalMessage?: object;
  error?: unknown;
}) {
  const calls: { params: Record<string, unknown>; signal: AbortSignal }[] = [];
  const client = {
    beta: {
      messages: {
        stream(
          params: Record<string, unknown>,
          requestOptions: { signal: AbortSignal },
        ) {
          calls.push({ params, signal: requestOptions.signal });
          return {
            async *[Symbol.asyncIterator]() {
              if (options.error) throw options.error;
              yield* options.events ?? [];
            },
            finalMessage: async () => options.finalMessage,
          };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

describe("createClaudeSynthesizer", () => {
  it("maps SDK stream events to synthesis events", async () => {
    const { client, calls } = fakeClient({
      events: [
        { type: "message_start", message: {} },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "thinking", thinking: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "" },
        },
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "STYLE: " },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "ambient" },
        },
      ],
      finalMessage: { stop_reason: "end_turn", model: "claude-opus-5-5" },
    });
    const signal = new AbortController().signal;

    const events = await collect(
      createClaudeSynthesizer(client).synthesize(sampleAnalysis, { signal }),
    );

    expect(events).toEqual([
      { type: "start", synthesizer: "claude" },
      { type: "thinking" },
      { type: "text", text: "STYLE: " },
      { type: "text", text: "ambient" },
      { type: "done", stopReason: "end_turn", model: "claude-opus-5-5" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal).toBe(signal);
    expect(calls[0]!.params).toMatchObject({
      model: CLAUDE_MODEL,
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
  });

  it("turns API errors into a user-facing error event", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeClient({
      error: new Anthropic.AuthenticationError(
        401,
        {},
        "invalid x-api-key",
        new Headers(),
      ),
    });

    const events = await collect(
      createClaudeSynthesizer(client).synthesize(sampleAnalysis, {
        signal: new AbortController().signal,
      }),
    );

    expect(events.at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("ANTHROPIC_API_KEY"),
    });
    // 원인 에러는 서버 로그에 남아야 한다 — 사용자 메시지에는 안 나가더라도.
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("tells a low credit balance apart from other bad requests", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeClient({
      // 실제 응답 본문 모양 (2026-11-10 실호출).
      error: new Anthropic.BadRequestError(
        400,
        {
          type: "error",
          error: {
            type: "invalid_request_error",
            message:
              "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
          },
        },
        undefined,
        new Headers(),
      ),
    });

    const events = await collect(
      createClaudeSynthesizer(client).synthesize(sampleAnalysis, {
        signal: new AbortController().signal,
      }),
    );

    expect(events.at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("크레딧"),
    });
    logged.mockRestore();
  });

  it("ends quietly when the request was aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client } = fakeClient({ error: new Anthropic.APIUserAbortError() });

    const events = await collect(
      createClaudeSynthesizer(client).synthesize(sampleAnalysis, {
        signal: controller.signal,
      }),
    );

    expect(events).toEqual([{ type: "start", synthesizer: "claude" }]);
  });
});
