import { describe, expect, it } from "vitest";
import {
  createCyaniteAnalyzer,
  formatKey,
  humanizeLabel,
  normalize,
} from "./cyanite-analyzer";
import { AnalysisError, AnalysisResultSchema } from "./types";

/** 2026-10-24 실제 계정의 V7 결과를 줄인 것 — 매핑 테스트의 기준. */
const finishedResult = {
  bpmPrediction: { value: 136, confidence: 0.6497 },
  keyPrediction: { value: "eMinor", confidence: 0.5019 },
  arousal: 0.7009,
  energyLevel: "high",
  advancedGenre: { soundtrack: 0.8, rock: 0.6, ambient: 0.3 },
  advancedGenreTags: ["soundtrack", "rock", "ambient"],
  advancedSubgenreTags: ["psychedelicProgressiveRock"],
  mood: { energetic: 0.9, aggressive: 0.7, epic: 0.65 },
  moodTags: ["energetic", "aggressive", "epic"],
  moodAdvancedTags: ["heroic", "intense"],
  advancedInstrumentPresenceExtended: {
    percussion: "throughout",
    brass: "frequently",
    drumKit: "partially",
    strings: "frequently",
    taiko: "partially",
    piano: "absent",
  },
  advancedInstrumentTagsExtended: [
    "percussion",
    "brass",
    "drumKit",
    "strings",
    "taiko",
  ],
  voicePresenceProfile: "low",
  predominantVoiceGender: "female",
  transformerCaption: "fast, action music with a sense of urgency and tension.",
  freeGenreTags: "sound design, video game music",
  characterTags: ["epic", "heroic", "powerful"],
  movementTags: ["running", "driving"],
  timeSignature: "4/4",
};

const DEFAULTS: Record<string, object> = {
  uploadRequest: {
    fileUploadRequest: { id: "upload-1", uploadUrl: "https://upload.test/put" },
  },
  createTrack: {
    libraryTrackCreate: {
      __typename: "LibraryTrackCreateSuccess",
      createdLibraryTrack: { id: "track-1" },
      enqueueResult: { __typename: "LibraryTrackEnqueueSuccess" },
    },
  },
  deleteTracks: {
    libraryTracksDelete: { __typename: "LibraryTracksDeleteSuccess" },
  },
};

/**
 * GraphQL 호출 순서를 흉내 낸다. 쿼리 문자열의 operation 이름으로 분기하고,
 * 상태 조회는 주어진 순서대로 하나씩 돌려줘 폴링을 재현한다.
 */
