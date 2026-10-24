import { z } from "zod";
import { sleep } from "@/lib/util";
import {
  AnalysisError,
  type AnalysisResult,
  type AudioAnalyzer,
  type Tag,
} from "./types";

/**
 * Cyanite (api.cyanite.ai, GraphQL). 흐름: 업로드 URL 요청 → PUT → 라이브러리 트랙 생성(자동으로 분석 큐에 들어감)
 * → 끝날 때까지 폴링 → 결과 정규화 → 트랙 삭제.
 *
 * 웹훅 대신 폴링인 이유: 서버리스 라우트 하나 안에서 끝내려고. 웹훅은 공개 URL과 별도 저장소가 필요하다.
 * 삭제하는 이유: 무료 계정 라이브러리가 30곡까지라, 남겨 두면 곧 `librarySizeLimitExceededError`가 난다.
 */

export const CYANITE_ENDPOINT = "https://api.cyanite.ai/graphql";

// 점수 객체의 필드 목록. 스키마의 enum과 같은 순서로 두고, 쿼리 문자열도 여기서 만든다.
const GENRE_LABELS = [
  "afro",
  "ambient",
  "arab",
  "asian",
  "blues",
  "childrenJingle",
  "classical",
  "electronicDance",
  "folkCountry",
  "funkSoul",
  "indian",
  "jazz",
  "latin",
  "metal",
  "pop",
  "rapHipHop",
  "reggae",
  "rnb",
  "rock",
  "singerSongwriters",
  "sound",
  "soundtrack",
  "spokenWord",
] as const;

const MOOD_LABELS = [
  "aggressive",
  "calm",
  "chilled",
  "dark",
  "energetic",
  "epic",
  "happy",
  "romantic",
  "sad",
  "scary",
  "sexy",
  "ethereal",
  "uplifting",
] as const;

const INSTRUMENT_LABELS = [
  "acousticGuitar",
  "bass",
  "bassGuitar",
  "electricGuitar",
  "percussion",
  "piano",
  "synth",
  "strings",
  "brass",
  "woodwinds",
  "tuba",
  "frenchHorn",
  "oboe",
  "mandolin",
  "cello",
  "marimba",
  "vibraphone",
  "electricPiano",
  "electricOrgan",
  "harp",
  "ukulele",
  "harpsichord",
  "churchOrgan",
  "doubleBass",
  "glockenspiel",
  "electronicDrums",
  "drumKit",
  "accordion",
  "violin",
  "flute",
  "sax",
  "trumpet",
  "celeste",
  "pizzicato",
  "banjo",
  "clarinet",
  "bells",
  "steelDrums",
  "bongoConga",
  "africanPercussion",
  "tabla",
  "sitar",
  "taiko",
  "asianFlute",
  "asianStrings",
  "luteOud",
] as const;

/** 구간 존재도 → 0..1. "absent"는 목록에서 뺀다. */
const PRESENCE_SCORE: Record<string, number> = {
  throughout: 1,
  frequently: 0.75,
  partially: 0.5,
};

const Score = z.number().nullable().optional();
const scoreObject = (labels: readonly string[]) =>
  z
    .object(Object.fromEntries(labels.map((l) => [l, Score])))
    .nullable()
    .optional();

const V7ResultSchema = z.object({
  bpmPrediction: z
    .object({ value: z.number(), confidence: z.number().nullable() })
    .nullable()
    .optional(),
  keyPrediction: z
    .object({ value: z.string(), confidence: z.number().nullable() })
    .nullable()
    .optional(),
  arousal: Score,
  energyLevel: z.string().nullable().optional(),
  advancedGenre: scoreObject(GENRE_LABELS),
  advancedGenreTags: z.array(z.string()).nullable().optional(),
  advancedSubgenreTags: z.array(z.string()).nullable().optional(),
  mood: scoreObject(MOOD_LABELS),
  moodTags: z.array(z.string()).nullable().optional(),
  moodAdvancedTags: z.array(z.string()).nullable().optional(),
  advancedInstrumentPresenceExtended: z
    .object(
      Object.fromEntries(
        INSTRUMENT_LABELS.map((l) => [l, z.string().nullable().optional()]),
      ),
    )
    .nullable()
    .optional(),
  advancedInstrumentTagsExtended: z.array(z.string()).nullable().optional(),
  voicePresenceProfile: z.string().nullable().optional(),
  predominantVoiceGender: z.string().nullable().optional(),
  transformerCaption: z.string().nullable().optional(),
  freeGenreTags: z.string().nullable().optional(),
  characterTags: z.array(z.string()).nullable().optional(),
  movementTags: z.array(z.string()).nullable().optional(),
  timeSignature: z.string().nullable().optional(),
});

