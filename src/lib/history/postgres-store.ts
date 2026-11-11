import {
  type HistoryEntry,
  HistoryEntrySchema,
  type HistoryStore,
  MAX_HISTORY_ENTRIES,
} from "./types";

/** 드라이버를 모르게 한다 — 배포는 Neon(HTTP), 테스트는 PGlite(프로세스 안 Postgres)를 이 모양으로 감싼다. */
export type SqlQuery = (
  text: string,
  params?: unknown[],
) => Promise<Record<string, unknown>[]>;

// 테이블 하나라 마이그레이션 도구 없이 첫 쿼리 전에 만든다. 드라이버가 한 번에 한 문장만 받는다.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS history_entries (
     owner_id uuid NOT NULL,
     id uuid NOT NULL,
     created_at timestamptz NOT NULL,
     entry jsonb NOT NULL,
     PRIMARY KEY (owner_id, id)
   )`,
  `CREATE INDEX IF NOT EXISTS history_entries_owner_created
     ON history_entries (owner_id, created_at DESC)`,
];

/**
 * 배포용 저장소. 서버리스 인스턴스가 여러 개라 파일 저장소처럼 프로세스 안에서 쓰기를 줄 세울 수 없다 —
 * 그래서 문장 하나하나가 원자적인 DB에 맡긴다.
 */
export function createPostgresHistoryStore(options: {
  query: SqlQuery;
  maxEntries?: number;
}): HistoryStore {
  const { query, maxEntries = MAX_HISTORY_ENTRIES } = options;
  let ready: Promise<void> | null = null;

  function ensureSchema(): Promise<void> {
    ready ??= (async () => {
      for (const statement of SCHEMA) await query(statement);
    })().catch((err: unknown) => {
      // 두 인스턴스가 동시에 처음 만들면 한쪽이 실패할 수 있다 — 다음 요청에서 다시 확인한다.
      ready = null;
      throw err;
    });
    return ready;
  }

  async function find(
    ownerId: string,
    id: string,
  ): Promise<HistoryEntry | undefined> {
    const rows = await query(
      `SELECT entry FROM history_entries WHERE owner_id = $1 AND id = $2`,
      [ownerId, id],
    );
    return rows[0] && HistoryEntrySchema.parse(rows[0].entry);
  }

  return {
    id: "postgres",

    async list(ownerId) {
      await ensureSchema();
      const rows = await query(
        `SELECT entry FROM history_entries
         WHERE owner_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [ownerId, maxEntries],
      );
      return rows.map((row) => HistoryEntrySchema.parse(row.entry));
    },

    async put(ownerId, entry) {
      await ensureSchema();
      const inserted = await query(
        `INSERT INTO history_entries (owner_id, id, created_at, entry)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (owner_id, id) DO NOTHING
         RETURNING id`,
        [ownerId, entry.id, entry.createdAt, JSON.stringify(entry)],
      );

      if (inserted.length === 0) {
        // 이미 있는 id — 처음 저장된 것을 돌려줘서 재시도가 덮어쓰지 않게 한다.
        // INSERT와 다른 문장이라 같은 id가 동시에 들어온 경우에도 커밋된 쪽이 보인다.
        const existing = await find(ownerId, entry.id);
        if (existing) return existing;
        throw new Error(`History entry ${entry.id} vanished after a conflict`);
      }

      await query(
        `DELETE FROM history_entries
         WHERE owner_id = $1 AND id NOT IN (
           SELECT id FROM history_entries
           WHERE owner_id = $1
           ORDER BY created_at DESC
           LIMIT $2
         )`,
        [ownerId, maxEntries],
      );
      return entry;
    },

    async remove(ownerId, id) {
      await ensureSchema();
      await query(
        `DELETE FROM history_entries WHERE owner_id = $1 AND id = $2`,
        [ownerId, id],
      );
    },
  };
}
