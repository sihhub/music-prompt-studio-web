# Music Prompt Studio

레퍼런스 음원을 올리면 분석 결과를 음악 생성 프롬프트로 바꿔주는 웹 앱. (작업 중)

업로드 → 분석 API(어댑터로 교체 가능) → Claude가 구조화된 프롬프트를 스트리밍으로 작성.

## 실행

```bash
npm install
cp .env.example .env.local   # ANTHROPIC_API_KEY가 없으면 mock 합성기로 동작
npm run dev
```

## 개발

```bash
npm test
npm run lint
npm run typecheck
```

Next.js 16 · TypeScript · Tailwind CSS · Vitest · Anthropic TypeScript SDK
