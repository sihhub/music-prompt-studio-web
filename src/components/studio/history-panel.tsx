import { memo, useEffect, useId, useRef, useState } from "react";
import type { AnalysisResult } from "@/lib/analysis/types";
import { diffTags, splitTags, TAG_SECTIONS } from "@/lib/history/compare";
import {
  type HistoryItem,
  type HistoryState,
  neighborAfterRemove,
} from "@/lib/history/history-state";
import type { HistoryEntry } from "@/lib/history/types";
import {
  PROMPT_SECTIONS,
  type PromptSection,
} from "@/lib/synthesis/build-prompt";
import { DIRECTION_LABELS } from "@/lib/synthesis/directions";
import { parsePromptSections } from "@/lib/synthesis/parse-sections";

const MAX_SELECTED = 2;

const SELECTION_NOTICE = [
  "하나를 고르면 내용을, 두 개를 고르면 나란히 비교해서 보여줍니다.",
  "1개를 골랐습니다 — 아래에 내용을 보여줍니다. 하나 더 고르면 비교합니다.",
  "2개를 골랐습니다 — 아래에서 나란히 비교합니다. 다른 항목을 고르려면 하나를 해제하세요.",
];

/** 생성 중에는 글자 조각마다 부모가 다시 그려진다 — 목록·비교 화면은 항목이 바뀔 때만 그린다. */
export const HistoryPanel = memo(function HistoryPanel({
  status,
  notice,
  items,
  onRetry,
  onRemove,
}: {
  status: HistoryState["status"];
  notice: string | null;
  items: HistoryItem[];
  onRetry: (entry: HistoryEntry) => void;
  onRemove: (id: string) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const listRef = useRef<HTMLUListElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  // 삭제·다시 시도는 누른 버튼을 없앤다. 포커스가 문서 처음으로 튀지 않게 이웃 행(목록이 비면 안내 문구)으로 옮긴다.
  const focusAfterRef = useRef<string | null | undefined>(undefined);
  // 낙관적으로 지운 항목은 목록에서 빠지고, 삭제가 실패해 돌아오면 선택도 같이 돌아온다.
  const selected = items
    .filter((item) => selectedIds.includes(item.id))
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  useEffect(() => {
    const target = focusAfterRef.current;
    if (target === undefined) return;
    focusAfterRef.current = undefined;
    const row =
      target &&
      listRef.current?.querySelector<HTMLElement>(
        `[data-entry-id="${target}"]`,
      );
    (row || emptyRef.current)?.focus();
  }, [items]);

  function toggle(id: string) {
    setSelectedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  }

  function remove(id: string) {
    focusAfterRef.current = neighborAfterRemove(items, id);
    onRemove(id);
  }

  function retry(entry: HistoryEntry) {
    focusAfterRef.current = entry.id;
    onRetry(entry);
  }

  const selectionNotice =
    items.length > 0 ? (SELECTION_NOTICE[selected.length] ?? "") : "";

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <p className="text-sm text-red-600" role="alert">
          {notice}
        </p>
      )}
      {status === "loading" && (
        <p className="text-sm text-muted" role="status">
          불러오는 중…
        </p>
      )}
      {status !== "loading" && items.length === 0 && (
        <p ref={emptyRef} tabIndex={-1} className="text-sm text-muted">
          생성이 끝난 프롬프트가 여기에 쌓입니다.
        </p>
      )}

      {items.length > 0 && (
        <ul ref={listRef} className="flex flex-col gap-2">
          {items.map((item) => {
            const checked = selected.some((s) => s.id === item.id);
            return (
              <HistoryRow
                key={item.id}
                item={item}
                checked={checked}
                selectable={checked || selected.length < MAX_SELECTED}
                onToggle={toggle}
                onRetry={retry}
                onRemove={remove}
              />
            );
          })}
        </ul>
      )}

      {/* 고른 내용은 목록 아래에 열린다 — 목록이 길면 화면 밖이라, 고를 때마다 상태로 알린다. */}
      <p
        role="status"
        className={selectionNotice ? "text-sm text-muted" : "sr-only"}
      >
        {selectionNotice}
      </p>
      {selected.length === 1 && selected[0] && (
        <EntryView entry={selected[0]} />
      )}
      {selected.length === 2 && selected[0] && selected[1] && (
        <CompareView a={selected[0]} b={selected[1]} />
      )}
    </div>
  );
});

