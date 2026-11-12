import type { AnalysisResult, Tag } from "@/lib/analysis/types";
import { sleep } from "@/lib/util";
import type { PromptDirection } from "./directions";
import type { PromptSynthesizer } from "./types";

/** API 키 없이 스트리밍 UI 전체를 돌려보기 위한 합성기. 출력 형식은 실제 프롬프트와 같다. */
export function createMockSynthesizer(
  options: { chunkDelayMs?: number } = {},
): PromptSynthesizer {
  const { chunkDelayMs = 40 } = options;

  return {
    id: "mock",
    async *synthesize(analysis, { signal, direction = "faithful" }) {
      yield { type: "start", synthesizer: "mock" };
      yield { type: "thinking" };
      await sleep(chunkDelayMs * 10);

      const text = renderMockPrompt(analysis, direction);
      for (const chunk of text.match(/\S+\s*/g) ?? []) {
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

/** 방향마다 바꿔도 되는 것만 바꾼다 — 측정값(BPM·키·에너지·보컬)과 무드는 셋 다 그대로. */
function arrange(
  genres: string[],
  instruments: string[],
  direction: PromptDirection,
): { genres: string[]; instruments: string[] } {
  switch (direction) {
    case "faithful":
      return { genres, instruments };
    case "variation": {
      // 두 번째 악기가 있으면 리드를 넘기고, 받침이 둘 이상이면 가장 약한 것을 패드로 바꾼다.
      const lead = instruments[1] ?? instruments[0] ?? "piano";
      const rest = instruments.filter((name) => name !== lead);
      const kept = rest.length > 1 ? rest.slice(0, -1) : rest;
      return { genres, instruments: [lead, ...kept, "warm synth pad"] };
    }
    case "experimental":
      return {
        genres: ["downtempo electronica"],
        instruments: ["modular synth", "sub bass", "granular texture"],
      };
  }
}

function renderMockPrompt(
  a: AnalysisResult,
  direction: PromptDirection,
): string {
  const byScore = (tags: Tag[]) =>
    [...tags].sort((x, y) => y.score - x.score).map((t) => t.label);
  const moods = byScore(a.moods);
  const { genres, instruments } = arrange(
    byScore(a.genres),
    byScore(a.instruments),
    direction,
  );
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
    ...renderStructure(a.source.durationSec ?? 120, lead, direction),
    `PROMPT: [mock · ${direction}] A ${moods.join(", ")} ${genres.join(" / ")} piece led by ${lead}` +
      (instruments.length > 1
        ? `, with ${instruments.slice(1).join(" and ")} underneath`
        : "") +
      (tempoKey ? `, at ${tempoKey}` : "") +
      `. ${a.description ?? "Opens sparse, fills out through the middle, and strips back at the end."}`,
    `EXCLUDE: ${exclude.length > 0 ? exclude.join(", ") : "none"}`,
  ].join("\n");
}

const ARCS: Record<PromptDirection, [string, string][]> = {
  faithful: [
    ["Intro", "sparse {lead} motif over soft pad"],
    ["Verse", "full arrangement enters, motif develops"],
    ["Chorus", "widest arrangement, pads swell"],
    ["Outro", "strip back to the opening motif"],
  ],
  variation: [
    ["Intro", "{lead} alone, motif stated plainly"],
    ["Build", "supporting parts stack one by one"],
    ["Break", "drops back to {lead} alone"],
    ["Finale", "full arrangement returns, motif inverted"],
  ],
  experimental: [
    ["Intro", "textures fade in from silence"],
    ["Groove", "{lead} pattern locks in with the bass"],
    ["Shift", "palette thins, harmony moves"],
    ["Outro", "dissolves back into texture"],
  ],
};

function renderStructure(
  durationSec: number,
  lead: string,
  direction: PromptDirection,
): string[] {
  const bounds = [0, 0.15, 0.45, 0.8, 1].map((ratio) =>
    Math.round(durationSec * ratio),
  );
  const mmss = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const span = (i: number) => `(${mmss(bounds[i]!)}-${mmss(bounds[i + 1]!)})`;

  return ARCS[direction].map(
    ([name, text], i) => `${name} ${span(i)}: ${text.replace("{lead}", lead)}`,
  );
}
