import type { AnalysisResult, Tag } from "@/lib/analysis/types";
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

// 시스템 프롬프트가 요구하는 규칙(악기는 비중 순, 제외 목록은 비우지 않음)을 mock도 지킨다 —
// 비교 화면과 테스트가 실제 출력과 같은 모양을 보게.
const COMMON_INTRUDERS = ["drum kit", "electric guitar", "choir"];

function renderMockPrompt(a: AnalysisResult): string {
  const byScore = (tags: Tag[]) =>
    [...tags].sort((x, y) => y.score - x.score).map((t) => t.label);
  const genres = byScore(a.genres);
  const moods = byScore(a.moods);
  const instruments = byScore(a.instruments);
  const energy =
    a.energy === null
      ? null
      : a.energy < 0.4
        ? "calm"
        : a.energy < 0.7
          ? "moderate"
          : "driving";
  const vocals =
    a.vocals && (a.vocals === "none" ? "instrumental" : `${a.vocals} vocals`);

  const style = [
    ...genres,
    ...moods,
    a.bpm && `${a.bpm} BPM`,
    a.key,
    energy,
    vocals,
  ].filter(Boolean);

  const exclude = [
    ...(a.vocals === "none" ? ["vocals"] : []),
    ...COMMON_INTRUDERS.filter((name) => !instruments.includes(name)),
  ];

  const lead = instruments[0] ?? "piano";
  const tempoKey = [a.bpm && `${a.bpm} BPM`, a.key].filter(Boolean).join(", ");

  return [
    `STYLE: ${style.join(", ")}`,
    `INSTRUMENTATION: ${instruments.join(", ")}`,
    "STRUCTURE:",
    ...renderStructure(a.source.durationSec ?? 120, lead),
    `PROMPT: [mock] A ${moods.join(", ")} ${genres.join(" / ")} piece led by ${lead}` +
      (instruments.length > 1
        ? `, with ${instruments.slice(1).join(" and ")} underneath`
        : "") +
      (tempoKey ? `, at ${tempoKey}` : "") +
      `. ${a.description ?? "Opens sparse, fills out through the middle, and strips back at the end."}`,
    `EXCLUDE: ${exclude.length > 0 ? exclude.join(", ") : "none"}`,
  ].join("\n");
}

function renderStructure(durationSec: number, lead: string): string[] {
  const bounds = [0, 0.15, 0.45, 0.8, 1].map((ratio) =>
    Math.round(durationSec * ratio),
  );
  const mmss = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const span = (i: number) => `(${mmss(bounds[i]!)}-${mmss(bounds[i + 1]!)})`;

  return [
    `Intro ${span(0)}: sparse ${lead} motif over soft pad`,
    `Verse ${span(1)}: full arrangement enters, motif develops`,
    `Chorus ${span(2)}: widest arrangement, pads swell`,
    `Outro ${span(3)}: strip back to the opening motif`,
  ];
}
