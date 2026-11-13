# 핵심 기술

음원을 올리면 분석 → 프롬프트 세 개(충실·변주·실험)를 동시에 스트리밍 → 히스토리에 저장·비교하는 앱이다.
이 문서는 그중 **구현이 까다로웠던 네 가지**만 다룬다 — 화면에서 어떤 상황이 보이는지, 무엇이 어려운지, 코드로 어떻게 풀었는지.

> 화면은 로컬 운영 빌드, 분석은 mock · 합성은 실제 Gemini(무료 등급). 중지·끊김·저장 실패는 일부러 일으켜서 찍었다.
> 코드는 요점만 남기고 줄였다(`…`). 전체 흐름 그림은 [architecture.md](architecture.md).

---

## 1. LLM 응답을 이벤트 스트림으로 — 기다림·실패·끝난 이유를 화면이 구분한다

![업로드 뒤 세 카드가 동시에 연결 중 → 작성 중 → 완료](images/streaming.gif)

> 위 숫자가 실제 경과 시간이고, 화면이 안 바뀌는 구간은 8배속으로 돌렸다. 변주·실험은 13~15초에 글을 쓰기 시작해 16.5초에
> 끝났다. 충실은 58초까지 「연결 중」에 머물다가 다음 캡처(0.2초 뒤)에는 이미 완료돼 있었다 — 응답이 한꺼번에 왔다는 뜻인데,
> 무료 등급의 대기인지 다른 원인인지는 아직 확인하지 못했다.

![모델이 생각하는 동안의 카드 — 「모델이 분석 결과를 읽는 중」](images/02-thinking.png)

**무엇이 어려운가** — LLM 응답은 보통의 API 응답과 세 가지가 다르다.

1. **첫 글자까지 오래 걸린다.** 모델이 먼저 생각하느라 보통 6~11초, 길면 수십 초. 그동안 화면이 비어 있으면 멈춘 것과 구별이 안 된다.
2. **도중에 실패할 수 있다.** 글을 반쯤 쓰다가 서버 시간 초과·혼잡으로 끊긴다.
3. **끝난 이유가 여럿이다.** 다 썼는지, 길이 한도에서 잘렸는지, 거절했는지.

글자만 흘려보내는 스트림으로는 이 셋을 화면이 알 수 없다. 그래서 응답을 **이벤트 스트림**으로 만들었다 —
줄마다 JSON 이벤트 하나(NDJSON).

**코드 — 서버에서 화면까지 다섯 단계**

① 이벤트 종류를 한곳에 정의한다 (`src/lib/synthesis/types.ts`)

```ts
export const SynthesisEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), synthesizer: z.string() }),
  z.object({ type: z.literal("thinking") }), // 첫 글자 전, 모델이 생각하는 중
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("done"),
    stopReason: z.string().nullable(),
    model: z.string().nullable(),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
```

② LLM 응답을 이벤트로 바꾼다 (`src/lib/synthesis/gemini-synthesizer.ts`). Gemini에 생각 요약을 함께 달라고 요청하고
(`includeThoughts: true`), 요약 **내용은 버리고 도착했다는 사실만** `thinking` 신호로 쓴다. Claude·mock 합성기도 같은 이벤트를
내므로, LLM 공급자를 바꿔도 화면 코드는 그대로다.

```ts
async *synthesize(analysis, { signal, direction }) {
  yield { type: "start", synthesizer: "gemini" };
  // …
  for await (const chunk of stream) {
    for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) {
        if (!thinking) yield { type: "thinking" }; // 한 번만
        thinking = true;
      } else if (part.text) {
        textSent = true;
        yield { type: "text", text: part.text };
      }
    }
  }
  // Gemini의 종료 사유를 공통 어휘(end_turn · max_tokens · refusal)로 맞춘다
  yield { type: "done", stopReason: toStopReason(finishReason, blocked), model: modelVersion };
}
```

③ 서버는 이벤트를 한 줄씩 내보낸다 (`src/lib/ndjson.ts`). `pull` 방식이라 브라우저가 읽어 갈 때만 다음 이벤트를 만든다.

