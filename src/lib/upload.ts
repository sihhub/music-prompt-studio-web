/**
 * Vercel 함수의 요청 바디 한도(4.5MB — 넘으면 플랫폼이 413 FUNCTION_PAYLOAD_TOO_LARGE로 막는다) 아래로
 * 잡았다. 실제 곡(수십 MB)을 받으려면 클라이언트 → Blob 스토리지 직접 업로드로 바꿔야 한다 — 실제 분석
 * API를 붙일 때 같이 푼다.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const AUDIO_EXTENSIONS = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i;

/** 일부 브라우저·OS는 flac 등에 MIME을 비워 보내서 확장자도 함께 본다. */
export function isAudioFile(file: { name: string; type: string }): boolean {
  return file.type.startsWith("audio/") || AUDIO_EXTENSIONS.test(file.name);
}

export function fileExtension(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}

/** `<input accept>` 값. 분석기가 포맷을 제한하면 그 확장자만, 아니면 오디오 전부. */
export function acceptAttribute(extensions: readonly string[] | null): string {
  return extensions ? extensions.map((ext) => `.${ext}`).join(",") : "audio/*";
}

export function acceptLabel(extensions: readonly string[] | null): string {
  return (extensions ?? ["mp3", "wav", "m4a", "flac"]).join(" · ");
}

export function validateUpload(
  file: { name: string; type: string; size: number },
  acceptedExtensions: readonly string[] | null = null,
): string | null {
  if (!isAudioFile(file)) return "오디오 파일만 올릴 수 있습니다.";
  if (
    acceptedExtensions &&
    !acceptedExtensions.includes(fileExtension(file.name))
  ) {
    return `이 분석기는 ${acceptLabel(acceptedExtensions)} 파일만 받습니다.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `파일이 너무 큽니다 (최대 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB).`;
  }
  return null;
}
