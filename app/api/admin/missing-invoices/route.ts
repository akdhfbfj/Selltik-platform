import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { SheetsReadError } from "@/lib/google-sheets";
import { buildMissingInvoicesReport } from "@/lib/missing-invoices";
import { getSheetSnapshot } from "@/lib/shipments-server";

export const dynamic = "force-dynamic";

/**
 * 운영진 송장 누락 발주서: 업체별 → 발주서별 누락 건수, 보정 대기, 확인 필요.
 * /api/admin/* 는 middleware가 PIN 세션을 확인하고, 여기서도 한 번 더 확인한다.
 *   GET /api/admin/missing-invoices
 */
export async function GET() {
  if (!(await requireAuth())) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  try {
    const snap = await getSheetSnapshot();
    return NextResponse.json(
      {
        // 업체 탭을 못 읽었으면 invoices는 '종합'만으로 정해져 있다 (업체 = '업체 탭 없음')
        ...buildMissingInvoicesReport(snap.orders, snap.invoices, snap.today),
        today: snap.today,
        fetchedAt: snap.fetchedAt,
        makerTabsUsed: snap.makerTabsUsed,
        backupIncomplete: snap.backup.failed > 0,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    if (e instanceof SheetsReadError) {
      console.error(`[admin/missing-invoices] sheet read failed: ${e.code} ${e.status ?? ""} ${e.message}`);
      return NextResponse.json({ error: `시트를 읽지 못했습니다: ${e.message}` }, { status: 503 });
    }
    console.error("[admin/missing-invoices] unexpected error", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "송장 누락 정보를 불러오지 못했습니다." }, { status: 500 });
  }
}
