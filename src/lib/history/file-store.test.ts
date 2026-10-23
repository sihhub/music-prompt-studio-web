import { readdir, rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sampleEntry, tempHistoryDir } from "@/test/helpers";
import { createFileHistoryStore } from "./file-store";

const owner = crypto.randomUUID();

describe("createFileHistoryStore", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await tempHistoryDir();
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("lists newest first and keeps owners apart", async () => {
    const store = createFileHistoryStore({ dir });
    const older = sampleEntry({ createdAt: "2026-10-23T01:00:00.000Z" });
    const newer = sampleEntry({ createdAt: "2026-10-23T02:00:00.000Z" });
    await store.put(owner, older);
    await store.put(owner, newer);

    expect((await store.list(owner)).map((e) => e.id)).toEqual([
      newer.id,
      older.id,
    ]);
    expect(await store.list(crypto.randomUUID())).toEqual([]);
  });

  it("returns the first saved entry when the same id is put again", async () => {
    const store = createFileHistoryStore({ dir });
    const entry = sampleEntry();
    await store.put(owner, entry);
    const again = await store.put(owner, { ...entry, prompt: "changed" });

    expect(again.prompt).toBe(entry.prompt);
    expect(await store.list(owner)).toHaveLength(1);
  });

  it("does not lose writes that overlap", async () => {
    const store = createFileHistoryStore({ dir });
    const entries = Array.from({ length: 20 }, () => sampleEntry());
    const doomed = entries[0]!;

    await Promise.all([
      ...entries.map((e) => store.put(owner, e)),
      store.remove(owner, doomed.id),
    ]);

    const ids = (await store.list(owner)).map((e) => e.id);
    expect(ids).toHaveLength(19);
    expect(ids).not.toContain(doomed.id);
  });

  it("drops the oldest entries past the cap", async () => {
    const store = createFileHistoryStore({ dir, maxEntries: 2 });
    for (const hour of ["01", "02", "03"]) {
      await store.put(
        owner,
        sampleEntry({ createdAt: `2026-10-23T${hour}:00:00.000Z` }),
      );
    }
    const list = await store.list(owner);
    expect(list.map((e) => e.createdAt.slice(11, 13))).toEqual(["03", "02"]);
  });

  it("treats removing a missing id as success", async () => {
    const store = createFileHistoryStore({ dir });
    await expect(
      store.remove(owner, crypto.randomUUID()),
    ).resolves.toBeUndefined();
  });

  it("refuses owner ids that could escape the directory", async () => {
    const store = createFileHistoryStore({ dir });
    await expect(store.put("../evil", sampleEntry())).rejects.toThrow();
    await expect(store.list("../evil")).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});