```ts
return new ReadableStream({
  async pull(controller) {
    const { value, done } = await iterator.next();
    if (done) controller.close();
    else controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
  },
  async cancel() {
    onCancel?.(); // 브라우저가 끊으면 LLM 호출까지 끊는다 (2번)
    await iterator.return?.();
  },
});
```

④ 브라우저는 받은 조각을 줄로 다시 맞춘다 (`src/lib/ndjson.ts`). 네트워크 조각은 줄 경계도, 글자 경계도 지켜 주지 않는다 —
한 이벤트가 두 조각으로 오기도 하고, 한글 한 글자(3바이트)가 쪼개져 오기도 한다.

```ts
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true }); // 쪼개진 글자는 다음 조각을 기다렸다 잇는다
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? ""; // 덜 온 마지막 줄은 남겨 둔다
  for (const line of lines) if (line.trim()) yield JSON.parse(line);
}
```

⑤ 이벤트를 화면 상태로 바꾼다 (`src/components/studio/use-prompt-streams.ts`, `src/lib/synthesis/stream-state.ts`).
받은 이벤트도 형식을 다시 검사하고, **`done`이나 `error` 없이 닫힌 스트림은 "중간에 끊김"으로 판정**한다 — 이벤트로 감싼
덕에 정상 종료와 끊김이 구별된다.

```ts
for await (const raw of readNdjson(res.body)) {
  const parsed = SynthesisEventSchema.safeParse(raw);
  if (!parsed.success) continue;
  update((s) => applySynthesisEvent(s, parsed.data)); // 순수 함수라 훅 없이 테스트한다
}
update((s) =>
  s.status === "done" || s.status === "error"
    ? s
    : { ...s, status: "error", error: "응답이 중간에 끊겼습니다." },
);
```

| 받은 것                  | 카드 상태    | 카드 문구                                                                 |
| ------------------------ | ------------ | ------------------------------------------------------------------------- |
| (요청을 보냄)            | `connecting` | 연결 중…                                                                  |
| `start`                  | 그대로       | (합성기 이름만 기록 — 「연결 중」은 모델이 생각을 시작할 때까지 이어진다) |
| `thinking`               | `thinking`   | 모델이 분석 결과를 읽는 중…                                               |
| `text`                   | `streaming`  | 작성 중… (글자가 붙는다)                                                  |
| `done`                   | `done`       | 완료 / 길이 한도에서 잘림 / 거절                                          |
| `error`                  | `error`      | 오류 내용                                                                 |
| `done`·`error` 없이 닫힘 | `error`      | 응답이 중간에 끊겼습니다.                                                 |

---

## 2. 중지·실패를 카드 하나에 가둔다 — 세 스트림의 독립과 취소 전파

![충실만 글자가 나오고 변주·실험은 아직 생각 중](images/03-streaming.png)

![충실 완료, 변주 중지, 실험 끊김](images/06-partial.png)

**상황** 위: 세 요청이 서로를 기다리지 않는다 — 충실은 쓰는 중, 나머지는 아직 생각 중. 아래: 「모두 다시 생성」 한 번에
변주는 생각 중에 중지, 실험은 첫 조각 뒤에 응답이 끊김, 충실은 끝까지 갔다.

**무엇이 어려운가**

1. **중지가 화면에서 끝나면 안 된다.** 화면만 멈추면 서버와 LLM은 계속 토큰을 쓴다. 취소가 브라우저 → 서버 → LLM 호출까지 가야 한다.
2. **같은 카드를 다시 생성하면 경쟁이 생긴다.** 이전 요청의 늦게 온 조각이 새 결과를 덮어쓸 수 있다.
3. **실패한 모델을 바꿔 다시 할 때 글이 섞이면 안 된다.** 무료 등급은 혼잡(503)·한도(429)가 잦아 다른 모델로 넘기는데,
   이미 화면에 글이 나간 뒤에 바꾸면 두 모델의 글이 이어 붙는다.

**코드**

방향마다 요청과 `AbortController`를 따로 든다. 새 실행은 같은 방향의 이전 실행을 끊고, 이전 실행이 늦게 보낸 이벤트는
화면에 쓰지 않는다 (`src/components/studio/use-prompt-streams.ts`).

