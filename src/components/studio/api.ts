import type { AnalysisResult } from "@/lib/analysis/types";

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
