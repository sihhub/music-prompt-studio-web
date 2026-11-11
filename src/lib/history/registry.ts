import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { createFileHistoryStore } from "./file-store";
import { createPostgresHistoryStore } from "./postgres-store";
import type { HistoryStore } from "./types";

const stores: Record<string, () => HistoryStore> = {
  file: () =>
    createFileHistoryStore({
      dir: process.env.HISTORY_DIR || path.join(process.cwd(), ".data/history"),
    }),
  postgres: () => {
    // Vercel에서 Neon을 연결하면 DATABASE_URL이 들어온다. HTTP 드라이버라 함수마다 연결을 붙잡지 않는다.
    const sql = neon(process.env.DATABASE_URL ?? "");
    return createPostgresHistoryStore({
      query: (text, params) => sql.query(text, params),
    });
  },
};

let cached: { key: string; store: HistoryStore } | undefined;

/**
 * HISTORY_STORE 미지정 시: DATABASE_URL이 있으면 postgres, 없으면 file.
 * `??`가 아니라 `||` — .env.example을 복사하면 빈 문자열로 들어온다.
 */
export function getHistoryStore(): HistoryStore {
  const id =
    process.env.HISTORY_STORE ||
    (process.env.DATABASE_URL ? "postgres" : "file");
  const create = stores[id];
  if (!create) {
    throw new Error(
      `Unknown HISTORY_STORE "${id}". Available: ${Object.keys(stores).join(", ")}`,
    );
  }
  // 파일 저장소는 쓰기 순서를, postgres는 스키마 준비 여부를 인스턴스에 들고 있어서 요청마다 새로 만들면 안 된다.
  const key = `${id}:${process.env.HISTORY_DIR ?? ""}:${process.env.DATABASE_URL ?? ""}`;
  if (cached?.key !== key) cached = { key, store: create() };
  return cached.store;
}
