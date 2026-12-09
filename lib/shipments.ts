/**
 * 셀러 송장 조회 — 시트 주문 → 셀러 화면 목록 (순수 함수, DB·네트워크 없음)
 */

import { getTrackingUrl, resolveCourier } from "./courier-links";
import type { InvoiceResolution, InvoiceSource } from "./maker-tabs";
import {
  daysBetween,
  filterBySeller,
  toSellerView,
  type SellerOrderView,
  type SheetOrder,
} from "./sheet-orders";

/** 운영진 미리보기에만 붙는 정보 (셀러 응답에는 넣지 않는다) */
export interface ShipmentAdminDetail {
  invoiceSource: InvoiceSource;
  maker: string | null;
  /** '종합'과 업체 탭 송장번호가 다를 때 두 번호 */
  conflict: InvoiceResolution["conflict"];
}

export interface ShipmentItem extends SellerOrderView {
  /** 택배사 조회 링크 (모르는 택배사·송장 없음이면 null) */
  trackingUrl: string | null;
  /** 정리된 택배사 이름 (모르면 시트 표기 그대로) */
  courierLabel: string;
  /** '송장 대기'일 때만 발주일부터 지난 일수 (그 밖은 null) */
  waitingDays: number | null;
  /** 운영진 미리보기에서만 있음 */
  admin?: ShipmentAdminDetail;
}

export interface BuildShipmentOptions {
  /** resolveInvoices 결과. 없으면 '종합' 송장만 쓴다 */
  invoices?: ReadonlyMap<SheetOrder, InvoiceResolution>;
  /** true면 운영진용 상세(출처·업체·충돌 번호)를 붙인다 */
  includeAdminDetail?: boolean;
}

/**
 * 그 셀러 행만, 허용 열만, 최신 발주가 위로.
 * 정렬: 발주일 내림차순 → 같은 날은 시트에서 나중에 시작한 발주서가 위 → 발주서 안은 시트 순서.
 * 송장: '종합' 우선, 없으면 업체 탭. 두 곳 번호가 다르면 셀러에게는 '종합' 번호(발송됨),
 * 운영진 미리보기에만 두 번호(admin.conflict).
 */
export function buildShipmentList(
  orders: readonly SheetOrder[],
  sheetNames: readonly string[],
  todayIso: string,
  options: BuildShipmentOptions = {}
): ShipmentItem[] {
  const mine = filterBySeller(orders, sheetNames);

  const fileKey = (o: SheetOrder) => `${o.orderDateRaw}\u0000${o.fileName}`;
  const fileStart = new Map<string, number>();
  for (const o of mine) {
    const prev = fileStart.get(fileKey(o));
    if (prev === undefined || o.sourceRow < prev) fileStart.set(fileKey(o), o.sourceRow);
  }

  const sorted = [...mine].sort((a, b) => {
    const da = a.orderDate ?? "";
    const db = b.orderDate ?? "";
    if (da !== db) return da < db ? 1 : -1;
    const fa = fileStart.get(fileKey(a)) ?? 0;
    const fb = fileStart.get(fileKey(b)) ?? 0;
    if (fa !== fb) return fb - fa;
    return a.sourceRow - b.sourceRow;
  });

  return sorted.map((o) => {
    const res = options.invoices?.get(o);
    const effective: SheetOrder = res ? { ...o, invoiceNo: res.invoiceNo, courier: res.courier } : o;
    const view = toSellerView(effective);

    // 번호가 엇갈려도 셀러에게는 '종합' 번호 그대로 (res.invoiceNo가 '종합' 값). 차이는 운영진 상세에만
    const pending = view.status === "송장 대기";
    const days = pending && o.orderDate ? daysBetween(o.orderDate, todayIso) : null;
    const item: ShipmentItem = {
      ...view,
      trackingUrl: view.status === "발송됨" ? getTrackingUrl(effective.courier, effective.invoiceNo) : null,
      courierLabel: resolveCourier(effective.courier)?.name ?? effective.courier,
      waitingDays: days === null ? null : Math.max(0, days),
    };

    if (options.includeAdminDetail) {
      item.admin = {
        invoiceSource: res?.source ?? (view.invoiceNo ? "jonghap" : "none"),
        maker: res?.maker ?? null,
        conflict: res?.conflict ?? null,
      };
    }
    return item;
  });
}

export type ShipmentStatusFilter = "all" | SellerOrderView["status"];

export interface ShipmentFilter {
  /** YYYY-MM-DD, 포함 */
  from?: string;
  /** YYYY-MM-DD, 포함 */
  to?: string;
  product?: string;
  recipient?: string;
  status?: ShipmentStatusFilter;
  claimOnly?: boolean;
}

function includesLoose(haystack: string, needle: string): boolean {
  const n = needle.replace(/\s+/g, "").toLowerCase();
  if (!n) return true;
  return haystack.replace(/\s+/g, "").toLowerCase().includes(n);
}

/** 화면 검색 (기간·상품·수령인·상태) */
export function filterShipments<T extends ShipmentItem>(items: readonly T[], f: ShipmentFilter): T[] {
  return items.filter((it) => {
    const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(it.orderDate) ? it.orderDate : null;
    if (f.from && (!isoDate || isoDate < f.from)) return false;
    if (f.to && (!isoDate || isoDate > f.to)) return false;
    if (f.product && !includesLoose(it.productName, f.product)) return false;
    if (f.recipient && !includesLoose(it.recipientName, f.recipient)) return false;
    if (f.status && f.status !== "all" && it.status !== f.status) return false;
    if (f.claimOnly && !it.isClaim) return false;
    return true;
  });
}
