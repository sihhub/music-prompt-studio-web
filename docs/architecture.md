# 흐름도

앱이 요청 하나를 어떻게 처리하는지 그림으로 정리한 문서. 설계 판단의 이유는 [CLAUDE.md](../CLAUDE.md)
「핵심 설계」에 있고, 여기는 **무엇이 어떤 순서로 도는지**만 그린다. 흐름을 바꾸면 이 그림도 같이 고친다.

## 1. 한눈에 보기

음원 하나가 프롬프트가 되어 히스토리에 쌓이기까지. 가운데 세 상자는 전부 어댑터라, 벤더를 바꿔도
라우트와 화면은 그대로다.

```mermaid
flowchart LR
    U(["브라우저<br/>Studio"])

    subgraph Server["Next.js 라우트"]
        A["POST /api/analyze"]
        S["POST /api/synthesize"]
        H["/api/history"]
    end

    subgraph Adapters["어댑터 — registry.ts가 환경변수로 고른다"]
        AA["AudioAnalyzer<br/>mock · cyanite"]
        PS["PromptSynthesizer<br/>claude · gemini · mock"]
        HS["HistoryStore<br/>file · postgres"]
    end

    U -- "① 오디오 파일 (multipart)" --> A
    A --> AA
    AA -- "AnalysisResult (zod 재검증)" --> A
    A -- "{ analysis }" --> U

    U -- "② { analysis, direction } × 3<br/>(방향마다 따로)" --> S
    S --> PS
    PS -- "SynthesisEvent 이벤트" --> S
    S -- "NDJSON 스트림" --> U

    U -- "③ 생성 완료 시 자동 저장" --> H
    H --> HS
```

## 2. 화면 단계

화면은 네 구역이 위에서 아래로 이어진다. 파일을 고르면 분석 → 생성까지 사용자가 더 누를 것 없이 이어지고,
다시 생성·중지·비교만 버튼이다.

```mermaid
flowchart TD
    F["1 레퍼런스 업로드<br/>파일 선택"] --> V{"클라이언트 검증<br/>포맷 · 4MB"}
    V -- "통과 → 서버 분석" --> AN["2 분석 결과<br/>BPM · Key · 태그"]
    V -- "실패" --> E1["오류 문구<br/>(서버로 안 보냄)"]
    AN -- "자동으로 이어서" --> P["3 생성 프롬프트<br/>충실 · 변주 · 실험 카드가 동시에 흐른다<br/>(카드마다 중지 · 다시 생성 · 복사)"]
    P -- "done인 카드마다 자동 저장" --> HI["4 히스토리<br/>목록 · 1개 보기 · 2개 비교"]
```

## 3. 요청 순서

업로드 한 번에 오가는 요청 전부. 합성은 방향 셋이 동시에 나가고, 그림은 그중 하나의 흐름이다 —
나머지 둘도 똑같이 따로 돈다. 히스토리 목록(`GET /api/history`)은 페이지를 열 때 따로 한 번 받는다.

```mermaid
sequenceDiagram
    autonumber
    actor User as 사용자
    participant C as 브라우저 (Studio)
    participant AR as /api/analyze
    participant SR as /api/synthesize
    participant LLM as LLM API
    participant HR as /api/history/[id]
    participant DB as HistoryStore

    User->>C: 파일 선택
    C->>C: validateUpload (포맷·크기)
    C->>AR: POST multipart(file)
    AR->>AR: 같은 검증을 서버에서 한 번 더
    AR-->>C: { analysis }

    par 세 방향이 동시에
        C->>SR: POST { analysis, direction: faithful }
    and
        C->>SR: POST { analysis, direction: variation }
    and
        C->>SR: POST { analysis, direction: experimental }
    end
    Note over C,LLM: 아래는 한 방향의 흐름 (셋이 각자 따로)
    SR-->>C: start
    SR->>LLM: 스트리밍 호출
    LLM-->>SR: 생각 요약
    SR-->>C: thinking
    loop 글자가 나오는 동안
        LLM-->>SR: 텍스트 조각
        SR-->>C: text
    end
    SR-->>C: done (stopReason, model)

    C->>C: id = randomUUID(), 목록에 "저장 중"으로 먼저 그린다
    C->>HR: PUT { analysis, prompt, direction, ... }
    HR->>DB: put(ownerId, entry)
    DB-->>HR: entry
    HR-->>C: { entry } (+ 첫 저장이면 mps_owner 쿠키)
    C->>C: "저장됨"으로 확정
```

