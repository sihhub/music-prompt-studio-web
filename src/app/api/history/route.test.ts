import { rm } from "node:fs/promises";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_COOKIE } from "@/lib/history/owner";
import type { HistoryEntryBody } from "@/lib/history/types";
import { sampleEntry, tempHistoryDir } from "@/test/helpers";
import { DELETE, PUT } from "./[id]/route";
import { GET } from "./route";

function body(): HistoryEntryBody {
  const { analysis, prompt, synthesizer, model, stopReason } = sampleEntry();
  return { analysis, prompt, synthesizer, model, stopReason };
}

function request(
  method: string,
  id = "",
  options: { owner?: string; body?: unknown } = {},
): NextRequest {
  return new NextRequest(`http://localhost/api/history/${id}`, {
    method,
    headers: options.owner
      ? { cookie: `${OWNER_COOKIE}=${options.owner}` }
      : undefined,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function ownerCookie(res: Response): string | undefined {
  return res.headers
    .get("set-cookie")
    ?.match(new RegExp(`${OWNER_COOKIE}=([^;]+)`))?.[1];
}

async function listFor(owner: string) {
  const res = await GET(request("GET", "", { owner }));
  return (await res.json()).entries as { id: string }[];
}

describe("/api/history", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await tempHistoryDir();
    vi.stubEnv("HISTORY_STORE", "file");
    vi.stubEnv("HISTORY_DIR", dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("gives a first-time visitor an owner cookie and keeps their entry", async () => {
    const id = crypto.randomUUID();
    const res = await PUT(request("PUT", id, { body: body() }), ctx(id));
    expect(res.status).toBe(200);
    expect((await res.json()).entry).toMatchObject({ id });

    const owner = ownerCookie(res);
    expect(owner).toBeTruthy();
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    expect((await listFor(owner!)).map((e) => e.id)).toEqual([id]);
  });

  it("returns an empty list to a visitor without a cookie", async () => {
    const res = await GET(request("GET"));
    expect(await res.json()).toEqual({ entries: [] });
  });

  it("does not show one owner's entries to another", async () => {
    const owner = crypto.randomUUID();
    const id = crypto.randomUUID();
    await PUT(request("PUT", id, { owner, body: body() }), ctx(id));

    expect(await listFor(owner)).toHaveLength(1);
    expect(await listFor(crypto.randomUUID())).toEqual([]);
  });

  it("does not duplicate an entry when the same PUT is retried", async () => {
    const owner = crypto.randomUUID();
    const id = crypto.randomUUID();
    const first = await PUT(
      request("PUT", id, { owner, body: body() }),
      ctx(id),
    );
    const retry = await PUT(
      request("PUT", id, { owner, body: body() }),
      ctx(id),
    );

    expect(retry.status).toBe(200);
    expect((await retry.json()).entry.createdAt).toBe(
      (await first.json()).entry.createdAt,
    );
    expect(await listFor(owner)).toHaveLength(1);
  });

  it("deletes idempotently", async () => {
    const owner = crypto.randomUUID();
    const id = crypto.randomUUID();
    await PUT(request("PUT", id, { owner, body: body() }), ctx(id));

    expect(
      (await DELETE(request("DELETE", id, { owner }), ctx(id))).status,
    ).toBe(204);
    expect(
      (await DELETE(request("DELETE", id, { owner }), ctx(id))).status,
    ).toBe(204);
    expect(await listFor(owner)).toEqual([]);
  });

  it("keeps the direction an entry was generated with", async () => {
    const id = crypto.randomUUID();
    const res = await PUT(
      request("PUT", id, { body: { ...body(), direction: "variation" } }),
      ctx(id),
    );
    const owner = ownerCookie(res)!;

    expect(await listFor(owner)).toEqual([
      expect.objectContaining({ id, direction: "variation" }),
    ]);
    expect(
      (
        await PUT(
          request("PUT", crypto.randomUUID(), {
            owner,
            body: { ...body(), direction: "louder" },
          }),
          ctx(crypto.randomUUID()),
        )
      ).status,
    ).toBe(400);
  });

  it("rejects malformed ids and bodies", async () => {
    const id = crypto.randomUUID();
    expect(
      (
        await PUT(
          request("PUT", "not-a-uuid", { body: body() }),
          ctx("not-a-uuid"),
        )
      ).status,
    ).toBe(400);
    expect(
      (await PUT(request("PUT", id, { body: { prompt: "" } }), ctx(id))).status,
    ).toBe(400);
    expect((await DELETE(request("DELETE", "../x"), ctx("../x"))).status).toBe(
      400,
    );
  });

  it("ignores an owner cookie that is not a uuid", async () => {
    const id = crypto.randomUUID();
    const res = await PUT(
      request("PUT", id, { owner: "../../etc", body: body() }),
      ctx(id),
    );
    expect(res.status).toBe(200);
    expect(ownerCookie(res)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects oversized bodies", async () => {
    const id = crypto.randomUUID();
    const res = await PUT(
      request("PUT", id, { body: { ...body(), prompt: "x".repeat(200_001) } }),
      ctx(id),
    );
    expect(res.status).toBe(413);
  });
});
