import { describe, expect, it, vi } from "vitest";
import { getSynthesizer } from "./registry";

describe("getSynthesizer", () => {
  it("treats an empty SYNTHESIZER (copied from .env.example) as unset", () => {
    vi.stubEnv("SYNTHESIZER", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(getSynthesizer().id).toBe("mock");

    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    expect(getSynthesizer().id).toBe("claude");
  });

  it("honors an explicit SYNTHESIZER over the key", () => {
    vi.stubEnv("SYNTHESIZER", "mock");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    expect(getSynthesizer().id).toBe("mock");
  });
});
