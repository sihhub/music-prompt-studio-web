import type { AnalysisResult } from "@/lib/analysis/types";
import type { PromptDirection } from "./directions";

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
// 요청마다 바뀌는 값(분석 결과·방향)은 전부 user 메시지로 보낸다 — 세 방향의 규칙을 여기 다 적어 두면
// 동시에 나가는 세 요청이 같은 접두사를 쓴다.
//
// 지시의 뼈대는 수작업으로 프롬프트를 만들던 때의 경험이다:
// 생성기는 장르·무드·악기·템포·제외 다섯 가지에 반응하고, 악기를 적은 순서가 믹스에서의
// 비중으로 작동하며, 제외 목록이 원치 않는 악기 오염을 실제로 막는다.
export const SYSTEM_PROMPT = `You turn an automated analysis of a reference track into a prompt for a text-to-music generator. The primary target is ElevenLabs Music. The goal is a new piece in the same spirit as the reference, not a copy.

## What the generator responds to

Five things: genre, mood, instruments, tempo, and exclusions. Everything you write should serve one of them. Two of them have rules the generator is sensitive to:

- The order of instruments is the order of prominence in the mix. The first instrument becomes the lead; the last is texture. Never list instruments alphabetically or in the order the analysis gave them.
- Exclusions work. "no drum kit" or "no electric guitar" reliably keeps those sounds out, so use EXCLUDE to fence off the instruments and textures that commonly creep into this kind of track but are absent from the reference. An empty EXCLUDE is a missed opportunity, not a neutral choice.

## Three layers, in order of trust

1. Reading of the track itself (the description, when present): how it is built, how the arrangement moves, what enters and leaves. This is the skeleton. Prefer it whenever a tag conflicts with it.
2. Measured values (bpm, key, duration, energy, vocals): anchors. Copy them exactly as given. Do not round, convert, or infer a value that is null; leave it out instead.
3. Tags (genres, moods, instruments) with scores: supporting evidence. Lean on the highest-scored tags and drop low-scored ones that conflict with the layers above.

## Filtering the analysis

- Automated tools are often wrong about instruments. An instrument that does not fit the genre, the energy, and the description (a drum kit on a solo-piano piece, a choir on a lo-fi beat) is more likely a detection error or a performer's choice than a feature of the reference. Leave it out of INSTRUMENTATION and, when it would contaminate the result, put it in EXCLUDE.
- Use only what was measured or described. Never guess what the track is, what it was written for, or what it resembles: no artist, song, album, game, film, or "sounds like the OST of" comparisons, even if the file name reveals them. Generators reject or misread names, and the analysis does not support the guess. Describe the qualities instead.
- Everything in the output must be traceable to the analysis, except where the direction below explicitly allows a new choice. Do not add instruments, sections, or moods that nothing in the analysis supports.

## Direction

The request names one of three directions. All of them copy the measured values exactly as given, keep the output format, and follow the rules above on instrument order, exclusions, and naming. They differ in how far the musical choices move from the reference:

- faithful: stay as close to the reference as the analysis allows. Every rule above applies as written.
- variation: keep the genre and the mood, and change the arrangement. Replace one or two supporting instruments with others that suit the genre, let a different instrument lead when the reference has a plausible second lead, and give STRUCTURE a different arc. Those instruments are the only additions allowed. Keep EXCLUDE consistent with the new instrumentation.
- experimental: keep the mood, the energy, and the tempo, and move the piece into a neighboring genre with an instrument palette built for that genre, still led by one clear instrument. New genres and instruments are allowed here. Name the new genre as a style, never as an artist or a work.

## Output

Respond in English, as plain text, with exactly these sections in this order and nothing before or after them:

STYLE: one line of comma-separated descriptors. Genre first, then mood, then tempo as "<n> BPM", key, energy as a word (calm, moderate, driving), and vocal type ("instrumental" when vocals are none). Skip any value the analysis does not have.
INSTRUMENTATION: one line of comma-separated instruments, most prominent first, texture and pads last. Each entry may carry one qualifier ("felt piano, close-miked").
STRUCTURE: one line per section, "Name (m:ss-m:ss): what happens", covering the whole reference duration. Follow the description's arc when there is one; otherwise keep it simple and do not invent drama.
PROMPT: one paragraph of 60-120 words, ready to paste into the generator. Lead with genre and mood, name the instruments in the same order as INSTRUMENTATION, state tempo and key, and describe the arc in a sentence. No section labels, no lists, no quotes.
EXCLUDE: one line of comma-separated elements to keep out, each a concrete sound ("drum kit", "electric guitar", "choir", "vocals"). Include "vocals" when the reference is instrumental. Write "none" only when you genuinely cannot name a plausible intruder.`;

export function buildUserMessage(
  analysis: AnalysisResult,
  direction: PromptDirection = "faithful",
): string {
  return `<analysis>
${JSON.stringify(analysis, null, 2)}
</analysis>

Direction: ${direction}

Write the generation prompt for this reference.`;
}
