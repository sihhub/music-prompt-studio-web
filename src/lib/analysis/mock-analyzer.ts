import { sleep, stableHash } from "@/lib/util";
import type { AnalysisResult, AudioAnalyzer, Tag } from "./types";

const GENRES = ["ambient", "cinematic", "lo-fi", "j-pop", "neo-classical"];
const MOODS = ["dreamy", "nostalgic", "warm", "melancholic", "hopeful"];
const INSTRUMENTS = ["celesta", "harp", "koto", "felt piano", "string pad"];
const KEYS = ["C major", "A minor", "D major", "F# minor", "Eb major"];
const VOCALS = ["none", "female", "male", "mixed"] as const;

/** 같은 파일이면 같은 결과 — 데모·테스트가 재현 가능해야 한다. */
function pickTags(pool: string[], seed: number, count: number): Tag[] {
  return Array.from({ length: count }, (_, i) => ({
    label: pool[(seed + i * 2) % pool.length]!,
    score: Number((0.9 - i * 0.15).toFixed(2)),
  }));
}

export function createMockAnalyzer(
  options: { latencyMs?: number } = {},
): AudioAnalyzer {
  const { latencyMs = 800 } = options;

  return {
    id: "mock",
    acceptedExtensions: null,
    async analyze(file): Promise<AnalysisResult> {
      await sleep(latencyMs);
      const seed = stableHash(`${file.name}:${file.size}`);

      return {
        analyzer: "mock",
        source: { fileName: file.name, durationSec: 120 + (seed % 120) },
        bpm: 70 + (seed % 60),
        key: KEYS[seed % KEYS.length]!,
        energy: Number(((seed % 70) / 100 + 0.2).toFixed(2)),
        vocals: VOCALS[seed % VOCALS.length]!,
        genres: pickTags(GENRES, seed, 2),
        moods: pickTags(MOODS, seed, 3),
        instruments: pickTags(INSTRUMENTS, seed, 3),
        description:
          "Mock analysis — sparse intro with music-box texture, builds into a warm string bed by the second chorus.",
      };
    },
  };
}
