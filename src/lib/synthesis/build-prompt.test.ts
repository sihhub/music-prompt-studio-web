import { describe, expect, it } from "vitest";
import { sampleAnalysis } from "@/test/helpers";
import {
  buildUserMessage,
  PROMPT_SECTIONS,
  SYSTEM_PROMPT,
} from "./build-prompt";
import { PROMPT_DIRECTIONS } from "./directions";

describe("SYSTEM_PROMPT", () => {
  it("names every section once, in output order, in the Output block", () => {
    const output = SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf("## Output"));
    const positions = PROMPT_SECTIONS.map((s) => output.indexOf(`\n${s}:`));

    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    for (const section of PROMPT_SECTIONS) {
      expect(output.split(`\n${section}:`)).toHaveLength(2);
    }
  });

  it("carries the rules the generator is sensitive to", () => {
    // 악기 순서 = 믹스 비중, 제외 목록은 비우지 않음, 측정치 외 추정 금지.
    expect(SYSTEM_PROMPT).toMatch(
      /order of instruments is the order of prominence/i,
    );
    expect(SYSTEM_PROMPT).toMatch(/empty EXCLUDE is a missed opportunity/i);
    expect(SYSTEM_PROMPT).toMatch(/never guess what the track is/i);
    expect(SYSTEM_PROMPT).toMatch(/do not round/i);
  });

  it("defines every direction in one block before the Output block", () => {
    // 방향 규칙이 시스템 프롬프트에 다 있어야 동시에 나가는 세 요청이 같은 접두사를 쓴다.
    const block = SYSTEM_PROMPT.slice(
      SYSTEM_PROMPT.indexOf("## Direction"),
      SYSTEM_PROMPT.indexOf("## Output"),
    );
    for (const direction of PROMPT_DIRECTIONS) {
      expect(block).toContain(`\n- ${direction}:`);
    }
  });

  it("is ASCII-only so a cached prefix stays byte-stable across editors", () => {
    expect(/^[\x09\x0A\x20-\x7E]*$/.test(SYSTEM_PROMPT)).toBe(true);
  });
});

describe("buildUserMessage", () => {
  it("wraps the analysis as JSON so the model sees nulls as nulls", () => {
    const message = buildUserMessage({ ...sampleAnalysis, bpm: null });

    expect(message).toContain("<analysis>");
    expect(message).toContain('"bpm": null');
    expect(message).toContain('"fileName": "reference.mp3"');
  });

  it("names the direction, faithful by default", () => {
    expect(buildUserMessage(sampleAnalysis)).toContain("Direction: faithful");
    expect(buildUserMessage(sampleAnalysis, "experimental")).toContain(
      "Direction: experimental",
    );
  });
});
