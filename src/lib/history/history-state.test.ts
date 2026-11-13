import { describe, expect, it } from "vitest";
import {
  initialPromptStreamState,
  type PromptStreamState,
} from "@/lib/synthesis/stream-state";
import { sampleEntry } from "@/test/helpers";
import {
  applyPendingOp,
  type HistoryItem,
  historyReducer,
  type HistoryState,
  initialHistoryState,
  isSavableResult,
  neighborAfterRemove,
} from "./history-state";

const at = (hour: string) => `2026-10-23T${hour}:00:00.000Z`;

function ready(items: HistoryItem[]): HistoryState {
  return { status: "ready", items, notice: null };
}

describe("historyReducer + applyPendingOp", () => {
  it("shows a pending save at the top, then settles it as saved", () => {
    const old = {
      ...sampleEntry({ createdAt: at("01") }),
      sync: "saved" as const,
    };
    const draft = sampleEntry({ createdAt: at("02") });

    const optimistic = applyPendingOp([old], { type: "save", entry: draft });
    expect(optimistic.map((i) => [i.id, i.sync])).toEqual([
      [draft.id, "saving"],
      [old.id, "saved"],
    ]);

    const confirmed = historyReducer(ready([old]), {
      type: "saved",
      entry: draft,
    });
    expect(confirmed.items[0]).toMatchObject({ id: draft.id, sync: "saved" });
  });

  it("keeps a failed save locally so the prompt is not lost, and retries in place", () => {
    const draft = sampleEntry();
    const failed = historyReducer(ready([]), {
      type: "saveFailed",
      entry: draft,
    });
    expect(failed.items).toMatchObject([{ id: draft.id, sync: "failed" }]);

    const retrying = applyPendingOp(failed.items, {
      type: "save",
      entry: draft,
    });
    expect(retrying).toHaveLength(1);
    expect(retrying[0]?.sync).toBe("saving");
  });

  it("hides a pending delete; a failed delete leaves the base list intact", () => {
    const item = { ...sampleEntry(), sync: "saved" as const };
    expect(applyPendingOp([item], { type: "delete", id: item.id })).toEqual([]);

    // useOptimistic이 낙관적 층을 버리면 기준 상태가 그대로 보인다 = 항목이 돌아온다.
    const after = historyReducer(ready([item]), {
      type: "deleteFailed",
      message: "삭제하지 못했습니다.",
    });
    expect(after.items).toEqual([item]);
    expect(after.notice).toBe("삭제하지 못했습니다.");
  });

  it("merges the initial load with entries saved before it arrived", () => {
    const local = {
      ...sampleEntry({ createdAt: at("03") }),
      sync: "failed" as const,
    };
    const fromServer = sampleEntry({ createdAt: at("02") });
    const state = historyReducer(
      { ...initialHistoryState, items: [local] },
      { type: "loaded", entries: [fromServer] },
    );

    expect(state.status).toBe("ready");
    expect(state.items.map((i) => [i.id, i.sync])).toEqual([
      [local.id, "failed"],
      [fromServer.id, "saved"],
    ]);
  });
});

describe("isSavableResult", () => {
  const done = (patch: Partial<PromptStreamState>): PromptStreamState => ({
    ...initialPromptStreamState,
    status: "done",
    text: "STYLE: ambient",
    stopReason: "end_turn",
    ...patch,
  });

  it("saves finished results, including ones cut at the length limit", () => {
    expect(isSavableResult(done({}))).toBe(true);
    expect(isSavableResult(done({ stopReason: "max_tokens" }))).toBe(true);
  });

  it("skips cancelled, failed, refused and empty results", () => {
    expect(isSavableResult(done({ status: "cancelled" }))).toBe(false);
    expect(isSavableResult(done({ status: "error" }))).toBe(false);
    expect(isSavableResult(done({ stopReason: "refusal" }))).toBe(false);
    expect(isSavableResult(done({ text: "  " }))).toBe(false);
  });
});

describe("neighborAfterRemove", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("moves to the row below, or above when the last row goes", () => {
    expect(neighborAfterRemove(rows, "a")).toBe("b");
    expect(neighborAfterRemove(rows, "b")).toBe("c");
    expect(neighborAfterRemove(rows, "c")).toBe("b");
  });

  it("returns null when the list empties or the id is unknown", () => {
    expect(neighborAfterRemove([{ id: "a" }], "a")).toBeNull();
    expect(neighborAfterRemove(rows, "x")).toBeNull();
  });
});
