import path from "node:path";
import { createFileHistoryStore } from "./file-store";
import type { HistoryStore } from "./types";

/** HISTORY_STORE 환경변수로 고른다. 배포용 저장소는 Vercel 배포 때 여기에 한 줄 추가한다. */
const stores: Record<string, () => HistoryStore> = {
  file: () =>
    createFileHistoryStore({
      dir: process.env.HISTORY_DIR || path.join(process.cwd(), ".data/history"),
    }),
};

let cached: { key: string; store: HistoryStore } | undefined;

export function getHistoryStore(): HistoryStore {
  const id = process.env.HISTORY_STORE || "file";
  const create = stores[id];
  if (!create) {
    throw new Error(
      `Unknown HISTORY_STORE "${id}". Available: ${Object.keys(stores).join(", ")}`,
    );
  }
  // 파일 저장소는 쓰기 순서를 인스턴스 안에서 지키므로 요청마다 새로 만들면 안 된다.
  const key = `${id}:${process.env.HISTORY_DIR ?? ""}`;
  if (cached?.key !== key) cached = { key, store: create() };
  return cached.store;
}