```ts
const start = async (direction, analysis) => {
  runs.get(direction)?.abort(); // 같은 방향의 이전 실행을 끊는다
  const run = new AbortController();
  runs.set(direction, run);
  const update = (fn) => {
    current = fn(current);
    if (runs.get(direction) !== run) return; // 지난 실행의 늦은 이벤트는 버린다
    const next = current;
    setStreams((s) => ({ ...s, [direction]: next }));
  };
  const res = await fetch("/api/synthesize", { …, signal: run.signal });
  // … ①~⑤
};
const cancel = (direction) => runs.get(direction)?.abort(); // 그 방향만 멈춘다
```

서버는 끊기는 길 두 개(요청 자체의 abort, 응답 스트림의 cancel)를 하나의 신호로 묶어 LLM SDK 호출까지 넘긴다
(`src/app/api/synthesize/route.ts`).

```ts
const cancel = new AbortController();
const signal = AbortSignal.any([request.signal, cancel.signal]);
const events = synthesizeSafely(parsed.data, signal); // → SDK 호출의 abortSignal
return new Response(toNdjsonStream(events, () => cancel.abort()), { … });
```

모델 폴백은 **글이 아직 안 나갔을 때만** 한다 (`src/lib/synthesis/gemini-synthesizer.ts`). 503은 생각 요약이 흐르는 도중에도
온다(실측) — 그때는 아직 글이 없으니 다음 모델로 처음부터 다시 해도 화면에 중복이 생기지 않는다.

```ts
for (const [i, model] of models.entries()) { // 3.6-flash → 3.5-flash-lite → 3.1-flash-lite
  try {
    // … 스트림
    return;
  } catch (err) {
    if (signal.aborted) return; // 사용자가 멈췄다
    if (!textSent && isModelUnavailable(err) && i < models.length - 1) continue;
    yield { type: "error", message: describeError(err) };
    return;
  }
}
```

**한계 (실측)** — 로컬에서는 중지가 LLM 생성까지 끊는다. 배포(Vercel)에서는 연결이 끊겨도 서버 함수가 계속 돈다 — 3초에 끊은
요청이 12.1초·14.0초 실행됐다. 플랫폼 설정(`supportsCancellation`)까지 켰지만 라우트의 `request.signal`이 울리지 않는다.
화면은 즉시 멈추고, 서버 생성만 끝까지 간다.

---

## 3. 낙관적 업데이트 — 기다리지 않고, 실패해도 잃지 않는다

![맨 위 항목이 저장 실패와 다시 시도 버튼을 달고 남아 있다](images/07-save-failed.png)

**상황** 생성이 끝나면 히스토리에 바로 나타난다. 맨 위 항목은 저장 요청이 실패했지만 지워지지 않고 「저장 실패 · 다시 시도」로 남아 있다.

**무엇이 어려운가**

1. **응답 전에 반영하면 실패했을 때 되돌려야 한다.** 그런데 저장과 삭제는 되돌리는 방향이 반대다 — 실패한 저장을 지워 버리면
   방금 생성한 프롬프트를 잃고, 실패한 삭제는 항목이 다시 보여야 한다.
2. **다시 시도하면 중복이 생길 수 있다.** 첫 요청이 실제로는 서버에 들어갔는데 응답만 못 받은 경우.
3. **순서가 뒤집힐 수 있다.** 저장 응답 전에 지우면 `PUT`이 `DELETE`보다 늦게 도착해 지운 항목이 되살아난다.

**코드**

상태를 두 층으로 나눴다 — 서버가 확인한 목록(`useReducer`) 위에 진행 중인 저장·삭제를 React `useOptimistic`으로 겹친다
(`src/components/studio/use-history.ts`). 요청이 끝나면 React가 위 층을 버리므로, 삭제가 실패하면 따로 되돌리지 않아도 항목이
저절로 돌아온다. 저장 실패만 아래 층에 "저장 실패"로 남긴다.