## 4. 세 방향 — 카드마다 따로 도는 스트림

분석 하나로 방향이 다른 프롬프트 셋을 동시에 만든다. 셋을 한 스트림에 섞지 않고 **요청·상태·AbortController를
방향마다 따로** 둔다 — 그래야 하나만 멈추거나 다시 만들 수 있고, 하나가 실패해도 나머지가 끝까지 간다.

```mermaid
flowchart LR
    AN["분석 결과"] --> F["충실 카드<br/>AbortController 1"]
    AN --> V["변주 카드<br/>AbortController 2"]
    AN --> E["실험 카드<br/>AbortController 3"]
    F --> RF["POST direction=faithful"]
    V --> RV["POST direction=variation"]
    E --> RE["POST direction=experimental"]
    RF --> SP["같은 시스템 프롬프트<br/>(세 방향 규칙 전부)<br/>+ user 메시지의 Direction 한 줄"]
    RV --> SP
    RE --> SP
```

| 방향                | 지키는 것                      | 바꿔도 되는 것                       |
| ------------------- | ------------------------------ | ------------------------------------ |
| 충실 `faithful`     | 전부                           | 없음 — 분석에 있는 것만 쓴다         |
| 변주 `variation`    | 장르 · 무드 · 측정값           | 받침 악기 한두 개, 리드, 구성의 흐름 |
| 실험 `experimental` | 무드 · 에너지 · 템포 등 측정값 | 장르(이웃 장르로), 악기 구성         |

- 방향 규칙을 시스템 프롬프트에 셋 다 적어 두는 이유: 동시에 나가는 세 요청이 같은 접두사를 써서 캐싱이 맞는다.
- 카드의 「중지」는 그 카드의 컨트롤러만, 「모두 중지」는 셋 다 끊는다. 「다시 생성」도 그 방향만 새로 보낸다.
  중지와 다시 생성은 버튼 하나가 바뀌는 것이라(「모두 중지」 ↔ 「모두 다시 생성」도) 눌러도 키보드 포커스가 그 자리에 남는다.
- 하나가 오류·끊김으로 끝나도 그 카드에만 표시된다. `done`으로 끝난 카드는 각자 히스토리에 저장된다(`direction` 포함).
- 고르기는 카드의 「복사」 — 생성기에 붙여 넣는 게 최종 선택이라서.

## 5. 어댑터 선택 규칙

세 registry가 같은 모양이다: 명시 변수가 있으면 그것, 없으면 **키가 있는 쪽**, 아무것도 없으면 로컬에서 도는 것.
그래서 키 없이 clone해도 mock으로 전부 돈다. 왼쪽 칸부터 보고 처음 걸리는 것을 쓴다.

| 어댑터                         | ① 명시          | ② 키가 있으면                                                  | ③ 기본값                |
| ------------------------------ | --------------- | -------------------------------------------------------------- | ----------------------- |
| 분석기 `analysis/registry.ts`  | `ANALYZER`      | `CYANITE_ACCESS_TOKEN` → cyanite                               | mock                    |
| 합성기 `synthesis/registry.ts` | `SYNTHESIZER`   | `ANTHROPIC_API_KEY` → claude, 그다음 `GEMINI_API_KEY` → gemini | mock                    |
| 저장소 `history/registry.ts`   | `HISTORY_STORE` | `DATABASE_URL` → postgres                                      | file (`.data/history/`) |

| 환경          | 분석기 | 합성기 | 저장소          |
| ------------- | ------ | ------ | --------------- |
| 키 없이 로컬  | mock   | mock   | file            |
| 배포 (Vercel) | mock   | gemini | postgres (Neon) |

배포가 mock 분석기인 이유와 `ANTHROPIC_API_KEY`를 넣지 않는 이유는 CLAUDE.md 「배포 환경변수」.

## 6. 스트림 — 이벤트와 화면 상태

