import { Studio } from "@/components/studio/studio";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-4 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Music Prompt Studio
        </h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          레퍼런스 음원을 올리면 분석 결과를 음악 생성 프롬프트로 바꿔줍니다.
        </p>
      </header>
      <Studio />
    </main>
  );
}
