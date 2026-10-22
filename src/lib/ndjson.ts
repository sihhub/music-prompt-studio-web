const encoder = new TextEncoder();

/** 서버: 비동기 이터러블 → NDJSON 바이트 스트림. pull 기반이라 클라이언트가 느리면 생산도 멈춘다. */
export function toNdjsonStream<T>(
  source: AsyncIterable<T>,
  onCancel?: () => void,
): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();

  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (done) {
        controller.close();
      } else {
        controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
      }
    },
    async cancel() {
      onCancel?.();
      await iterator.return?.();
    },
  });
}

/**
 * 클라이언트: NDJSON 바이트 스트림 → 파싱된 값.
 * 네트워크 청크는 줄 경계도, UTF-8 문자 경계도 지켜주지 않는다 —
 * 한글 한 글자(3바이트)가 두 청크로 쪼개져 와도 `stream: true`가 다음 청크까지 기다렸다 잇는다.
 */
export async function* readNdjson(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield JSON.parse(buffer);
  } finally {
    // 소비자가 중간에 빠져나가면(중지 버튼) 업스트림 연결도 끊는다.
    await reader.cancel().catch(() => {});
  }
}