서버는 NDJSON 한 줄에 이벤트 하나를 보낸다. 클라이언트는 줄마다 zod로 검증하고 `applySynthesisEvent`(순수 함수)로
화면 상태를 바꾼다.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> idle
    idle --> Running: 생성 시작
    state "진행 중 — 중지 버튼이 보인다" as Running {
        [*] --> connecting
        connecting --> thinking: thinking
        connecting --> streaming: text
        thinking --> streaming: text
    }
    Running --> done: done
    Running --> error: error · HTTP 오류 · 끊김
    Running --> cancelled: 중지
```

- `done`·`error`·`cancelled`에서 「다시 생성」을 누르면 다시 진행 중으로 들어간다.
- `start`는 상태를 바꾸지 않고 합성기 이름만 남긴다. `text`는 받은 글자 뒤에 이어 붙인다.
- **끊김**: `done`도 `error`도 없이 스트림이 닫히면 서버가 중간에 죽은 것(타임아웃 등) — "응답이 중간에 끊겼습니다".
- `done`이어도 `stopReason`이 `max_tokens`·`refusal`이면 빨간 안내를 띄운다. 저장은 `refusal`·빈 텍스트만 뺀다.
- 이 상태는 카드(방향)마다 하나씩 있다. 같은 방향에서 새 생성을 시작하면 이전 실행의 늦은 이벤트는 버린다
  (방향별 컨트롤러 비교) — 화면을 덮어쓰지 않게.

## 7. Gemini 모델 폴백

무료 등급은 모델마다 혼잡(503)·한도(429)가 오간다. **첫 텍스트를 보내기 전**에 실패하면 다음 모델로 처음부터
다시 하고, 그 뒤에 실패하면 오류로 끝낸다 — 이미 화면에 나간 글자가 두 번 찍히지 않게.

```mermaid
flowchart LR
    M1["gemini-3.6-flash<br/>분당 5 · 하루 20회"] -- "503 · 429<br/>텍스트 전" --> M2["gemini-3.5-flash-lite<br/>분당 15 · 하루 500회"]
    M2 -- "503 · 429<br/>텍스트 전" --> M3["gemini-3.1-flash-lite<br/>분당 15 · 하루 500회"]
    M3 -- "실패" --> ERR["error 이벤트"]
```

어느 모델이든 정상 종료하면 그 자리에서 `done`이다. 텍스트가 나간 뒤의 실패와 그 밖의 오류(키 오류 등)도
다음 모델로 넘기지 않고 바로 `error`로 끝낸다. 한도는 AI Studio 콘솔 기준(2026-11-12). 세 방향을 동시에 보내면 첫 모델의 하루 한도가 금방 차고, 그 뒤로는
flash-lite가 받는다. 첫 모델은 `GEMINI_MODEL`로 바꿀 수 있다.
SDK 자체 재시도(`attempts: 2`)는 응답 헤더 전 503 등에만 걸고 429는 뺐다 — 1~2초 뒤 같은 모델도 한도라서.
스트림 도중 503은 위 폴백이 맡는다.
Claude 합성기는 이 폴백을 서버 측(`fallbacks: "default"`)에 맡긴다.

## 8. 중지 경로

중지 버튼 하나가 LLM 호출까지 이어져야 끊긴 뒤에 토큰이 계속 나가지 않는다. 서버는 끊김을 두 갈래로 받는다 —
요청 자체의 abort와 응답 스트림의 `cancel()` — 그래서 둘을 `AbortSignal.any`로 묶는다.

```mermaid
flowchart LR
    B["카드의 중지 버튼<br/>(모두 중지는 셋 다)"] --> AC["그 방향의<br/>AbortController.abort()"]
    AC --> FE["fetch 취소"]
    AC --> RN["readNdjson finally<br/>reader.cancel()"]

    subgraph SV["서버 (/api/synthesize)"]
        RS["request.signal"]
        SC["스트림 cancel()<br/>→ cancel.abort()"]
        ANY["AbortSignal.any"]
        RS --> ANY
        SC --> ANY
    end

    FE -.-> RS
    RN -.-> SC
    ANY --> SDK["SDK 호출의 signal<br/>(LLM 연결 끊김)"]
    AC --> UI["화면: 받은 글자는 남기고<br/>cancelled"]
