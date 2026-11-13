"use client";

import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import type { AnalysisResult, Tag } from "@/lib/analysis/types";
import { type HistorySync, isSavableResult } from "@/lib/history/history-state";
import {
  DIRECTION_LABELS,
  PROMPT_DIRECTIONS,
  type PromptDirection,
} from "@/lib/synthesis/directions";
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
import { usePromptStreams } from "./use-prompt-streams";

type AnalysisState =
  | { status: "idle" }
  | { status: "loading"; fileName: string }
  | { status: "done"; analysis: AnalysisResult }
  | { status: "error"; message: string };

const NO_ENTRIES: Record<PromptDirection, string | null> = {
  faithful: null,
  variation: null,
  experimental: null,
};

export function Studio({
  acceptedExtensions,
}: {
  acceptedExtensions: readonly string[] | null;
}) {
  const [analysisState, setAnalysisState] = useState<AnalysisState>({
    status: "idle",
  });
  const analyzeRef = useRef<AbortController | null>(null);
  const { streams, start, cancel, cancelAll, reset } = usePromptStreams();
  const history = useHistory();
  const { save } = history;
  /** 지금 화면의 카드가 히스토리의 어느 항목인지 — 저장 상태를 카드에 보여주려고. */
  const [entryIds, setEntryIds] = useState(NO_ENTRIES);

  // 글자 조각이 올 때마다 Studio 전체가 다시 그려진다. 카드·패널을 memo로 감싸 자기 props가 바뀔 때만
  // 그리게 하려면 넘기는 콜백도 렌더마다 새로 만들면 안 된다.
  const generate = useCallback(
    (analysis: AnalysisResult, direction: PromptDirection) => {
      setEntryIds((ids) => ({ ...ids, [direction]: null }));
      void start(direction, analysis, {
        onDone: (result) => {
          if (!isSavableResult(result)) return;
          const id = crypto.randomUUID();
          setEntryIds((ids) => ({ ...ids, [direction]: id }));
          save({
            id,
            createdAt: new Date().toISOString(),
            analysis,
            prompt: result.text,
            synthesizer: result.synthesizer ?? "unknown",
            model: result.model,
            stopReason: result.stopReason,
            direction,
          });
        },
      });
    },
    [start, save],
  );

  async function handleFile(file: File) {
    analyzeRef.current?.abort();
    reset();
    setEntryIds(NO_ENTRIES);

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
      // 업로드 → 분석 → 합성을 한 번에 잇는다. 세 방향을 동시에 보내고, 다시 생성은 카드마다.
      for (const direction of PROMPT_DIRECTIONS) generate(analysis, direction);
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
  const regenerate = useCallback(
    (direction: PromptDirection) => {
      if (analysis) generate(analysis, direction);
    },
    [analysis, generate],
  );
  const regenerateAll = () => {
    for (const direction of PROMPT_DIRECTIONS) regenerate(direction);
  };
  const saveStatusOf = (direction: PromptDirection) =>
    history.items.find((item) => item.id === entryIds[direction])?.sync ?? null;
  const anyRunning = PROMPT_DIRECTIONS.some((direction) =>
    isStreamRunning(streams[direction].status),
  );

  return (
    <div className="flex flex-col gap-8">
      <Section step={1} title="레퍼런스 업로드">
        {/* 입력이 sr-only라 키보드 포커스 표시를 감싼 label에 그린다. */}
        <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-zinc-300 px-4 py-8 text-center transition-colors hover:border-zinc-500 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground dark:border-zinc-700 dark:hover:border-zinc-500">
          <span className="font-medium">오디오 파일 선택</span>
          <span className="text-sm text-muted">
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
        {/* 상태 영역은 내용이 바뀔 때 읽힌다 — 상태마다 새로 붙이지 않고 하나를 계속 둔다. */}
        <p
          role="status"
          className={
            analysisState.status === "idle" ||
            analysisState.status === "loading"
              ? "text-sm text-muted"
              : "sr-only"
          }
        >
          {analysisStatusText(analysisState)}
        </p>
        {analysisState.status === "error" && (
          <p className="text-sm text-red-600" role="alert">
            {analysisState.message}
          </p>
        )}
        {analysis && <AnalysisCard analysis={analysis} />}
      </Section>

      <Section
        step={3}
        title="생성 프롬프트"
        action={
          analysis && (
            // 카드 버튼처럼 중지 ↔ 다시 생성을 버튼 하나로 바꾼다. 버튼이 사라지면 키보드 포커스가 문서 처음으로 튄다.
            <button
              type="button"
              onClick={anyRunning ? cancelAll : regenerateAll}
              className="rounded-md border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              {anyRunning ? "모두 중지" : "모두 다시 생성"}
            </button>
          )
        }
      >
        <div className="grid gap-4 lg:grid-cols-3">
          {PROMPT_DIRECTIONS.map((direction) => (
            <PromptCard
              key={direction}
              direction={direction}
              state={streams[direction]}
              saveStatus={saveStatusOf(direction)}
              canRegenerate={analysis !== null}
              onCancel={cancel}
              onRegenerate={regenerate}
            />
          ))}
        </div>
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
  action,
  children,
}: {
  step: number;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 id={headingId} className="text-sm font-semibold text-muted">
          {step}. {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const AnalysisCard = memo(function AnalysisCard({
  analysis,
}: {
  analysis: AnalysisResult;
}) {
  const stats: [string, string | number | null][] = [
    ["BPM", analysis.bpm],
    ["Key", analysis.key],
    ["Energy", analysis.energy],
    ["Vocals", analysis.vocals],
  ];

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <dl lang="en" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-medium">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <TagRow label="Genre" tags={analysis.genres} />
      <TagRow label="Mood" tags={analysis.moods} />
      <TagRow label="Instruments" tags={analysis.instruments} />
      {analysis.description && (
        <p lang="en" className="text-sm text-zinc-600 dark:text-zinc-400">
          {analysis.description}
        </p>
      )}
      <p className="text-xs text-muted">
        {analysis.source.fileName} · analyzer: {analysis.analyzer}
      </p>
    </div>
  );
});

function TagRow({ label, tags }: { label: string; tags: Tag[] }) {
  if (tags.length === 0) return null;
  return (
    <div lang="en" className="flex flex-wrap items-center gap-2">
      <span className="w-24 text-xs text-muted">{label}</span>
      {tags.map((tag) => (
        <span
          key={tag.label}
          className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-sm dark:bg-zinc-800"
        >
          {tag.label}
          <span className="ml-1 text-xs text-zinc-600 dark:text-zinc-400">
            {Math.round(tag.score * 100)}
          </span>
        </span>
      ))}
    </div>
  );
}

function analysisStatusText(state: AnalysisState): string {
  switch (state.status) {
    case "idle":
      return "파일을 올리면 분석합니다.";
    case "loading":
      return `${state.fileName} 분석 중…`;
    case "done":
      return "분석을 마쳤습니다. 세 방향의 프롬프트를 생성합니다.";
    case "error":
      return ""; // 오류는 role="alert"가 따로 읽는다.
  }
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

/** 다른 방향의 글자가 올 때는 다시 그리지 않는다 — `state`는 방향마다 따로 바뀐다. */
const PromptCard = memo(function PromptCard({
  direction,
  state,
  saveStatus,
  canRegenerate,
  onCancel,
  onRegenerate,
}: {
  direction: PromptDirection;
  state: PromptStreamState;
  saveStatus: HistorySync | null;
  canRegenerate: boolean;
  onCancel: (direction: PromptDirection) => void;
  onRegenerate: (direction: PromptDirection) => void;
}) {
  const headingId = useId();
  const { name, hint } = DIRECTION_LABELS[direction];
  const running = isStreamRunning(state.status);
  const failed =
    state.status === "error" ||
    (state.status === "done" &&
      state.stopReason !== null &&
      state.stopReason in STOP_REASON_NOTICE);

  return (
    <article
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <header className="flex flex-col">
        <h3 id={headingId} className="font-medium">
          {name}
        </h3>
        <p className="text-xs text-muted">{hint}</p>
      </header>
      <div className="flex items-center justify-between gap-2">
        <p
          role="status"
          className={`text-sm ${failed ? "text-red-600" : "text-muted"}`}
        >
          {/* 세 카드의 상태가 함께 바뀌어서, 읽을 때 어느 카드인지 앞에 붙인다. */}
          <span className="sr-only">{name}: </span>
          {statusText(state)}
        </p>
        <div className="flex shrink-0 gap-1.5">
          {state.status === "done" && state.text && (
            <CopyButton label={name} text={state.text} />
          )}
          {(running || canRegenerate) && (
            // 중지 ↔ 다시 생성을 버튼 하나로 — 눌러서 바뀌어도 포커스가 그 자리에 남는다.
            <button
              type="button"
              onClick={() =>
                running ? onCancel(direction) : onRegenerate(direction)
              }
              className={
                running
                  ? "rounded-md border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  : "rounded-md border border-transparent bg-zinc-900 px-3 py-1 text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              }
            >
              <span className="sr-only">{name} </span>
              {running ? "중지" : "다시 생성"}
            </button>
          )}
        </div>
      </div>
      {(state.text || running) && (
        <pre
          lang="en"
          aria-busy={running}
          className="min-h-32 whitespace-pre-wrap break-words rounded-lg bg-zinc-50 p-3 font-mono text-sm leading-6 dark:bg-zinc-900"
        >
          {state.text}
          {running && (
            <span
              aria-hidden
              className="ml-0.5 inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-zinc-400 motion-reduce:animate-none"
            />
          )}
        </pre>
      )}
      {state.synthesizer && (
        <p className="text-xs text-muted">
          {state.model ?? state.synthesizer}
          {saveStatus && (
            <span className={saveStatus === "failed" ? "text-red-600" : ""}>
              {" · "}
              {SAVE_STATUS_TEXT[saveStatus]}
            </span>
          )}
        </p>
      )}
    </article>
  );
});

/** 고르기 = 생성기에 붙여넣기. 그래서 카드마다 복사가 "이걸로"다. */
function CopyButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => setCopied("done"),
            () => setCopied("failed"),
          )
        }
        className="rounded-md border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        <span className="sr-only">{label} 프롬프트 </span>
        {copied === "done"
          ? "복사됨"
          : copied === "failed"
            ? "복사 실패"
            : "복사"}
      </button>
      {/* 포커스가 있는 버튼의 글자가 바뀌는 것만으로는 화면 낭독기가 다시 읽지 않는다. */}
      <span role="status" className="sr-only">
        {copied === "done"
          ? `${label} 프롬프트를 복사했습니다.`
          : copied === "failed"
            ? "복사하지 못했습니다."
            : ""}
      </span>
    </>
  );
}
