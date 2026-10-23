import type { NextRequest, NextResponse } from "next/server";
import { OwnerIdSchema } from "./types";

/** 계정 없이 "내 히스토리"를 가르는 익명 id 쿠키. 배포 URL을 여러 사람이 열어도 서로의 기록이 섞이지 않게. */
export const OWNER_COOKIE = "mps_owner";

export function readOwnerId(request: NextRequest): string | null {
  const value = request.cookies.get(OWNER_COOKIE)?.value;
  return value && OwnerIdSchema.safeParse(value).success ? value : null;
}

export function setOwnerCookie(response: NextResponse, ownerId: string): void {
  response.cookies.set(OWNER_COOKIE, ownerId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}
