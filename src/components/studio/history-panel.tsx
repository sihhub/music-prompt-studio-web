import { memo, useState } from "react";
import type { AnalysisResult } from "@/lib/analysis/types";
import { diffTags, splitTags, TAG_SECTIONS } from "@/lib/history/compare";
import type { HistoryItem, HistoryState } from "@/lib/history/history-state";
import type { HistoryEntry } from "@/lib/history/types";
import {
  PROMPT_SECTIONS,
  type PromptSection,
} from "@/lib/synthesis/build-prompt";
import { DIRECTION_LABELS } from "@/lib/synthesis/directions";
import { parsePromptSections } from "@/lib/synthesis/parse-sections";

const MAX_SELECTED = 2;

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
  // 낙관적으로 지운 항목은 목록에서 빠지고, 삭제가 실패해 돌아오면 선택도 같이 돌아온다.
  const selected = items
    .filter((item) => selectedIds.includes(item.id))
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  function toggle(id: string) {
    setSelectedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <p className="text-sm text-red-600" role="alert">
          {notice}
        </p>
      )}
      {status === "loading" && (
        <p className="text-sm text-zinc-500" role="status">
          불러오는 중…
        </p>
      )}
      {status !== "loading" && items.length === 0 && (
        <p className="text-sm text-zinc-500">
          생성이 끝난 프롬프트가 여기에 쌓입니다.
        </p>
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const checked = selected.some((s) => s.id === item.id);
            return (
              <li
                key={item.id}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2 transition-opacity ${
                  checked
                    ? "border-zinc-500"
                    : "border-zinc-200 dark:border-zinc-800"
                } ${item.sync === "saving" ? "opacity-60" : ""}`}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={checked}
                    disabled={!checked && selected.length >= MAX_SELECTED}
                    onChange={() => toggle(item.id)}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">
                      {item.analysis.source.fileName}
                    </span>
                    <span className="text-xs text-zinc-500">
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
                    type="button"
                    onClick={() => onRetry(item)}
                    className="shrink-0 rounded-md border border-zinc-300 px-2.5 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    다시 시도
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  // 저장 응답 전에 지우면 PUT이 DELETE보다 늦게 도착해 항목이 되살아날 수 있다.
                  disabled={item.sync === "saving"}
                  className="shrink-0 rounded-md px-2.5 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-red-600 disabled:opacity-40 dark:hover:bg-zinc-800"
                >
                  삭제
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {items.length > 0 && selected.length === 0 && (
        <p className="text-sm text-zinc-500">
          하나를 고르면 내용을, 두 개를 고르면 나란히 비교해서 보여줍니다.
        </p>
      )}
      {selected.length === 1 && selected[0] && (
        <EntryView entry={selected[0]} />
      )}
      {selected.length === 2 && selected[0] && selected[1] && (
        <CompareView a={selected[0]} b={selected[1]} />
      )}
    </div>
  );
});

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
      <p className="text-xs text-zinc-500">
        {entry.analysis.source.fileName} · <EntryMeta entry={entry} />
      </p>
      <pre className="whitespace-pre-wrap font-mono text-sm leading-6">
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
      <p className="text-xs text-zinc-400">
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
        <h3 className="text-xs font-semibold text-zinc-500">
          {label}
          {note && (
            <span className="ml-2 font-normal text-zinc-400">{note}</span>
          )}
        </h3>
      )}
      <div className="grid grid-cols-2 gap-4">
        <div className="min-w-0">{a}</div>
        <div className="min-w-0">{b}</div>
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
      <span className="text-xs text-zinc-500">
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
          <dt className="w-14 shrink-0 text-xs leading-5 text-zinc-500">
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
    <p className="whitespace-pre-wrap text-sm leading-6">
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
    return <span className="text-sm text-zinc-400">없음</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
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
      {!shared && <span className="sr-only"> (한쪽에만)</span>}
    </span>
  );
}

function Missing() {
  return <span className="text-sm text-zinc-400">섹션 없음</span>;
}
