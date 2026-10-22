import type { AnalysisResult } from "@/lib/analysis/types";
import { sleep } from "@/lib/util";
import type { PromptSynthesizer } from "./types";

/** API 키 없이 스트리밍 UI 전체를 돌려보기 위한 합성기. 출력 형식은 실제 프롬프트와 같다. */
export function createMockSynthesizer(
  options: { chunkDelayMs?: number } = {},
): PromptSynthesizer {
  const { chunkDelayMs = 40 } = options;

  return {
    id: "mock",
    async *synthesize(analysis, { signal }) {
      yield { type: "start", synthesizer: "mock" };
      yield { type: "thinking" };
      await sleep(chunkDelayMs * 10);

      for (const chunk of renderMockPrompt(analysis).match(/\S+\s*/g) ?? []) {
        if (signal.aborted) return;
        await sleep(chunkDelayMs);
        yield { type: "text", text: chunk };
      }

      yield { type: "done", stopReason: "end_turn", model: null };
    },
  };
}

function renderMockPrompt(a: AnalysisResult): string {
  const labels = (tags: { label: string }[]) =>
    tags.map((t) => t.label).join(", ");
  const vocals =
    a.vocals && (a.vocals === "none" ? "instrumental" : `${a.vocals} vocals`);
  const style = [
    labels(a.genres),
    labels(a.moods),
    a.bpm && `${a.bpm} BPM`,
    a.key,
    vocals,
  ].filter(Boolean);

  return [
    `STYLE: ${style.join(", ")}`,
    `INSTRUMENTATION: ${labels(a.instruments)}`,
    "STRUCTURE:",
    "Intro (0:00-0:20): sparse lead motif over soft pad",
    "Verse (0:20-1:00): full rhythm enters, motif develops",
    "Chorus (1:00-1:40): widest arrangement, strings swell",
    "Outro (1:40-2:00): strip back to the opening motif",
    `PROMPT: [mock] A ${labels(a.moods)} ${labels(a.genres)} piece led by ${labels(a.instruments)}. ${a.description ?? ""}`,
    "EXCLUDE: none",
  ].join("\n");
}
