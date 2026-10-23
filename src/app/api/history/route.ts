import type { NextRequest } from "next/server";
import { readOwnerId } from "@/lib/history/owner";
import { getHistoryStore } from "@/lib/history/registry";

export async function GET(request: NextRequest) {
  const ownerId = readOwnerId(request);
  if (!ownerId) return Response.json({ entries: [] }, { headers: NO_STORE });

  try {
    const entries = await getHistoryStore().list(ownerId);
    return Response.json({ entries }, { headers: NO_STORE });
  } catch (err) {
    console.error("[history:list]", err);
    return Response.json(
      { error: "히스토리를 불러오지 못했습니다." },
      { status: 500 },
    );
  }
}

const NO_STORE = { "Cache-Control": "no-store" };
