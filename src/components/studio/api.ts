import type { AnalysisResult } from "@/lib/analysis/types";
import type { HistoryEntry, HistoryEntryBody } from "@/lib/history/types";

/** 서버가 { error } 로 돌려준 사용자용 메시지를 담는다. 네트워크 예외와 구분하려고 따로 둔다. */
export class RequestError extends Error {}

export async function readRequestError(res: Response): Promise<RequestError> {
  const body: unknown = await res.json().catch(() => null);
  const message =
    body && typeof body === "object" && "error" in body
      ? String(body.error)
      : `요청이 실패했습니다 (${res.status}).`;
  return new RequestError(message);
}

export async function analyzeFile(
  file: File,
  signal: AbortSignal,
): Promise<AnalysisResult> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/analyze", {
    method: "POST",
    body: form,
    signal,
  });
  if (!res.ok) throw await readRequestError(res);
  const { analysis } = (await res.json()) as { analysis: AnalysisResult };
  return analysis;
}

export async function fetchHistory(
  signal: AbortSignal,
): Promise<HistoryEntry[]> {
  const res = await fetch("/api/history", { signal });
  if (!res.ok) throw await readRequestError(res);
  const { entries } = (await res.json()) as { entries: HistoryEntry[] };
  return entries;
}

export async function putHistoryEntry({
  id,
  analysis,
  prompt,
  synthesizer,
  model,
  stopReason,
  direction,
}: HistoryEntry): Promise<HistoryEntry> {
  const body: HistoryEntryBody = {
    analysis,
    prompt,
    synthesizer,
    model,
    stopReason,
    direction,
  };
  const res = await fetch(`/api/history/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await readRequestError(res);
  const { entry } = (await res.json()) as { entry: HistoryEntry };
  return entry;
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  const res = await fetch(`/api/history/${id}`, { method: "DELETE" });
  if (!res.ok) throw await readRequestError(res);
}
