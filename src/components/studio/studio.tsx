"use client";

import { useRef, useState } from "react";
import type { AnalysisResult, Tag } from "@/lib/analysis/types";
import { type HistorySync, isSavableResult } from "@/lib/history/history-state";
import {
  isStreamRunning,
  type PromptStreamState,
} from "@/lib/synthesis/stream-state";
import {
  acceptAttribute,
  acceptLabel,
  MAX_UPLOAD_BYTES,
  validateUpload,
} from "@/lib/upload";
import { analyzeFile, RequestError } from "./api";
import { HistoryPanel } from "./history-panel";
import { useHistory } from "./use-history";
import { usePromptStream } from "./use-prompt-stream";

type AnalysisState =
  | { status: "idle" }
  | { status: "loading"; fileName: string }
  | { status: "done"; analysis: AnalysisResult }
  | { status: "error"; message: string };

export function Studio({
  acceptedExtensions,
}: {
  acceptedExtensions: readonly string[] | null;
}) {
  const [analysisState, setAnalysisState] = useState<AnalysisState>({
    status: "idle",
  });
  const analyzeRef = useRef<AbortController | null>(null);
  const prompt = usePromptStream();
  const history = useHistory();
  /** 지금 화면의 생성 결과가 히스토리의 어느 항목인지 — 저장 상태를 프롬프트 패널에 보여주려고. */
  const [currentEntryId, setCurrentEntryId] = useState<string | null>(null);

  function generate(analysis: AnalysisResult) {
    setCurrentEntryId(null);
    void prompt.start(analysis, {
      onDone: (result) => {
        if (!isSavableResult(result)) return;
        const id = crypto.randomUUID();
        setCurrentEntryId(id);
        history.save({
          id,
          createdAt: new Date().toISOString(),
          analysis,
          prompt: result.text,
          synthesizer: result.synthesizer ?? "unknown",
          model: result.model,
          stopReason: result.stopReason,
        });
      },
    });
  }

  async function handleFile(file: File) {
    analyzeRef.current?.abort();
    prompt.reset();
    setCurrentEntryId(null);

    const invalid = validateUpload(file, acceptedExtensions);
    if (invalid) {
      setAnalysisState({ status: "error", message: invalid });
      return;
    }

    const run = new AbortController();
    analyzeRef.current = run;
    setAnalysisState({ status: "loading", fileName: file.name });
    try {
      const analysis = await analyzeFile(file, run.signal);
      setAnalysisState({ status: "done", analysis });
      // 업로드 → 분석 → 합성을 한 번에 잇는다. 다시 생성은 버튼으로.
      generate(analysis);
    } catch (err) {
      if (run.signal.aborted) return;
      setAnalysisState({
        status: "error",
        message:
          err instanceof RequestError
            ? err.message
            : "네트워크 오류로 분석하지 못했습니다.",
      });
    }
  }

  const analysis =
    analysisState.status === "done" ? analysisState.analysis : null;
  const saveStatus =
    history.items.find((item) => item.id === currentEntryId)?.sync ?? null;

  return (
    <div className="flex flex-col gap-8">
      <Section step={1} title="레퍼런스 업로드">
        <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-zinc-300 px-4 py-8 text-center transition-colors hover:border-zinc-500 dark:border-zinc-700 dark:hover:border-zinc-500">
          <span className="font-medium">오디오 파일 선택</span>
          <span className="text-sm text-zinc-500">
            {acceptLabel(acceptedExtensions)} — {MAX_UPLOAD_BYTES / 1024 / 1024}
            MB 이하
          </span>
          <input
            type="file"
            accept={acceptAttribute(acceptedExtensions)}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              // 같은 파일을 다시 골라도 onChange가 오도록 비운다.
              e.target.value = "";
            }}
          />
        </label>
      </Section>

      <Section step={2} title="분석 결과">
        {analysisState.status === "idle" && (
          <p className="text-sm text-zinc-500">파일을 올리면 분석합니다.</p>
        )}
        {analysisState.status === "loading" && (
          <p className="text-sm text-zinc-500" role="status">
            {analysisState.fileName} 분석 중…
          </p>
        )}
        {analysisState.status === "error" && (
          <p className="text-sm text-red-600" role="alert">
            {analysisState.message}
          </p>
        )}
        {analysis && <AnalysisCard analysis={analysis} />}
      </Section>

      <Section step={3} title="생성 프롬프트">
        <PromptPanel
          state={prompt.state}
          saveStatus={saveStatus}
          canRegenerate={analysis !== null}
          onCancel={prompt.cancel}
          onRegenerate={() => analysis && generate(analysis)}
        />
      </Section>

      <Section step={4} title="히스토리">
        <HistoryPanel
          status={history.status}
          notice={history.notice}
          items={history.items}
          onRetry={history.save}
          onRemove={history.remove}
        />
      </Section>
    </div>
  );
}

