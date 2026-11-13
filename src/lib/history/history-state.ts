import type { PromptStreamState } from "@/lib/synthesis/stream-state";
import type { HistoryEntry } from "./types";

/**
 * 클라이언트 히스토리 상태. 두 층으로 나눈다:
 * - 기준 상태(`historyReducer`): 서버가 확인한 항목 + 저장에 실패해 로컬에만 남은 항목
 * - 낙관적 층(`applyPendingOp`): 응답을 기다리는 저장·삭제. React `useOptimistic`이 요청이
 *   끝나면 이 층을 버리므로, 실패한 삭제는 기준 상태에 남아 있던 항목이 그대로 되돌아온다.
 */
export type HistorySync = "saved" | "saving" | "failed";
export type HistoryItem = HistoryEntry & { sync: HistorySync };

export interface HistoryState {
  status: "loading" | "ready" | "error";
  items: HistoryItem[];
  /** 목록 위에 띄울 오류. 저장 실패는 항목 자체에 표시하므로 여기 쓰지 않는다. */
  notice: string | null;
}

export const initialHistoryState: HistoryState = {
  status: "loading",
  items: [],
  notice: null,
};

export type HistoryAction =
  | { type: "loaded"; entries: HistoryEntry[] }
  | { type: "loadFailed"; message: string }
  | { type: "saved"; entry: HistoryEntry }
  | { type: "saveFailed"; entry: HistoryEntry }
  | { type: "deleted"; id: string }
  | { type: "deleteFailed"; message: string };

export function historyReducer(
  state: HistoryState,
  action: HistoryAction,
): HistoryState {
  switch (action.type) {
    case "loaded": {
      // 목록이 오기 전에 끝난 저장(또는 실패해서 로컬에만 있는 항목)을 덮어쓰지 않는다.
      const fromServer = new Set(action.entries.map((e) => e.id));
      const localOnly = state.items.filter((i) => !fromServer.has(i.id));
      const items = [
        ...action.entries.map((e) => ({ ...e, sync: "saved" as const })),
        ...localOnly,
      ];
      return { status: "ready", items: newestFirst(items), notice: null };
    }
    case "loadFailed":
      return { ...state, status: "error", notice: action.message };
    case "saved":
      return {
        ...state,
        items: upsert(state.items, { ...action.entry, sync: "saved" }),
        notice: null,
      };
    case "saveFailed":
      return {
        ...state,
        items: upsert(state.items, { ...action.entry, sync: "failed" }),
      };
    case "deleted":
      return {
        ...state,
        items: state.items.filter((i) => i.id !== action.id),
        notice: null,
      };
    case "deleteFailed":
      return { ...state, notice: action.message };
  }
}

export type PendingOp =
  { type: "save"; entry: HistoryEntry } | { type: "delete"; id: string };

export function applyPendingOp(
  items: HistoryItem[],
  op: PendingOp,
): HistoryItem[] {
  switch (op.type) {
    case "save":
      return upsert(items, { ...op.entry, sync: "saving" });
    case "delete":
      return items.filter((i) => i.id !== op.id);
  }
}

/** 항목을 지운 뒤 포커스를 둘 이웃 — 아래 항목, 없으면 위 항목, 목록이 비면 null. */
export function neighborAfterRemove(
  items: readonly { id: string }[],
  id: string,
): string | null {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) return null;
  return (items[index + 1] ?? items[index - 1])?.id ?? null;
}

/** 히스토리에 남길 만한 결과인지. 중지·오류로 끝난 것과 거절 응답은 남기지 않는다. */
export function isSavableResult(result: PromptStreamState): boolean {
  return (
    result.status === "done" &&
    result.stopReason !== "refusal" &&
    result.text.trim() !== ""
  );
}

function upsert(items: HistoryItem[], item: HistoryItem): HistoryItem[] {
  return newestFirst([item, ...items.filter((i) => i.id !== item.id)]);
}

function newestFirst(items: HistoryItem[]): HistoryItem[] {
  return items.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
