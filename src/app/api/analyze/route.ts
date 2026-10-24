import { getAnalyzer } from "@/lib/analysis/registry";
import { AnalysisError, AnalysisResultSchema } from "@/lib/analysis/types";
import { isAudioFile, validateUpload } from "@/lib/upload";

export const maxDuration = 60;

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return Response.json(
      { error: "file 필드에 오디오 파일이 필요합니다." },
      { status: 400 },
    );
  }

  const analyzer = getAnalyzer();
  const invalid = validateUpload(file, analyzer.acceptedExtensions);
  if (invalid) {
    return Response.json(
      { error: invalid },
      { status: isAudioFile(file) ? 413 : 415 },
    );
  }

  try {
    const analysis = await analyzer.analyze(file);
    // 어댑터가 벤더 응답을 정규화하다 놓친 게 있으면 여기서 잡는다 — 합성 단계로 흘리지 않는다.
    return Response.json({ analysis: AnalysisResultSchema.parse(analysis) });
  } catch (err) {
    console.error("[analyze]", err);
    if (err instanceof AnalysisError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    return Response.json({ error: "분석에 실패했습니다." }, { status: 502 });
  }
}