function Section({
  step,
  title,
  children,
}: {
  step: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-zinc-500">
        {step}. {title}
      </h2>
      {children}
    </section>
  );
}

function AnalysisCard({ analysis }: { analysis: AnalysisResult }) {
  const stats: [string, string | number | null][] = [
    ["BPM", analysis.bpm],
    ["Key", analysis.key],
    ["Energy", analysis.energy],
    ["Vocals", analysis.vocals],
  ];

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-zinc-500">{label}</dt>
            <dd className="font-medium">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <TagRow label="Genre" tags={analysis.genres} />
      <TagRow label="Mood" tags={analysis.moods} />
      <TagRow label="Instruments" tags={analysis.instruments} />
      {analysis.description && (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {analysis.description}
        </p>
      )}
      <p className="text-xs text-zinc-400">
        {analysis.source.fileName} · analyzer: {analysis.analyzer}
      </p>
    </div>
  );
}

function TagRow({ label, tags }: { label: string; tags: Tag[] }) {
  if (tags.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-24 text-xs text-zinc-500">{label}</span>
      {tags.map((tag) => (
        <span
          key={tag.label}
          className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-sm dark:bg-zinc-800"
        >
          {tag.label}
          <span className="ml-1 text-xs text-zinc-400">
            {Math.round(tag.score * 100)}
          </span>
        </span>
      ))}
    </div>
  );
}

const STOP_REASON_NOTICE: Record<string, string> = {
  max_tokens: "출력이 길이 한도에서 잘렸습니다.",
  refusal: "모델이 이 요청을 거절했습니다.",
};

function statusText(state: PromptStreamState): string {
  switch (state.status) {
    case "idle":
      return "분석이 끝나면 자동으로 생성합니다.";
    case "connecting":
      return "연결 중…";
    case "thinking":
      return "모델이 분석 결과를 읽는 중…";
    case "streaming":
      return "작성 중…";
    case "done":
      return (
        (state.stopReason && STOP_REASON_NOTICE[state.stopReason]) ?? "완료"
      );
    case "error":
      return state.error ?? "오류가 발생했습니다.";
    case "cancelled":
      return "중지했습니다.";
  }
}

const SAVE_STATUS_TEXT: Record<HistorySync, string> = {
  saving: "히스토리에 저장 중…",
  saved: "히스토리에 저장됨",
  failed: "히스토리 저장 실패 — 아래 목록에서 다시 시도할 수 있습니다",
};

function PromptPanel({
  state,
  saveStatus,
  canRegenerate,
  onCancel,
  onRegenerate,
}: {
  state: PromptStreamState;
  saveStatus: HistorySync | null;
  canRegenerate: boolean;
  onCancel: () => void;
  onRegenerate: () => void;
}) {
  const running = isStreamRunning(state.status);
  const failed =
    state.status === "error" ||
    (state.status === "done" &&
      state.stopReason !== null &&
      state.stopReason in STOP_REASON_NOTICE);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p
          role="status"
          className={`text-sm ${failed ? "text-red-600" : "text-zinc-500"}`}
        >
          {statusText(state)}
        </p>
        {running ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            중지
          </button>
        ) : (
          canRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              className="rounded-md bg-zinc-900 px-3 py-1 text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              다시 생성
            </button>
          )
        )}
      </div>
      {(state.text || running) && (
        <pre
          aria-busy={running}
          className="min-h-32 whitespace-pre-wrap rounded-lg bg-zinc-50 p-4 font-mono text-sm leading-6 dark:bg-zinc-900"
        >
          {state.text}
          {running && (
            <span className="ml-0.5 inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-zinc-400" />
          )}
        </pre>
      )}
      {state.synthesizer && (
        <p className="text-xs text-zinc-400">
          synthesizer: {state.synthesizer}
          {state.model && ` · ${state.model}`}
          {saveStatus && (
            <span className={saveStatus === "failed" ? "text-red-600" : ""}>
              {" · "}
              {SAVE_STATUS_TEXT[saveStatus]}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
