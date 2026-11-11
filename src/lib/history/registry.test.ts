import { describe, expect, it, vi } from "vitest";
import { getHistoryStore } from "./registry";

describe("getHistoryStore", () => {
  it("picks postgres when a database is connected, file otherwise", () => {
    vi.stubEnv("HISTORY_STORE", "");
    vi.stubEnv("DATABASE_URL", "");
    expect(getHistoryStore().id).toBe("file");

    vi.stubEnv("DATABASE_URL", "postgres://user:pass@db.example.test/app");
    expect(getHistoryStore().id).toBe("postgres");
  });

  it("honors an explicit HISTORY_STORE over the connection string", () => {
    vi.stubEnv("HISTORY_STORE", "file");
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@db.example.test/app");
    expect(getHistoryStore().id).toBe("file");
  });
});