const AnalysisStateSchema = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.literal("AudioAnalysisV7NotStarted") }),
  z.object({ __typename: z.literal("AudioAnalysisV7Enqueued") }),
  z.object({ __typename: z.literal("AudioAnalysisV7Processing") }),
  z.object({
    __typename: z.literal("AudioAnalysisV7Finished"),
    result: V7ResultSchema,
  }),
  z.object({
    __typename: z.literal("AudioAnalysisV7Failed"),
    error: z.object({ message: z.string() }),
  }),
  z.object({
    __typename: z.literal("AudioAnalysisV7NotAuthorized"),
    message: z.string().nullable().optional(),
  }),
]);

const UploadRequestSchema = z.object({
  fileUploadRequest: z.object({ id: z.string(), uploadUrl: z.string().url() }),
});

const EnqueueResultSchema = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.literal("LibraryTrackEnqueueSuccess") }),
  z.object({
    __typename: z.literal("LibraryTrackEnqueueError"),
    code: z.string(),
    message: z.string(),
  }),
]);

const CreateTrackSchema = z.object({
  libraryTrackCreate: z.discriminatedUnion("__typename", [
    z.object({
      __typename: z.literal("LibraryTrackCreateSuccess"),
      createdLibraryTrack: z.object({ id: z.string() }),
      enqueueResult: EnqueueResultSchema,
    }),
    z.object({
      __typename: z.literal("LibraryTrackCreateError"),
      code: z.string(),
      message: z.string(),
    }),
  ]),
});

const TrackStateSchema = z.object({
  libraryTrack: z.discriminatedUnion("__typename", [
    z.object({
      __typename: z.literal("LibraryTrack"),
      audioAnalysisV7: AnalysisStateSchema,
    }),
    z.object({ __typename: z.literal("LibraryTrackNotFoundError") }),
  ]),
});

const RESULT_FIELDS = `
  bpmPrediction { value confidence }
  keyPrediction { value confidence }
  arousal
  energyLevel
  advancedGenre { ${GENRE_LABELS.join(" ")} }
  advancedGenreTags
  advancedSubgenreTags
  mood { ${MOOD_LABELS.join(" ")} }
  moodTags
  moodAdvancedTags
  advancedInstrumentPresenceExtended { ${INSTRUMENT_LABELS.join(" ")} }
  advancedInstrumentTagsExtended
  voicePresenceProfile
  predominantVoiceGender
  transformerCaption
  freeGenreTags
  characterTags
  movementTags
  timeSignature
`;

const QUERIES = {
  uploadRequest: `mutation { fileUploadRequest { id uploadUrl } }`,
  createTrack: `mutation CreateTrack($input: LibraryTrackCreateInput!) {
    libraryTrackCreate(input: $input) {
      __typename
      ... on LibraryTrackCreateSuccess {
        createdLibraryTrack { id }
        enqueueResult {
          __typename
          ... on LibraryTrackEnqueueError { code message }
        }
      }
      ... on LibraryTrackCreateError { code message }
    }
  }`,
  trackState: `query TrackState($id: ID!) {
    libraryTrack(id: $id) {
      __typename
      ... on LibraryTrack {
        audioAnalysisV7 {
          __typename
          ... on AudioAnalysisV7Finished { result { ${RESULT_FIELDS} } }
          ... on AudioAnalysisV7Failed { error { message } }
          ... on AudioAnalysisV7NotAuthorized { message }
        }
      }
    }
  }`,
  deleteTracks: `mutation DeleteTracks($input: LibraryTracksDeleteInput!) {
    libraryTracksDelete(input: $input) { __typename }
  }`,
};

export type CyaniteOptions = {
  accessToken: string;
  fetch?: typeof fetch;
  endpoint?: string;
  pollIntervalMs?: number;
  /** 라우트의 maxDuration 아래여야 한다. 넘기면 트랙을 지우고 504로 알린다. */
  timeoutMs?: number;
  /** 분석 후 트랙을 Cyanite 라이브러리에 남긴다 (기본은 삭제). */
  keepTrack?: boolean;
};

