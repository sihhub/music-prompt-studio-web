import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  type HistoryEntry,
  HistoryEntrySchema,
  type HistoryStore,
  MAX_HISTORY_ENTRIES,
  OwnerIdSchema,
} from "./types";

/**
 * 로컬 개발용 저장소 — 소유자마다 JSON 파일 하나. Vercel 함수는 디스크에 남기지 못하므로
 * 배포에는 쓰지 않는다.
 */
export function createFileHistoryStore(options: {
  dir: string;
  maxEntries?: number;
}): HistoryStore {
  const { dir, maxEntries = MAX_HISTORY_ENTRIES } = options;
  const queues = new Map<string, Promise<unknown>>();

  // 읽고-고치고-쓰기가 겹치면 먼저 끝난 쪽 변경이 사라진다. 낙관적 UI는 저장·삭제를
  // 응답을 기다리지 않고 연달아 보내므로, 같은 소유자의 쓰기는 도착 순서대로 줄 세운다.
  function exclusive<T>(ownerId: string, task: () => Promise<T>): Promise<T> {
    const next = (queues.get(ownerId) ?? Promise.resolve())
      .catch(() => {})
      .then(task);
    queues.set(ownerId, next);
    const cleanup = () => {
      if (queues.get(ownerId) === next) queues.delete(ownerId);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  function fileOf(ownerId: string): string {
    // 라우트에서 이미 검증하지만, 경로에 들어가는 값이라 여기서도 막는다.
    if (!OwnerIdSchema.safeParse(ownerId).success) {
      throw new Error(`Invalid owner id: ${JSON.stringify(ownerId)}`);
    }
    return path.join(dir, `${ownerId}.json`);
  }

  async function read(file: string): Promise<HistoryEntry[]> {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return z.array(HistoryEntrySchema).parse(JSON.parse(raw));
  }

  async function write(file: string, entries: HistoryEntry[]): Promise<void> {
    await mkdir(dir, { recursive: true });
    // 쓰다 죽어도 반쯤 쓴 파일이 남지 않게 임시 파일에 쓰고 바꿔치기한다.
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(entries));
    await rename(tmp, file);
  }

  return {
    id: "file",

    async list(ownerId) {
      return read(fileOf(ownerId));
    },

    async put(ownerId, entry) {
      const file = fileOf(ownerId);
      return exclusive(ownerId, async () => {
        const entries = await read(file);
        const existing = entries.find((e) => e.id === entry.id);
        if (existing) return existing;
        await write(file, [entry, ...entries].slice(0, maxEntries));
        return entry;
      });
    },

    async remove(ownerId, id) {
      const file = fileOf(ownerId);
      await exclusive(ownerId, async () => {
        const entries = await read(file);
        const rest = entries.filter((e) => e.id !== id);
        if (rest.length !== entries.length) await write(file, rest);
      });
    },
  };
}
