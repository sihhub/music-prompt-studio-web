import { ApiError } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { collect, sampleAnalysis } from "@/test/helpers";
import {
  createGeminiSynthesizer,
  GEMINI_DEFAULT_MODEL,
  GEMINI_FALLBACK_MODELS,
  type GeminiClient,
} from "./gemini-synthesizer";

/**
 * SDK의 generateContentStream이 돌려주는 청크 순회만 흉내 낸다. i번째 호출은
 * `errors[i]`가 있으면 응답 전에 던지고, 아니면 `streams[i]`(없으면 `chunks`)를 흘린다.
 * 청크 자리에 Error를 두면 스트림 도중 실패가 된다.
 */
function fakeClient(options: {
  chunks?: unknown[];
  streams?: unknown[][];
  errors?: unknown[];
}) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    models: {
      async generateContentStream(params: Record<string, unknown>) {
        const i = calls.length;
        calls.push(params);
        if (options.errors?.[i]) throw options.errors[i];
        const chunks = options.streams?.[i] ?? options.chunks ?? [];
        return (async function* () {
          for (const chunk of chunks) {
            if (chunk instanceof Error) throw chunk;
            yield chunk;
          }
        })();
      },
    },
  } as unknown as GeminiClient;
  return { client, calls };
}

const busy = new ApiError({ status: 503, message: "UNAVAILABLE" });
const thoughtChunk = {
  candidates: [{ content: { parts: [{ text: "Weighing", thought: true }] } }],
};

function textChunk(text: string, extra: object = {}) {
  return {
    candidates: [{ content: { role: "model", parts: [{ text }] }, ...extra }],
    modelVersion: "gemini-3.6-flash",
  };
}

async function run(client: GeminiClient, signal?: AbortSignal) {
  return collect(
    createGeminiSynthesizer({ client }).synthesize(sampleAnalysis, {
      signal: signal ?? new AbortController().signal,
    }),
  );
}