export function createCyaniteAnalyzer(options: CyaniteOptions): AudioAnalyzer {
  const {
    accessToken,
    fetch: fetchImpl = globalThis.fetch,
    endpoint = CYANITE_ENDPOINT,
    pollIntervalMs = 2000,
    timeoutMs = 50_000,
    keepTrack = false,
  } = options;

  async function gql<T>(
    schema: z.ZodType<T>,
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new AnalysisError(
        "Cyanite 토큰이 거부됐습니다. 토큰을 확인하세요.",
      );
    }
    if (!res.ok) {
      throw new AnalysisError(`Cyanite 응답 오류 (${res.status}).`);
    }
    const body = (await res.json()) as {
      data?: unknown;
      errors?: { message: string }[];
    };
    if (body.errors?.length) {
      throw new AnalysisError(`Cyanite 오류: ${body.errors[0]!.message}`);
    }
    return schema.parse(body.data);
  }

  async function upload(file: File): Promise<string> {
    const { fileUploadRequest } = await gql(
      UploadRequestSchema,
      QUERIES.uploadRequest,
    );
    const put = await fetchImpl(fileUploadRequest.uploadUrl, {
      method: "PUT",
      headers: { "content-type": file.type || "audio/mpeg" },
      body: file,
    });
    if (!put.ok) {
      throw new AnalysisError(`Cyanite 업로드 실패 (${put.status}).`);
    }
    return fileUploadRequest.id;
  }

  async function createTrack(uploadId: string, title: string): Promise<string> {
    const { libraryTrackCreate } = await gql(
      CreateTrackSchema,
      QUERIES.createTrack,
      { input: { uploadId, title } },
    );
    if (libraryTrackCreate.__typename === "LibraryTrackCreateError") {
      throw createError(libraryTrackCreate.code, libraryTrackCreate.message);
    }
    const { enqueueResult, createdLibraryTrack } = libraryTrackCreate;
    if (enqueueResult.__typename === "LibraryTrackEnqueueError") {
      // 트랙은 만들어졌지만 분석은 안 들어갔다 — 지우지 않으면 라이브러리만 찬다.
      await deleteTrack(createdLibraryTrack.id);
      throw enqueueError(enqueueResult.code, enqueueResult.message);
    }
    return createdLibraryTrack.id;
  }

  async function waitForResult(
    trackId: string,
  ): Promise<z.infer<typeof V7ResultSchema>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const { libraryTrack } = await gql(TrackStateSchema, QUERIES.trackState, {
        id: trackId,
      });
      if (libraryTrack.__typename === "LibraryTrackNotFoundError") {
        throw new AnalysisError("Cyanite에서 업로드한 트랙을 찾지 못했습니다.");
      }
      const state = libraryTrack.audioAnalysisV7;
      switch (state.__typename) {
        case "AudioAnalysisV7Finished":
          return state.result;
        case "AudioAnalysisV7Failed":
          throw new AnalysisError(
            `Cyanite가 이 파일을 분석하지 못했습니다: ${state.error.message}`,
          );
        case "AudioAnalysisV7NotAuthorized":
          throw new AnalysisError(
            "이 Cyanite 계정은 V7 분석을 쓸 수 없습니다.",
          );
        default:
          break;
      }
      if (Date.now() >= deadline) {
        throw new AnalysisError(
          `Cyanite 분석이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다. 잠시 후 다시 시도하세요.`,
          504,
        );
      }
      await sleep(pollIntervalMs);
    }
  }

  async function deleteTrack(trackId: string): Promise<void> {
    try {
      await gql(z.unknown(), QUERIES.deleteTracks, {
        input: { libraryTrackIds: [trackId] },
      });
    } catch (err) {
      // 삭제 실패는 결과를 막지 않는다. 다음 업로드가 라이브러리 한도에 걸리면 그때 드러난다.
      console.warn("[cyanite] track cleanup failed", trackId, err);
    }
  }

  return {
    id: "cyanite",
    acceptedExtensions: ["mp3"],
    async analyze(file) {
      if (!accessToken) {
        throw new AnalysisError("CYANITE_ACCESS_TOKEN이 설정되지 않았습니다.");
      }
      const uploadId = await upload(file);
      const trackId = await createTrack(uploadId, file.name);
      try {
        const result = await waitForResult(trackId);
        return normalize(result, file.name);
      } finally {
        if (!keepTrack) await deleteTrack(trackId);
      }
    },
  };
}

function createError(code: string, message: string): AnalysisError {
  switch (code) {
    case "librarySizeLimitExceededError":
      return new AnalysisError(
        "Cyanite 라이브러리가 가득 찼습니다. 웹앱에서 트랙을 지운 뒤 다시 시도하세요.",
        429,
      );
    case "rateLimitExceeded":
      return new AnalysisError(
        "Cyanite 요청이 너무 잦습니다. 잠시 후 다시 시도하세요.",
        429,
      );
    default:
      return new AnalysisError(`Cyanite 트랙 생성 실패: ${message}`);
  }
}

function enqueueError(code: string, message: string): AnalysisError {
  switch (code) {
    case "limitExceeded":
      return new AnalysisError("이번 달 Cyanite 분석 한도를 다 썼습니다.", 429);
    case "rateLimitExceeded":
      return new AnalysisError(
        "Cyanite 요청이 너무 잦습니다. 잠시 후 다시 시도하세요.",
        429,
      );
    default:
      return new AnalysisError(`Cyanite 분석 요청 실패: ${message}`);
  }
}