function HistoryRow({
  item,
  checked,
  selectable,
  onToggle,
  onRetry,
  onRemove,
}: {
  item: HistoryItem;
  checked: boolean;
  selectable: boolean;
  onToggle: (id: string) => void;
  onRetry: (entry: HistoryEntry) => void;
  onRemove: (id: string) => void;
}) {
  const labelId = useId();
  const retryId = useId();
  const removeId = useId();

  // 목록에 같은 "삭제"·"다시 시도"가 여럿이라, 버튼 이름에 어느 항목인지(labelId)를 붙인다.
  // 저장 중 표시는 점선 테두리로 한다 — 행을 흐리게 하면 보조 글자 대비가 2.3:1로 떨어진다.
  return (
    <li
      data-entry-id={item.id}
      tabIndex={-1}
      className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${
        checked ? "border-zinc-500" : "border-zinc-200 dark:border-zinc-800"
      } ${item.sync === "saving" ? "border-dashed" : ""}`}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-4 shrink-0"
          checked={checked}
          disabled={!selectable}
          onChange={() => onToggle(item.id)}
        />
        <span id={labelId} className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">
            {item.analysis.source.fileName}
          </span>
          <span className="text-xs text-muted">
            <EntryMeta entry={item} />
            {item.sync === "saving" && " · 저장 중…"}
            {item.sync === "failed" && (
              <span className="text-red-600"> · 저장 실패</span>
            )}
          </span>
        </span>
      </label>
      {item.sync === "failed" && (
        <button
          id={retryId}
          type="button"
          aria-labelledby={`${retryId} ${labelId}`}
          onClick={() => onRetry(item)}
          className="shrink-0 rounded-md border border-zinc-300 px-2.5 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          다시 시도
        </button>
      )}
      <button
        id={removeId}
        type="button"
        aria-labelledby={`${removeId} ${labelId}`}
        onClick={() => onRemove(item.id)}
        // 저장 응답 전에 지우면 PUT이 DELETE보다 늦게 도착해 항목이 되살아날 수 있다.
        disabled={item.sync === "saving"}
        className="shrink-0 rounded-md px-2.5 py-1 text-xs text-muted hover:bg-zinc-100 hover:text-red-600 disabled:opacity-40 dark:hover:bg-zinc-800"
      >
        삭제
      </button>
    </li>
  );
}

const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function EntryMeta({ entry }: { entry: HistoryEntry }) {
  return (
    <>
      {entry.direction && `${DIRECTION_LABELS[entry.direction].name} · `}
      {timeFormat.format(new Date(entry.createdAt))} ·{" "}
      {entry.model ?? entry.synthesizer}
      {entry.stopReason === "max_tokens" && " · 길이 한도에서 잘림"}
    </>
  );
}

function EntryView({ entry }: { entry: HistoryEntry }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h3 className="text-xs text-muted">
        {entry.analysis.source.fileName} · <EntryMeta entry={entry} />
      </h3>
      <pre
        lang="en"
        className="whitespace-pre-wrap font-mono text-sm leading-6"
      >
        {entry.prompt}
      </pre>
    </div>
  );
}

function CompareView({ a, b }: { a: HistoryEntry; b: HistoryEntry }) {
  const sectionsA = parsePromptSections(a.prompt);
  const sectionsB = parsePromptSections(b.prompt);
  const parsed =
    Object.keys(sectionsA).length > 0 || Object.keys(sectionsB).length > 0;

  return (
    <div className="flex flex-col gap-5 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h3 className="sr-only">고른 두 기록 비교</h3>
      <Row
        a={<CompareHeader tag="A" entry={a} />}
        b={<CompareHeader tag="B" entry={b} />}
      />
      <Row
        label="분석"
        a={<AnalysisStats analysis={a.analysis} other={b.analysis} />}
        b={<AnalysisStats analysis={b.analysis} other={a.analysis} />}
      />
      {parsed ? (
        PROMPT_SECTIONS.map((section) => (
          <SectionRow
            key={section}
            section={section}
            a={sectionsA[section]}
            b={sectionsB[section]}
          />
        ))
      ) : (
        // 라벨 형식을 벗어난 출력이면 통째로 나란히 둔다.
        <Row
          label="전체"
          a={<Prose text={a.prompt} />}
          b={<Prose text={b.prompt} />}
        />
      )}
      <p className="text-xs text-muted">
        <Chip label="강조" shared={false} /> = 한쪽에만 있는 태그
      </p>
    </div>
  );
}

function Row({
  label,
  note,
  a,
  b,
}: {
  label?: string;
  note?: string;
  a: React.ReactNode;
  b: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {label && (
        <h4 className="text-xs font-semibold text-muted">
          {label}
          {note && <span className="ml-2 font-normal">{note}</span>}
        </h4>
      )}
      {/* 두 칸을 차례로 읽으므로 어느 쪽인지 앞에 붙인다. 머리 행은 이미 "A · 파일명"이다. */}
      <div className="grid grid-cols-2 gap-4">
        <div className="min-w-0">
          {label && <span className="sr-only">A: </span>}
          {a}
        </div>
        <div className="min-w-0">
          {label && <span className="sr-only">B: </span>}
          {b}
        </div>
      </div>
    </div>
  );
}

function CompareHeader({ tag, entry }: { tag: string; entry: HistoryEntry }) {
  return (
    <div className="flex flex-col">
      <span className="truncate text-sm font-medium">
        {tag} · {entry.analysis.source.fileName}
      </span>
      <span className="text-xs text-muted">
        <EntryMeta entry={entry} />
      </span>
    </div>
  );
}

function AnalysisStats({
  analysis,
  other,
}: {
  analysis: AnalysisResult;
  other: AnalysisResult;
}) {
  const stats = [
    ["BPM", analysis.bpm, other.bpm],
    ["Key", analysis.key, other.key],
    ["Energy", analysis.energy, other.energy],
    ["Vocals", analysis.vocals, other.vocals],
  ] as const;

  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
      {stats.map(([label, value, otherValue]) => (
        <div key={label} className="flex gap-2">
          <dt className="w-14 shrink-0 text-xs leading-5 text-muted">
            {label}
          </dt>
          <dd className={value !== otherValue ? "font-semibold" : undefined}>
            {value ?? "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SectionRow({
  section,
  a,
  b,
}: {
  section: PromptSection;
  a: string | undefined;
  b: string | undefined;
}) {
  const note = a !== undefined && a === b ? "동일" : undefined;

  if (!TAG_SECTIONS.has(section)) {
    return (
      <Row
        label={section}
        note={note}
        a={<Prose text={a} />}
        b={<Prose text={b} />}
      />
    );
  }

  const [cellsA, cellsB] = diffTags(splitTags(a ?? ""), splitTags(b ?? ""));
  return (
    <Row
      label={section}
      note={note}
      a={<Tags text={a} cells={cellsA} />}
      b={<Tags text={b} cells={cellsB} />}
    />
  );
}

function Prose({ text }: { text: string | undefined }) {
  return (
    <p
      lang={text === undefined ? undefined : "en"}
      className="whitespace-pre-wrap text-sm leading-6"
    >
      {text === undefined ? <Missing /> : text}
    </p>
  );
}

function Tags({
  text,
  cells,
}: {
  text: string | undefined;
  cells: ReturnType<typeof diffTags>[number];
}) {
  if (text === undefined) return <Missing />;
  if (cells.length === 0)
    return <span className="text-sm text-muted">없음</span>;
  return (
    <div lang="en" className="flex flex-wrap gap-1.5">
      {cells.map((cell, i) => (
        <Chip
          key={`${cell.label}-${i}`}
          label={cell.label}
          shared={cell.shared}
        />
      ))}
    </div>
  );
}

function Chip({ label, shared }: { label: string; shared: boolean }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-sm ${
        shared
          ? "bg-zinc-100 dark:bg-zinc-800"
          : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
      }`}
    >
      {label}
      {!shared && (
        <span lang="ko" className="sr-only">
          {" "}
          (한쪽에만)
        </span>
      )}
    </span>
  );
}

function Missing() {
  return <span className="text-sm text-muted">섹션 없음</span>;
}