function fakeCyanite(
  states: object[],
  overrides: Partial<Record<string, object>> = {},
) {
  const calls: { op: string; variables?: Record<string, unknown> }[] = [];
  let stateIndex = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT") {
      calls.push({ op: "PUT " + url });
      return new Response(null, { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const op = body.query.includes("fileUploadRequest")
      ? "uploadRequest"
      : body.query.includes("libraryTrackCreate")
        ? "createTrack"
        : body.query.includes("libraryTracksDelete")
          ? "deleteTracks"
          : "trackState";
    calls.push({ op, variables: body.variables });

    // 상태 조회만 호출될 때 순서를 진행시킨다 — 객체 리터럴로 쓰면 다른 호출에서도 인덱스가 움직인다.
    const data =
      overrides[op] ??
      (op === "trackState"
        ? {
            libraryTrack: {
              __typename: "LibraryTrack",
              audioAnalysisV7:
                states[Math.min(stateIndex++, states.length - 1)],
            },
          }
        : DEFAULTS[op]);
    return Response.json({ data });
  };
  return { fetchImpl, calls };
}

const file = () =>
  new File([new Uint8Array(32)], "ref.mp3", { type: "audio/mpeg" });

describe("createCyaniteAnalyzer", () => {
  it("uploads, creates a track, polls until finished, normalizes, then deletes the track", async () => {
    const { fetchImpl, calls } = fakeCyanite([
      { __typename: "AudioAnalysisV7Enqueued" },
      { __typename: "AudioAnalysisV7Processing" },
      { __typename: "AudioAnalysisV7Finished", result: finishedResult },
    ]);
    const analyzer = createCyaniteAnalyzer({
      accessToken: "t",
      fetch: fetchImpl,
      pollIntervalMs: 0,
    });

    const analysis = await analyzer.analyze(file());

    expect(AnalysisResultSchema.safeParse(analysis).success).toBe(true);
    expect(analysis.bpm).toBe(136);
    expect(analysis.key).toBe("E minor");
    expect(calls.map((c) => c.op)).toEqual([
      "uploadRequest",
      "PUT https://upload.test/put",
      "createTrack",
      "trackState",
      "trackState",
      "trackState",
      "deleteTracks",
    ]);
    expect(calls.at(-1)?.variables).toEqual({
      input: { libraryTrackIds: ["track-1"] },
    });
    expect(calls[2]?.variables).toEqual({
      input: { uploadId: "upload-1", title: "ref.mp3" },
    });
  });

  it("maps the monthly analysis limit to a 429 the user can act on, and cleans up the track", async () => {
    const { fetchImpl, calls } = fakeCyanite([], {
      createTrack: {
        libraryTrackCreate: {
          __typename: "LibraryTrackCreateSuccess",
          createdLibraryTrack: { id: "track-1" },
          enqueueResult: {
            __typename: "LibraryTrackEnqueueError",
            code: "limitExceeded",
            message: "limit",
          },
        },
      },
    });
    const analyzer = createCyaniteAnalyzer({
      accessToken: "t",
      fetch: fetchImpl,
    });

    await expect(analyzer.analyze(file())).rejects.toMatchObject({
      name: "AnalysisError",
      status: 429,
      message: expect.stringContaining("한도"),
    });
    expect(calls.map((c) => c.op)).toContain("deleteTracks");
  });

  it("surfaces a failed analysis with the vendor message", async () => {
    const { fetchImpl } = fakeCyanite([
      {
        __typename: "AudioAnalysisV7Failed",
        error: { message: "audio too short" },
      },
    ]);
    const analyzer = createCyaniteAnalyzer({
      accessToken: "t",
      fetch: fetchImpl,
    });

    await expect(analyzer.analyze(file())).rejects.toThrow("audio too short");
  });

  it("gives up with a 504 when the analysis does not finish in time, and still deletes", async () => {
    const { fetchImpl, calls } = fakeCyanite([
      { __typename: "AudioAnalysisV7Processing" },
    ]);
    const analyzer = createCyaniteAnalyzer({
      accessToken: "t",
      fetch: fetchImpl,
      pollIntervalMs: 0,
      timeoutMs: 0,
    });

    await expect(analyzer.analyze(file())).rejects.toMatchObject({
      status: 504,
    });
    expect(calls.at(-1)?.op).toBe("deleteTracks");
  });

  it("rejects before any network call when the token is missing", async () => {
    const { fetchImpl, calls } = fakeCyanite([]);
    const analyzer = createCyaniteAnalyzer({
      accessToken: "",
      fetch: fetchImpl,
    });

    await expect(analyzer.analyze(file())).rejects.toBeInstanceOf(
      AnalysisError,
    );
    expect(calls).toHaveLength(0);
  });

  it("only accepts mp3, which is all the Cyanite API takes", () => {
    expect(
      createCyaniteAnalyzer({ accessToken: "t" }).acceptedExtensions,
    ).toEqual(["mp3"]);
  });
});

describe("normalize", () => {
  const analysis = normalize(finishedResult, "ref.mp3");

  it("orders instruments by segment presence, dropping nothing the vendor tagged", () => {
    expect(analysis.instruments.map((t) => t.label)).toEqual([
      "percussion",
      "brass",
      "strings",
      "drum kit",
      "taiko",
    ]);
    expect(analysis.instruments[0]?.score).toBe(1);
    expect(analysis.instruments.at(-1)?.score).toBe(0.5);
  });

  it("attaches vendor scores to genre and mood tags and sorts by them", () => {
    expect(analysis.genres).toEqual([
      { label: "soundtrack", score: 0.8 },
      { label: "rock", score: 0.6 },
      { label: "ambient", score: 0.3 },
    ]);
    expect(analysis.moods[0]).toEqual({ label: "energetic", score: 0.9 });
  });

  it("derives energy from arousal and vocals from presence plus gender", () => {
    expect(analysis.energy).toBe(0.85);
    expect(analysis.vocals).toBe("female");
    expect(
      normalize({ ...finishedResult, voicePresenceProfile: "none" }, "x.mp3")
        .vocals,
    ).toBe("none");
    expect(
      normalize({ ...finishedResult, predominantVoiceGender: "none" }, "x.mp3")
        .vocals,
    ).toBe("mixed");
  });

  it("folds caption, character, movement, free tags and confidences into the description", () => {
    expect(analysis.description).toContain("Fast, action music");
    expect(analysis.description).toContain(
      "Character: epic, heroic, powerful.",
    );
    expect(analysis.description).toContain(
      "Free-form tags: sound design, video game music.",
    );
    expect(analysis.description).toContain(
      "Measurement confidence: bpm 0.65, key 0.50.",
    );
  });

  it("leaves measured fields null when the vendor omitted them", () => {
    const sparse = normalize(
      {
        ...finishedResult,
        bpmPrediction: null,
        keyPrediction: null,
        arousal: null,
        energyLevel: "variable",
      },
      "x.mp3",
    );
    expect(sparse.bpm).toBeNull();
    expect(sparse.key).toBeNull();
    expect(sparse.energy).toBeNull();
  });
});

describe("label helpers", () => {
  it("formats keys", () => {
    expect(formatKey("fsMinor")).toBe("F# minor");
    expect(formatKey("dbMajor")).toBe("Db major");
    expect(formatKey("cMajor")).toBe("C major");
    expect(formatKey("nope")).toBeNull();
  });

  it("humanizes camelCase enums with musical overrides", () => {
    expect(humanizeLabel("drumKit")).toBe("drum kit");
    expect(humanizeLabel("rapHipHop")).toBe("rap / hip-hop");
    expect(humanizeLabel("frenchHorn")).toBe("French horn");
    expect(humanizeLabel("asianStrings")).toBe("asian strings");
  });
});
