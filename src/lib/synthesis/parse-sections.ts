import { PROMPT_SECTIONS, type PromptSection } from "./build-prompt";

// 시스템 프롬프트가 plain text를 요구해도 모델이 "**STYLE:**"처럼 마크다운을 섞을 때가 있다.
const HEADER = new RegExp(
  `^[\\s*#_]*(${PROMPT_SECTIONS.join("|")})[\\s*_]*:[\\s*_]*(.*)$`,
  "i",
);

/**
 * 라벨 섹션 텍스트를 섹션별로 나눈다. 없는 섹션은 키가 빠진다 —
 * 출력이 잘렸거나 형식을 어긴 경우를 호출부가 구분할 수 있게.
 */
export function parsePromptSections(
  text: string,
): Partial<Record<PromptSection, string>> {
  const lines: Partial<Record<PromptSection, string[]>> = {};
  let current: PromptSection | null = null;

  for (const line of text.split(/\r?\n/)) {
    const match = HEADER.exec(line);
    if (match?.[1]) {
      current = match[1].toUpperCase() as PromptSection;
      lines[current] = [match[2] ?? ""];
    } else if (current) {
      lines[current]?.push(line);
    }
  }

  const sections: Partial<Record<PromptSection, string>> = {};
  for (const section of PROMPT_SECTIONS) {
    const body = lines[section]?.join("\n").trim();
    if (body !== undefined) sections[section] = body;
  }
  return sections;
}
