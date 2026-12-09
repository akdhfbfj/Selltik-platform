import { NextResponse } from "next/server";
import { requireSellerShop } from "@/lib/seller";
import { SheetsReadError } from "@/lib/google-sheets";
import { getShipmentsForShopName } from "@/lib/shipments-server";

export const dynamic = "force-dynamic";

/**
 * 셀러 송장 조회 (읽기 전용).
 * 셀러는 로그인 세션으로만 정한다 — 요청의 쿼리·본문은 읽지 않는다.
 */
export async function GET() {
  const shop = await requireSellerShop();
  if (!shop) {
    return NextResponse.json({ error: "셀러 로그인이 필요합니다." }, { status: 401 });
  }

  try {
    // 셀러 응답: 목록·시각·백업 일부 못 읽음 여부만 (운영진 상세·업체명·시트 표기는 넣지 않음)
    const { shipments, fetchedAt, backupIncomplete } = await getShipmentsForShopName(shop.name, "seller");
    return NextResponse.json(
      { shipments, fetchedAt, backupIncomplete },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    // 서버 로그에는 원인 코드만 (SheetsReadError 메시지에는 키가 들어가지 않음)
    if (e instanceof SheetsReadError) {
      console.error(`[shipments] sheet read failed: ${e.code} ${e.status ?? ""} ${e.message}`);
    } else {
      console.error("[shipments] unexpected error", e instanceof Error ? e.message : e);
    }
    return NextResponse.json(
      { error: "송장 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요." },
      { status: 503 }
    );
  }
}
