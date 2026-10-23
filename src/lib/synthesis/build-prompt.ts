import type { AnalysisResult } from "@/lib/analysis/types";

/** 출력 섹션 순서. 시스템 프롬프트와 mock 합성기가 같은 형식을 쓰도록 한곳에 둔다. */
export const PROMPT_SECTIONS = [
  "STYLE",
  "INSTRUMENTATION",
  "STRUCTURE",
  "PROMPT",
  "EXCLUDE",
] as const;

export type PromptSection = (typeof PROMPT_SECTIONS)[number];

// 바이트가 고정된 문자열이어야 나중에 프롬프트 캐싱을 붙일 때 접두사가 맞는다.
// 요청마다 바뀌는 값(분석 결과)은 전부 user 메시지로 보낸다.
export const SYSTEM_PROMPT = `You turn a reference track's analysis into a prompt for a text-to-music generator. The primary target is ElevenLabs Music.

The analysis comes from automated tools and can be wrong: tags may conflict with each other, and the instrument list is the least reliable field. Lean on the highest-scored tags, resolve conflicts in favor of the free-text description, and do not invent detail the analysis does not support.

Never name the reference artist, song, or album, even if the file name reveals them. Generators reject or misread artist names, and the goal is a new piece in the same spirit, not a copy — describe the qualities instead.

Respond in English, as plain text, with exactly these sections in this order:

STYLE: one line of comma-separated descriptors — genre, mood, tempo in BPM, key, energy, vocal type.
INSTRUMENTATION: one line — lead instruments first, then texture and pads.
STRUCTURE: one line per section, such as "Intro (0:00-0:20): ...". Keep the total close to the reference duration.
PROMPT: one paragraph of 60-120 words, ready to paste into the generator, combining everything above.
EXCLUDE: comma-separated elements to avoid, only where the analysis justifies it; otherwise "none".`;

export function buildUserMessage(analysis: AnalysisResult): string {
  return `<analysis>
${JSON.stringify(analysis, null, 2)}
</analysis>

Write the generation prompt for this reference.`;
}
