import { z } from "zod";
import { AnalysisResultSchema } from "@/lib/analysis/types";
import { PromptDirectionSchema } from "@/lib/synthesis/directions";

/** 소유자 한 명이 가질 수 있는 항목 수. 넘으면 오래된 것부터 버린다. */
export const MAX_HISTORY_ENTRIES = 100;

/** 저장 요청 바디 한도(문자 수). 정상적인 생성 결과는 수 KB라 넉넉하다. */
export const MAX_ENTRY_CHARS = 200_000;

/** 익명 소유자 id. 파일 경로·저장소 키에 들어가므로 형식을 엄격히 본다. */
export const OwnerIdSchema = z.uuid();

/** 클라이언트가 만든다 — 낙관적으로 그린 항목과 서버 응답을 같은 id로 맞추고, 재시도를 멱등하게 하려고. */
export const EntryIdSchema = z.uuid();

/** 클라이언트가 보내는 부분. id는 URL로, createdAt은 서버가 붙인다. */
export const HistoryEntryBodySchema = z.object({
  analysis: AnalysisResultSchema,
  prompt: z.string().min(1),
  synthesizer: z.string().min(1),
  model: z.string().nullable(),
  stopReason: z.string().nullable(),
  /** 방향을 나누기 전에 저장된 항목에는 없다. */
  direction: PromptDirectionSchema.optional(),
});

export const HistoryEntrySchema = HistoryEntryBodySchema.extend({
  id: EntryIdSchema,
  createdAt: z.iso.datetime(),
});

export type HistoryEntryBody = z.infer<typeof HistoryEntryBodySchema>;
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/**
 * 히스토리 저장소 어댑터. 계정이 없으므로 소유자는 브라우저 쿠키의 익명 id다.
 * 배포용 저장소(Redis·Postgres 등)는 이 인터페이스 하나만 구현해서 `registry.ts`에 등록한다.
 */
export interface HistoryStore {
  readonly id: string;
  /** 최신순. */
  list(ownerId: string): Promise<HistoryEntry[]>;
  /** 같은 id가 이미 있으면 덮어쓰지 않고 처음 저장된 것을 돌려준다 (재시도 안전). */
  put(ownerId: string, entry: HistoryEntry): Promise<HistoryEntry>;
  /** 없는 id여도 성공한다. */
  remove(ownerId: string, id: string): Promise<void>;
}
