import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { SheetsReadError } from "@/lib/google-sheets";
import { getShopById } from "@/lib/shops";
import { getShipmentsForShopName } from "@/lib/shipments-server";

export const dynamic = "force-dynamic";

/**
 * 운영진 미리보기: 고른 셀러가 /seller/shipments에서 보는 것과 같은 목록.
 * /api/admin/* 는 middleware가 PIN 세션을 확인하고, 여기서도 한 번 더 확인한다.
 *   GET /api/admin/shipments?shopId=...
 */
export async function GET(request: Request) {
  if (!(await requireAuth())) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const shopId = new URL(request.url).searchParams.get("shopId")?.trim();
  if (!shopId) {
    return NextResponse.json({ error: "셀러를 선택하세요." }, { status: 400 });
  }

  const shop = await getShopById(shopId);
  if (!shop) {
    return NextResponse.json({ error: "셀러를 찾을 수 없습니다." }, { status: 404 });
  }

  try {
    const result = await getShipmentsForShopName(shop.name, "admin");
    return NextResponse.json(
      { shop: { id: shop.id, name: shop.name }, ...result },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    if (e instanceof SheetsReadError) {
      console.error(`[admin/shipments] sheet read failed: ${e.code} ${e.status ?? ""} ${e.message}`);
      return NextResponse.json({ error: `시트를 읽지 못했습니다: ${e.message}` }, { status: 503 });
    }
    console.error("[admin/shipments] unexpected error", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "송장 정보를 불러오지 못했습니다." }, { status: 500 });
  }
}
