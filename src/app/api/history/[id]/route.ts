import { type NextRequest, NextResponse } from "next/server";
import { readOwnerId, setOwnerCookie } from "@/lib/history/owner";
import { getHistoryStore } from "@/lib/history/registry";
import {
  EntryIdSchema,
  type HistoryEntry,
  HistoryEntryBodySchema,
  MAX_ENTRY_CHARS,
} from "@/lib/history/types";

/**
 * 저장은 POST가 아니라 PUT /api/history/{id} — id를 클라이언트가 정하므로,
 * 응답을 못 받고 다시 보내도 항목이 두 번 생기지 않는다.
 */
export async function PUT(
  request: NextRequest,
  ctx: RouteContext<"/api/history/[id]">,
) {
  const { id } = await ctx.params;
  const raw = await request.text();
  if (raw.length > MAX_ENTRY_CHARS) {
    return Response.json(
      { error: "저장할 내용이 너무 큽니다." },
      { status: 413 },
    );
  }

  const body = HistoryEntryBodySchema.safeParse(parseJson(raw));
  if (!body.success || !EntryIdSchema.safeParse(id).success) {
    return Response.json(
      { error: "히스토리 항목 형식이 올바르지 않습니다." },
      { status: 400 },
    );
  }
  const entry: HistoryEntry = {
    ...body.data,
    id,
    createdAt: new Date().toISOString(),
  };

  const existingOwner = readOwnerId(request);
  const ownerId = existingOwner ?? crypto.randomUUID();
  try {
    const saved = await getHistoryStore().put(ownerId, entry);
    const response = NextResponse.json({ entry: saved });
    if (!existingOwner) setOwnerCookie(response, ownerId);
    return response;
  } catch (err) {
    console.error("[history:put]", err);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/history/[id]">,
) {
  const { id } = await ctx.params;
  if (!EntryIdSchema.safeParse(id).success) {
    return Response.json({ error: "잘못된 id입니다." }, { status: 400 });
  }

  const ownerId = readOwnerId(request);
  try {
    if (ownerId) await getHistoryStore().remove(ownerId, id);
    return new Response(null, { status: 204 });
  } catch (err) {
    console.error("[history:delete]", err);
    return Response.json({ error: "삭제하지 못했습니다." }, { status: 500 });
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