```

점선은 **로컬 서버에서만** 이어진다. Vercel에서는 클라이언트가 끊어도 함수가 끝까지 돈다 —
CLAUDE.md 「알려진 제약」. 화면은 어느 쪽이든 즉시 멈춘다.

## 9. 히스토리 — 두 층 상태와 낙관적 업데이트

기준 상태(`historyReducer`: 서버가 확인한 것 + 저장에 실패한 것) 위에 `useOptimistic` 층(`applyPendingOp`:
응답을 기다리는 저장·삭제)을 겹쳐 그린다. 요청이 끝나면 React가 위 층을 버린다.

**저장** — 생성이 `done`으로 끝나면 자동으로.

```mermaid
flowchart LR
    S1["낙관적 층<br/>저장 중"] --> S2["PUT /api/history/{id}"]
    S2 -- "성공" --> S3["기준 상태<br/>저장됨"]
    S2 -- "실패" --> S4["기준 상태<br/>저장 실패 + 다시 시도 버튼"]
    S4 -- "다시 시도 (같은 id)" --> S1
```

**삭제**

```mermaid
flowchart LR
    D1["낙관적 층<br/>목록에서 바로 빠짐"] --> D2["DELETE /api/history/{id}"]
    D2 -- "성공" --> D3["기준 상태에서도 제거"]
    D2 -- "실패" --> D4["낙관적 층만 사라짐<br/>항목이 저절로 돌아오고 안내가 뜬다"]
```

- 「삭제」·「다시 시도」는 누른 버튼을 없애므로 키보드 포커스를 이웃 행(목록이 비면 안내 문구)으로 옮긴다
  (`neighborAfterRemove`). 낙관적 층이 행을 먼저 빼므로, 옮기는 시점은 목록이 다시 그려진 직후다.
- **id는 클라이언트가 만든다** → `PUT`이 멱등이라 다시 시도해도 중복이 안 생긴다. 이미 있는 id면 처음 저장된 것을 돌려준다.
  없는 id의 `DELETE`도 204.
- **소유자**: 계정 대신 httpOnly 쿠키 `mps_owner`의 익명 UUID. 첫 저장 응답이 쿠키를 심는다. 쿠키가 없으면 목록은 빈 배열.
- **저장소**: 로컬 `file`은 한 인스턴스 안에서 같은 소유자의 쓰기를 줄 세운다. 배포 `postgres`는 인스턴스가 여럿이라
  문장 단위 원자성에 맡긴다(`ON CONFLICT DO NOTHING` → 기존 행 조회, 100개 상한은 저장 뒤 `DELETE`).

## 10. 비교

모델 출력은 JSON이 아니라 라벨 섹션 텍스트라(스트리밍 중에도 읽을 수 있게), 비교는 클라이언트가 텍스트를 나눠서 한다.

```mermaid
flowchart TD
    PICK["히스토리에서 2개 선택"] --> PARSE["parsePromptSections<br/>(라벨 · 마크다운 섞여도 인식)"]
    PARSE -- "라벨을 하나라도 찾음" --> SEC{"섹션 종류"}
    PARSE -- "못 찾음" --> WHOLE["전체 텍스트를 나란히"]
    SEC -- "STYLE · INSTRUMENTATION · EXCLUDE" --> TAG["쉼표로 나눠 태그 비교<br/>한쪽에만 있는 태그 강조, 순서 유지"]
    SEC -- "STRUCTURE · PROMPT" --> PROSE["문장 그대로 나란히"]
```

태그 섹션의 순서를 유지하는 이유: 악기 순서가 곧 믹스 비중이라, 같은 태그라도 순서가 다르면 다른 결과가 나온다.

## 11. 배포 구성

```mermaid
flowchart LR
    BR(["브라우저"]) --> EDGE["Vercel 엣지 (icn1)<br/>정적 셸 캐시"]
    EDGE --> FN["함수 (iad1)<br/>analyze 60초 · synthesize 120초"]
    FN --> GM["Gemini API<br/>(무료 등급)"]
    FN --> NE[("Neon Postgres<br/>(iad1)")]
```

- 첫 화면(`page.tsx`)은 정적 셸이라 엣지 캐시에서 바로 온다. 분석기가 받는 포맷은 빌드 시점 값이라 셸에 그대로 들어간다.
- 함수 요청 바디 한도 4.5MB → 업로드 상한 4MB (CLAUDE.md 「알려진 제약」).
- `vercel.json`의 `supportsCancellation`은 합성 라우트에만 켜 두었다 — 8번 그림의 점선 참고.
- 생성 한 번에 합성 함수가 세 번(방향마다) 호출된다.
