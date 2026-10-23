import {
  startTransition,
  useCallback,
  useEffect,
  useOptimistic,
  useReducer,
} from "react";
import {
  applyPendingOp,
  historyReducer,
  initialHistoryState,
} from "@/lib/history/history-state";
import type { HistoryEntry } from "@/lib/history/types";
import {
  deleteHistoryEntry,
  fetchHistory,
  putHistoryEntry,
  RequestError,
} from "./api";

export function useHistory() {
  const [state, dispatch] = useReducer(historyReducer, initialHistoryState);
  const [items, applyPending] = useOptimistic(state.items, applyPendingOp);

  useEffect(() => {
    const controller = new AbortController();
    fetchHistory(controller.signal).then(
      (entries) => dispatch({ type: "loaded", entries }),
      (err: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: "loadFailed",
          message: describe(err, "히스토리를 불러오지 못했습니다."),
        });
      },
    );
    return () => controller.abort();
  }, []);

  /** 실패한 항목을 다시 보낼 때도 같은 함수 — 같은 id라 서버에서 중복되지 않는다. */
  const save = useCallback(
    (entry: HistoryEntry) => {
      startTransition(async () => {
        applyPending({ type: "save", entry });
        try {
          const saved = await putHistoryEntry(entry);
          // await 뒤의 상태 갱신은 다시 transition으로 감싸야 낙관적 층과 같은 시점에 바뀐다.
          startTransition(() => dispatch({ type: "saved", entry: saved }));
        } catch {
          startTransition(() => dispatch({ type: "saveFailed", entry }));
        }
      });
    },
    [applyPending],
  );

  const remove = useCallback(
    (id: string) => {
      startTransition(async () => {
        applyPending({ type: "delete", id });
        try {
          await deleteHistoryEntry(id);
          startTransition(() => dispatch({ type: "deleted", id }));
        } catch (err) {
          startTransition(() =>
            dispatch({
              type: "deleteFailed",
              message: describe(err, "삭제하지 못했습니다."),
            }),
          );
        }
      });
    },
    [applyPending],
  );

  return { status: state.status, notice: state.notice, items, save, remove };
}

function describe(err: unknown, fallback: string): string {
  return err instanceof RequestError
    ? err.message
    : `${fallback} (네트워크 오류)`;
}