describe("createGeminiSynthesizer", () => {
  it("maps streamed chunks to synthesis events", async () => {
    const { client, calls } = fakeClient({
      chunks: [
        {
          candidates: [
            { content: { parts: [{ text: "Weighing tags", thought: true }] } },
          ],
        },
        {
          candidates: [
            { content: { parts: [{ text: "More thoughts", thought: true }] } },
          ],
        },
        textChunk("STYLE: "),
        textChunk("ambient", { finishReason: "STOP" }),
      ],
    });
    const signal = new AbortController().signal;

    const events = await run(client, signal);

    expect(events).toEqual([
      { type: "start", synthesizer: "gemini" },
      { type: "thinking" },
      { type: "text", text: "STYLE: " },
      { type: "text", text: "ambient" },
      { type: "done", stopReason: "end_turn", model: "gemini-3.6-flash" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      model: GEMINI_DEFAULT_MODEL,
      contents: expect.stringContaining("Direction: faithful"),
      config: {
        abortSignal: signal,
        thinkingConfig: { includeThoughts: true },
      },
    });
  });

  it("sends the requested direction", async () => {
    const { client, calls } = fakeClient({
      chunks: [textChunk("STYLE", { finishReason: "STOP" })],
    });

    await collect(
      createGeminiSynthesizer({ client }).synthesize(sampleAnalysis, {
        signal: new AbortController().signal,
        direction: "variation",
      }),
    );

    expect(calls[0]?.contents).toContain("Direction: variation");
  });

  it("leaves 429 to the model fallback instead of the SDK retry", async () => {
    // 같은 모델을 1~2초 뒤 다시 불러도 한도는 그대로다 — 다음 모델로 바로 넘긴다.
    const { client, calls } = fakeClient({
      chunks: [textChunk("STYLE", { finishReason: "STOP" })],
    });
    await run(client);

    const retry = (
      calls[0]?.config as {
        httpOptions: { retryOptions: { httpStatusCodes: number[] } };
      }
    ).httpOptions.retryOptions;
    expect(retry.httpStatusCodes).toContain(503);
    expect(retry.httpStatusCodes).not.toContain(429);
  });

  it("normalizes finish reasons to the shared stop-reason vocabulary", async () => {
    const truncated = await run(
      fakeClient({
        chunks: [textChunk("STYLE", { finishReason: "MAX_TOKENS" })],
      }).client,
    );
    expect(truncated.at(-1)).toMatchObject({ stopReason: "max_tokens" });

    const unsafe = await run(
      fakeClient({ chunks: [textChunk("", { finishReason: "SAFETY" })] })
        .client,
    );
    expect(unsafe.at(-1)).toMatchObject({ stopReason: "refusal" });

    const blockedPrompt = await run(
      fakeClient({ chunks: [{ promptFeedback: { blockReason: "OTHER" } }] })
        .client,
    );
    expect(blockedPrompt.at(-1)).toEqual({
      type: "done",
      stopReason: "refusal",
      model: null,
    });
  });

  it("falls back to the next model when one is overloaded", async () => {
    const { client, calls } = fakeClient({
      errors: [busy],
      chunks: [
        {
          ...textChunk("STYLE", { finishReason: "STOP" }),
          modelVersion: GEMINI_FALLBACK_MODELS[0],
        },
      ],
    });

    const events = await run(client);

    expect(calls.map((c) => c.model)).toEqual([
      GEMINI_DEFAULT_MODEL,
      GEMINI_FALLBACK_MODELS[0],
    ]);
    expect(events.at(-1)).toEqual({
      type: "done",
      stopReason: "end_turn",
      model: GEMINI_FALLBACK_MODELS[0],
    });
  });

  it("walks the whole chain and reports the last failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const limited = new ApiError({
      status: 429,
      message: "RESOURCE_EXHAUSTED",
    });
    const { client, calls } = fakeClient({
      errors: [limited, busy, limited],
    });

    const events = await run(client);

    expect(calls.map((c) => c.model)).toEqual([
      GEMINI_DEFAULT_MODEL,
      ...GEMINI_FALLBACK_MODELS,
    ]);
    expect(events.at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("한도"),
    });
    logged.mockRestore();
  });

  it("restarts on the next model when the stream fails before any text", async () => {
    const { client, calls } = fakeClient({
      streams: [
        [thoughtChunk, busy],
        [thoughtChunk, textChunk("STYLE", { finishReason: "STOP" })],
      ],
    });

    const events = await run(client);

    expect(calls).toHaveLength(2);
    // 생각 표시는 한 번만, 텍스트는 두 번째 모델 것만.
    expect(events).toEqual([
      { type: "start", synthesizer: "gemini" },
      { type: "thinking" },
      { type: "text", text: "STYLE" },
      { type: "done", stopReason: "end_turn", model: "gemini-3.6-flash" },
    ]);
  });

  it("does not restart once text has been sent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, calls } = fakeClient({
      streams: [[textChunk("STYLE"), busy]],
    });

    const events = await run(client);

    expect(calls).toHaveLength(1);
    expect(events.at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("혼잡"),
    });
    logged.mockRestore();
  });

  it("turns API errors into user-facing error events", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const invalidKey = fakeClient({
      errors: [
        new ApiError({
          status: 400,
          message:
            '{"error":{"status":"INVALID_ARGUMENT","reason":"API_KEY_INVALID"}}',
        }),
      ],
    });
    expect((await run(invalidKey.client)).at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("GEMINI_API_KEY"),
    });
    // 키 문제는 모델을 바꿔도 같다 — 다음 모델로 넘기지 않는다.
    expect(invalidKey.calls).toHaveLength(1);

    const exhausted = new ApiError({
      status: 429,
      message: "RESOURCE_EXHAUSTED",
    });
    const quota = await run(
      fakeClient({
        errors: [GEMINI_DEFAULT_MODEL, ...GEMINI_FALLBACK_MODELS].map(
          () => exhausted,
        ),
      }).client,
    );
    expect(quota.at(-1)).toEqual({
      type: "error",
      message: expect.stringContaining("한도"),
    });

    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("ends quietly when the request was aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client } = fakeClient({
      errors: [new DOMException("aborted", "AbortError")],
    });

    const events = await run(client, controller.signal);

    expect(events).toEqual([{ type: "start", synthesizer: "gemini" }]);
  });
});
