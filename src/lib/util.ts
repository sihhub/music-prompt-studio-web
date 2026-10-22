export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

/** FNV-1a 32bit. 암호용이 아니라 mock 결과를 결정적으로 만드는 용도. */
export function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mock 어댑터들의 인위적 지연. 테스트는 MOCK_NO_DELAY=1로 끈다. */
export function mockDelay(ms: number): number {
  return process.env.MOCK_NO_DELAY === "1" ? 0 : ms;
}
