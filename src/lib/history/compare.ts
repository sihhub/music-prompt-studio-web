import type { PromptSection } from "@/lib/synthesis/build-prompt";

/**
 * 쉼표로 나열하는 섹션. 이 섹션들은 문장 비교보다 "어느 쪽에만 있는 태그"가 중요하다 —
 * 제외 태그 하나, 악기 하나가 생성 결과를 바꾼다. 순서(= 믹스 우선순위)는 그대로 보여준다.
 */
export const TAG_SECTIONS: ReadonlySet<PromptSection> = new Set([
  "STYLE",
  "INSTRUMENTATION",
  "EXCLUDE",
]);

export function splitTags(text: string): string[] {
  return text
    .split(",")
    .map((tag) => tag.trim().replace(/\.$/, ""))
    .filter((tag) => tag !== "" && tag.toLowerCase() !== "none");
}

export interface TagCell {
  label: string;
  /** 반대쪽에도 있는 태그인지. 대소문자는 무시한다. */
  shared: boolean;
}

export function diffTags(a: string[], b: string[]): [TagCell[], TagCell[]] {
  const keys = (tags: string[]) => new Set(tags.map((t) => t.toLowerCase()));
  const inA = keys(a);
  const inB = keys(b);
  return [
    a.map((label) => ({ label, shared: inB.has(label.toLowerCase()) })),
    b.map((label) => ({ label, shared: inA.has(label.toLowerCase()) })),
  ];
}
