/**
 * 운영진 클레임 현황 (순수 함수). '종합'의 클레임 행(파일명 '클')만, 셀틱 내부 제외.
 * 셀러 화면이 아니므로 기타 칸 원문·업체명을 포함한다 (운영진 API로만 나감).
 */

import type { ClaimKind, ReturnStage } from "./claim-status";
import { NO_MAKER_TAB, type InvoiceResolution } from "./maker-tabs";
import { shopNameForSheetLabel } from "./seller-aliases";
import { claimStatusOf, daysBetween, type SheetOrder } from "./sheet-orders";
import { formatOrderSheetTitle } from "./shipments";

export interface AdminClaimItem {
  /** YYYY-MM-DD, 못 바꾸면 원문 */
  orderDate: string;
  fileName: string;
  sheetTitle: string;
  /** DB 셀러명 (표에 없으면 시트 표기) */
  seller: string;
  /** 업체 탭 이름, 없으면 '업체 탭 없음' */
  maker: string;
  productName: string;
  quantity: number | null;
  recipientName: string;
  kind: ClaimKind;
  stage: ReturnStage | null;
  label: string;
  /** 기타(S) 원문 */
  etc: string;
  /** 발주(R) 원문 */
  orderFlag: string;
  invoiceNo: string;
  /** 발주일부터 지난 날 (날짜 없으면 null) */
  elapsedDays: number | null;
  sourceRow: number;
}

/** 클레임 목록: 오래된 순 (같은 날은 시트 순서) */
export function buildClaimList(
  orders: readonly SheetOrder[],
  invoices: ReadonlyMap<SheetOrder, InvoiceResolution> | null,
  todayIso: string
): AdminClaimItem[] {
  return orders
    .filter((o) => o.isClaim && !o.isInternal)
    .map((o) => {
      const status = claimStatusOf(o);
      const res = invoices?.get(o);
      const days = o.orderDate ? daysBetween(o.orderDate, todayIso) : null;
      return {
        orderDate: o.orderDate ?? o.orderDateRaw,
        fileName: o.fileName,
        sheetTitle: formatOrderSheetTitle(o.fileName),
        seller: shopNameForSheetLabel(o.sellerName || o.sellerNameRaw) || "(업체명 없음)",
        maker: res?.maker ?? NO_MAKER_TAB,
        productName: o.productName,
        quantity: o.quantity,
        recipientName: o.recipientName,
        kind: status.kind,
        stage: status.stage,
        label: status.label,
        etc: o.etc,
        orderFlag: o.orderFlag,
        invoiceNo: res?.invoiceNo ?? o.invoiceNo,
        elapsedDays: days === null ? null : Math.max(0, days),
        sourceRow: o.sourceRow,
      };
    })
    .sort((a, b) => {
      if (a.orderDate !== b.orderDate) return a.orderDate < b.orderDate ? -1 : 1;
      return a.sourceRow - b.sourceRow;
    });
}

/** 값별 건수 (많은 순) */
export function countBy<T>(items: readonly T[], key: (item: T) => string): { value: string; count: number }[] {
  const m = new Map<string, number>();
  for (const it of items) m.set(key(it), (m.get(key(it)) ?? 0) + 1);
  return [...m].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "ko"));
}