```ts
const [state, dispatch] = useReducer(historyReducer, initialHistoryState); // 서버 확인분 + 저장 실패분
const [items, applyPending] = useOptimistic(state.items, applyPendingOp); // + 진행 중인 저장·삭제

const save = (entry) =>
  startTransition(async () => {
    applyPending({ type: "save", entry }); // 응답 전에 목록 맨 위에 "저장 중"
    try {
      const saved = await putHistoryEntry(entry);
      startTransition(() => dispatch({ type: "saved", entry: saved }));
    } catch {
      startTransition(() => dispatch({ type: "saveFailed", entry })); // 지우지 않는다
    }
  });
```

항목 id를 브라우저가 만들어 `PUT /api/history/{id}`로 보낸다. 같은 id가 다시 오면 서버는 처음 저장된 것을 돌려줘서, 몇 번을
다시 시도해도 하나만 남는다 (`src/lib/history/postgres-store.ts`).

```sql
INSERT INTO history_entries (owner_id, id, created_at, entry)
VALUES ($1, $2, $3, $4)
ON CONFLICT (owner_id, id) DO NOTHING
RETURNING id
```

순서 문제는 저장 응답 전에는 「삭제」를 막아서 피했다. 배포는 서버리스 인스턴스가 여럿이라 서버 안에서 요청을 줄 세울 수
없어서, 위처럼 문장 하나로 끝나는 SQL에 맡겼다. 이 SQL은 테스트에서 프로세스 안 Postgres(PGlite)로 실제로 돌린다.

---

## 4. 스트리밍 중 렌더 비용 — 재서 원인을 찾았다

**상황** 세 스트림이 동시에 흐르는 동안 히스토리 100개와 비교 화면이 같은 페이지에 떠 있다.

**무엇이 어려운가** — 빠른 컴퓨터에서는 버벅임이 보이지 않아서 문제가 있는지조차 모른다. 추측으로 고치지 않고, 느린 기기를
흉내 내(CPU 4배 감속) 메인 스레드 시간을 재서 원인을 찾았다.

**원인** — 스트림 상태가 최상위 컴포넌트(`Studio`)에 있어서, 글자 조각 하나가 올 때마다 생성과 무관한 히스토리 100개와 비교
화면(섹션 파싱·태그 비교)까지 전부 다시 그려졌다.

**수정** — 카드·분석 카드·히스토리 패널을 `memo`로 감싸고, 넘기는 콜백을 `useCallback`으로 고정했다. 카드에는 자기 방향의
상태만 넘겨서, 변주의 글자가 올 때 충실·실험 카드는 다시 그리지 않는다.

```tsx
// 콜백이 렌더마다 새로 만들어지면 memo가 매번 "props가 바뀌었다"고 본다
const generate = useCallback((analysis, direction) => { … }, [start, save]);

<PromptCard direction={direction} state={streams[direction]} onCancel={cancel} … />

const PromptCard = memo(function PromptCard({ direction, state, … }) { … });
export const HistoryPanel = memo(function HistoryPanel({ items, … }) { … });
```

**결과** — 업로드부터 세 카드 저장까지 1회의 JS 실행 시간(Chrome DevTools Protocol로 측정, 각 3회, 토큰 단위로 잘게 오는 mock 스트림):

|          | 고치기 전     | 고친 뒤       |
| -------- | ------------- | ------------- |
| 1배      | 650~749ms     | **214~245ms** |
| 4배 감속 | 2,648~2,978ms | **759~947ms** |

약 3분의 1로 줄었다. 측정 조건과 남은 의문은 [performance.md](performance.md).

---

## 그 밖의 화면

**업로드** — 파일을 고르면 분석 → 생성 → 저장까지 자동으로 이어진다.

![첫 화면](images/01-start.png)

**완료** — 같은 분석에서 방향만 다르다. 측정값(87 BPM·D major)은 셋 다 그대로. 고르기는 「복사」.

![세 방향의 완성된 프롬프트](images/04-done.png)

**비교** — 두 기록을 섹션별로 나란히 놓고, 한쪽에만 있는 태그를 강조한다.

![두 기록을 섹션별로 비교](images/05-compare.png)

접근성(키보드만으로 전 과정, 화면 낭독기 안내)은 [accessibility.md](accessibility.md).
