import { z } from "zod";

/**
 * 한 분석에서 동시에 뽑는 프롬프트의 방향. 원곡에서 벗어나는 정도 순서다.
 * 각 방향이 무엇을 바꿔도 되는지는 시스템 프롬프트(`build-prompt.ts`)가 정한다.
 */
export const PROMPT_DIRECTIONS = [
  "faithful",
  "variation",
  "experimental",
] as const;

export const PromptDirectionSchema = z.enum(PROMPT_DIRECTIONS);
export type PromptDirection = z.infer<typeof PromptDirectionSchema>;

export const DIRECTION_LABELS: Record<
  PromptDirection,
  { name: string; hint: string }
> = {
  faithful: { name: "충실", hint: "원곡의 장르·악기·구성을 그대로" },
  variation: { name: "변주", hint: "장르·무드는 지키고 편곡을 바꿔서" },
  experimental: { name: "실험", hint: "무드만 지키고 장르·악기를 바꿔서" },
};