/** "fsMinor" → "F# minor", "dbMajor" → "Db major" */
export function formatKey(value: string): string | null {
  const match = /^([a-g])([sb]?)(Minor|Major)$/.exec(value);
  if (!match) return null;
  const [, letter, accidental, mode] = match;
  return `${letter!.toUpperCase()}${accidental === "s" ? "#" : accidental === "b" ? "b" : ""} ${mode!.toLowerCase()}`;
}

const LABEL_OVERRIDES: Record<string, string> = {
  rnb: "R&B",
  rapHipHop: "rap / hip-hop",
  electronicDance: "electronic dance",
  folkCountry: "folk / country",
  funkSoul: "funk / soul",
  singerSongwriters: "singer-songwriter",
  childrenJingle: "children / jingle",
  spokenWord: "spoken word",
  sound: "sound design",
  bongoConga: "bongo / conga",
  luteOud: "lute / oud",
  frenchHorn: "French horn",
  celeste: "celesta",
};

/** 스키마 enum(camelCase) → 프롬프트에 그대로 들어갈 영어 라벨. */
export function humanizeLabel(value: string): string {
  return (
    LABEL_OVERRIDES[value] ??
    value.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
  );
}

type V7Result = z.infer<typeof V7ResultSchema>;

function scoredTags(
  tags: string[] | null | undefined,
  scores: Record<string, number | null | undefined> | null | undefined,
): Tag[] {
  return (tags ?? [])
    .filter((tag) => tag !== "ambiguous")
    .map((tag) => ({
      label: humanizeLabel(tag),
      score: clamp01(scores?.[tag] ?? 0.5),
    }))
    .sort((a, b) => b.score - a.score);
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, Number(n.toFixed(2))));
}

const ENERGY_LEVEL_SCORE: Record<string, number> = {
  low: 0.25,
  medium: 0.5,
  high: 0.85,
};

export function normalize(result: V7Result, fileName: string): AnalysisResult {
  const presence = result.advancedInstrumentPresenceExtended ?? {};
  const instruments: Tag[] = (result.advancedInstrumentTagsExtended ?? [])
    .map((tag) => ({
      label: humanizeLabel(tag),
      score: PRESENCE_SCORE[presence[tag] ?? ""] ?? 0.5,
    }))
    .sort((a, b) => b.score - a.score);

  const vocals = (() => {
    const profile = result.voicePresenceProfile;
    if (!profile) return null;
    if (profile === "none") return "none" as const;
    const gender = result.predominantVoiceGender;
    return gender === "female" || gender === "male"
      ? gender
      : ("mixed" as const);
  })();

  const energy =
    typeof result.arousal === "number"
      ? clamp01((result.arousal + 1) / 2)
      : (ENERGY_LEVEL_SCORE[result.energyLevel ?? ""] ?? null);

  return {
    analyzer: "cyanite",
    source: { fileName, durationSec: null },
    bpm: result.bpmPrediction?.value ?? null,
    key: result.keyPrediction ? formatKey(result.keyPrediction.value) : null,
    energy,
    vocals,
    genres: scoredTags(result.advancedGenreTags, result.advancedGenre),
    moods: scoredTags(result.moodTags, result.mood),
    instruments,
    description: describe(result),
  };
}

/** 태그로 안 담기는 것들을 한 문단으로 — 합성 프롬프트의 "원곡 독해" 층 재료. */
function describe(result: V7Result): string | null {
  const parts: string[] = [];
  const caption = result.transformerCaption?.trim();
  if (caption) parts.push(caption.charAt(0).toUpperCase() + caption.slice(1));

  const list = (label: string, values: string[] | null | undefined) => {
    if (values?.length) {
      parts.push(`${label}: ${values.map(humanizeLabel).join(", ")}.`);
    }
  };
  list("Character", result.characterTags);
  list("Movement", result.movementTags);
  list("Finer mood", result.moodAdvancedTags);
  list("Subgenre", result.advancedSubgenreTags);
  if (result.freeGenreTags)
    parts.push(`Free-form tags: ${result.freeGenreTags}.`);
  if (result.timeSignature)
    parts.push(`Time signature ${result.timeSignature}.`);

  const confidence = [
    result.bpmPrediction?.confidence != null &&
      `bpm ${result.bpmPrediction.confidence.toFixed(2)}`,
    result.keyPrediction?.confidence != null &&
      `key ${result.keyPrediction.confidence.toFixed(2)}`,
  ].filter(Boolean);
  if (confidence.length) {
    parts.push(`Measurement confidence: ${confidence.join(", ")}.`);
  }

  return parts.length ? parts.join(" ") : null;
}
