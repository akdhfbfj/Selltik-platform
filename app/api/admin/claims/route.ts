import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { buildClaimList } from "@/lib/claims";
import { SheetsReadError } from "@/lib/google-sheets";
import { getSheetSnapshot } from "@/lib/shipments-server";

export const dynamic = "force-dynamic";

/**
 * 운영진 클레임 현황: '종합' 클레임 행 전체 (오래된 순).
 * /api/admin/* 는 middleware가 PIN 세션을 확인하고, 여기서도 한 번 더 확인한다.
 *   GET /api/admin/claims
 */
export async function GET() {
  if (!(await requireAuth())) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  try {
    const snap = await getSheetSnapshot();
    return NextResponse.json(
      {
        claims: buildClaimList(snap.orders, snap.invoices, snap.today),
        today: snap.today,
        fetchedAt: snap.fetchedAt,
        makerTabsUsed: snap.makerTabsUsed,
        backupIncomplete: snap.backup.failed > 0,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    if (e instanceof SheetsReadError) {
      console.error(`[admin/claims] sheet read failed: ${e.code} ${e.status ?? ""} ${e.message}`);
      return NextResponse.json({ error: `시트를 읽지 못했습니다: ${e.message}` }, { status: 503 });
    }
    console.error("[admin/claims] unexpected error", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "클레임 정보를 불러오지 못했습니다." }, { status: 500 });
  }
}
