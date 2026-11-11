import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleEntry } from "@/test/helpers";
import { createPostgresHistoryStore, type SqlQuery } from "./postgres-store";

// 네트워크 없이 진짜 SQL을 돌리려고 프로세스 안 Postgres(PGlite)를 쓴다. 테스트마다 소유자를 새로 만들어 서로 안 섞인다.
let db: PGlite;
let query: SqlQuery;

beforeAll(async () => {
  db = new PGlite();
  query = async (text, params) =>
    (await db.query(text, params)).rows as Record<string, unknown>[];
});
afterAll(() => db.close());

describe("createPostgresHistoryStore", () => {
  it("lists newest first and keeps owners apart", async () => {
    const store = createPostgresHistoryStore({ query });
    const owner = crypto.randomUUID();
    const older = sampleEntry({ createdAt: "2026-10-23T01:00:00.000Z" });
    const newer = sampleEntry({ createdAt: "2026-10-23T02:00:00.000Z" });
    await store.put(owner, older);
    await store.put(owner, newer);

    expect(await store.list(owner)).toEqual([newer, older]);
    expect(await store.list(crypto.randomUUID())).toEqual([]);
  });

  it("returns the first saved entry when the same id is put again", async () => {
    const store = createPostgresHistoryStore({ query });
    const owner = crypto.randomUUID();
    const entry = sampleEntry();
    await store.put(owner, entry);
    const again = await store.put(owner, { ...entry, prompt: "changed" });

    expect(again).toEqual(entry);
    expect(await store.list(owner)).toEqual([entry]);
  });

  it("does not lose writes that overlap", async () => {
    const store = createPostgresHistoryStore({ query });
    const owner = crypto.randomUUID();
    const entries = Array.from({ length: 20 }, () => sampleEntry());

    await Promise.all(entries.map((e) => store.put(owner, e)));

    expect(await store.list(owner)).toHaveLength(20);
  });

  it("drops the oldest entries past the cap", async () => {
    const store = createPostgresHistoryStore({ query, maxEntries: 2 });
    const owner = crypto.randomUUID();
    for (const hour of ["01", "02", "03"]) {
      await store.put(
        owner,
        sampleEntry({ createdAt: `2026-10-23T${hour}:00:00.000Z` }),
      );
    }
    const list = await store.list(owner);
    expect(list.map((e) => e.createdAt.slice(11, 13))).toEqual(["03", "02"]);
  });

  it("removes only the owner's entry and treats a missing id as success", async () => {
    const store = createPostgresHistoryStore({ query });
    const owner = crypto.randomUUID();
    const other = crypto.randomUUID();
    const entry = sampleEntry();
    await store.put(owner, entry);
    await store.put(other, entry);

    await store.remove(owner, entry.id);
    await expect(
      store.remove(owner, crypto.randomUUID()),
    ).resolves.toBeUndefined();

    expect(await store.list(owner)).toEqual([]);
    expect(await store.list(other)).toEqual([entry]);
  });

  it("retries schema setup after a failed first attempt", async () => {
    let failNext = true;
    const flaky: SqlQuery = async (text, params) => {
      if (failNext) {
        failNext = false;
        throw new Error("connection reset");
      }
      return query(text, params);
    };
    const store = createPostgresHistoryStore({ query: flaky });
    const owner = crypto.randomUUID();

    await expect(store.list(owner)).rejects.toThrow("connection reset");
    await expect(store.list(owner)).resolves.toEqual([]);
  });
});
