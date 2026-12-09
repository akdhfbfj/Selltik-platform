/**
 * 셀러 송장 조회 — 시트 주문 → 셀러 화면 목록 (순수 함수, DB·네트워크 없음)
 */

import { getTrackingLinks, getTrackingUrl, resolveCourier, type TrackingLink } from "./courier-links";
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
  /** 업체 탭 번호가 다른 셀러 주문에도 걸려 셀러에게 보여 주지 않은 번호 */
  duplicateMakerInvoice: InvoiceResolution["duplicateMakerInvoice"];
  /** '종합' 번호가 다른 셀러·다른 수령인 주문에도 걸려 셀러에게 보여 주지 않은 번호 */
  duplicateJonghapInvoice: InvoiceResolution["duplicateJonghapInvoice"];
  /** 한 칸에 번호 여러 개 */
  multipleNumbers: boolean;
  /** '종합' 송장 칸 값이 송장번호 모양이 아님 (칸 밀림 등) — 셀러에게는 쓰지 않음 */
  malformedJonghapInvoice: boolean;
}

export interface ShipmentItem extends SellerOrderView {
  /** 택배사 조회 링크 (모르는 택배사·송장 없음이면 null) */
  trackingUrl: string | null;
  /** 번호별 조회 링크 (한 칸에 번호가 여러 개면 각각, '발송됨'이 아니면 []) */
  trackingLinks: TrackingLink[];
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

/** 발주일 내림차순, 같은 날 안에서는 '종합' 시트 행 순서 그대로 */
export function compareNewestDateThenSheetOrder(
  a: Pick<SheetOrder, "orderDate" | "sourceRow">,
  b: Pick<SheetOrder, "orderDate" | "sourceRow">
): number {
  const da = a.orderDate ?? "";
  const db = b.orderDate ?? "";
  if (da !== db) return da < db ? 1 : -1;
  return a.sourceRow - b.sourceRow;
}

/**
 * 그 셀러 행만, 허용 열만, 최신 발주가 위로.
 * 정렬: 발주일 내림차순 → 같은 날은 '종합' 시트 행 순서 그대로 (발주서 A·B 순서도 시트 순서).
 * 송장: '종합' 우선, 없으면 업체 탭. 두 곳 번호가 다르면 셀러에게는 '종합' 번호(발송됨),
 * 운영진 미리보기에만 두 번호(admin.conflict).
 * 업체 탭 번호가 다른 셀러 주문에도 걸린 경우는 셀러에게 '송장 대기'(resolveInvoices에서 막음).
 */
export function buildShipmentList(
  orders: readonly SheetOrder[],
  sheetNames: readonly string[],
  todayIso: string,
  options: BuildShipmentOptions = {}
): ShipmentItem[] {
  const mine = filterBySeller(orders, sheetNames);
  const sorted = [...mine].sort(compareNewestDateThenSheetOrder);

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
      trackingLinks: view.status === "발송됨" ? getTrackingLinks(effective.courier, effective.invoiceNo) : [],
      courierLabel: courierLabelFor(effective.courier),
      waitingDays: days === null ? null : Math.max(0, days),
    };

    if (options.includeAdminDetail) {
      item.admin = {
        invoiceSource: res?.source ?? (view.invoiceNo ? "jonghap" : "none"),
        maker: res?.maker ?? null,
        conflict: res?.conflict ?? null,
        duplicateMakerInvoice: res?.duplicateMakerInvoice ?? null,
        duplicateJonghapInvoice: res?.duplicateJonghapInvoice ?? null,
        multipleNumbers: res?.multipleNumbers ?? false,
        malformedJonghapInvoice: res?.malformedJonghapInvoice ?? false,
      };
    }
    return item;
  });
}

/**
 * 화면용 택배사 이름: 아는 택배사면 정식 이름, 모르면 짧은 표기만 그대로.
 * 칸이 밀려 주소 등 긴 값이 들어간 경우 셀러 화면에 내보내지 않는다.
 */
export function courierLabelFor(courier: string): string {
  const known = resolveCourier(courier);
  if (known) return known.name;
  const t = courier.trim();
  return t.length <= 10 && !/\d{3,}/.test(t) ? t : "";
}

/**
 * 발주서 제목: '26.12.8.A 유승은' → '12/8 유승은A', '26.12.8. 모두다해' → '12/8 모두다해'.
 * 다른 형태('11/30클' 등)는 그대로.
 */
export function formatOrderSheetTitle(fileName: string): string {
  const m = fileName.trim().match(/^\d{2}\.(\d{1,2})\.(\d{1,2})\.?\s*([A-Za-z])?\s+(.+)$/);
  if (!m) return fileName.trim();
  const [, month, day, letter, rest] = m;
  return `${Number(month)}/${Number(day)} ${rest.trim()}${letter ? letter.toUpperCase() : ""}`;
}

/** 같은 발주서(발주일 + 파일)가 이어지는 묶음 */
export interface OrderSheetGroup<T> {
  key: string;
  title: string;
  items: T[];
}

/** 정렬된 목록을 이어지는 발주서 단위로 묶는다 (순서 유지) */
export function groupByOrderSheet<T extends Pick<SellerOrderView, "orderDate" | "fileName">>(
  items: readonly T[]
): OrderSheetGroup<T>[] {
  const groups: OrderSheetGroup<T>[] = [];
  for (const it of items) {
    const key = `${it.orderDate}\u0000${it.fileName}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(it);
    else groups.push({ key, title: formatOrderSheetTitle(it.fileName), items: [it] });
  }
  return groups;
}

/** 'claim' = 클레임 탭 (날짜 조건 없이 전체 클레임) */
export type ShipmentStatusFilter = "all" | "claim" | SellerOrderView["status"];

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

// ── 화면 검색 조건 → 필터 ('조회' 버튼을 눌렀을 때만 적용) ──────────

export interface ShipmentSearch {
  /** 수령인 이름 */
  recipient: string;
  /** 하루 조회 일자 YYYY-MM-DD. ""이면 목록의 최근 일자 */
  date: string;
  /** '조회 기간 설정'을 켰을 때만. 빈 값은 그쪽 끝 제한 없음 */
  range: { from: string; to: string } | null;
  /** 상품명 (기간 설정 안에서 선택) */
  product: string;
}

export const EMPTY_SEARCH: ShipmentSearch = { recipient: "", date: "", range: null, product: "" };

/** 목록에서 가장 늦은 발주일 (날짜로 못 바꾼 행 제외) */
export function latestOrderDate(items: readonly Pick<ShipmentItem, "orderDate">[]): string | null {
  let max: string | null = null;
  for (const it of items) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(it.orderDate) && (max === null || it.orderDate > max)) max = it.orderDate;
  }
  return max;
}

/** YYYY-MM-DD에 달 더하기 (말일 넘치면 그 달 말일로) */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export type SearchMode = "day" | "recent_month" | "range";

export interface ResolvedSearch {
  filter: ShipmentFilter;
  mode: SearchMode;
  from: string;
  to: string;
}

/**
 * 검색 조건 해석:
 *  - 기간 설정을 켰으면 그 기간 (이름·상품은 함께 적용)
 *  - 이름이 있으면 최근 1개월 (오늘 기준, 하루 일자는 쓰지 않음)
 *  - 그 밖은 하루: 고른 일자, 없으면 목록의 최근 일자
 */
export function resolveSearch(
  search: ShipmentSearch,
  items: readonly Pick<ShipmentItem, "orderDate">[],
  todayIso: string
): ResolvedSearch {
  const recipient = search.recipient.trim();
  const product = search.product.trim();
  if (search.range) {
    const { from, to } = search.range;
    return { mode: "range", from, to, filter: { from: from || undefined, to: to || undefined, recipient, product } };
  }
  if (recipient) {
    const from = addMonthsIso(todayIso, -1);
    return { mode: "recent_month", from, to: todayIso, filter: { from, to: todayIso, recipient, product } };
  }
  const day = search.date || latestOrderDate(items) || todayIso;
  return { mode: "day", from: day, to: day, filter: { from: day, to: day, product } };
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
    if (f.status === "claim") {
      if (!it.isClaim) return false;
    } else if (f.status && f.status !== "all" && it.status !== f.status) return false;
    if (f.claimOnly && !it.isClaim) return false;
    return true;
  });
}

/**
 * 화면 목록: 클레임 탭은 날짜 조건 없이 전체 클레임(이름·상품 조건은 적용),
 * 그 밖의 탭은 조회 조건(날짜 포함) 결과에서 상태로 거른다.
 */
export function selectShipmentView<T extends ShipmentItem>(
  items: readonly T[],
  resolved: ResolvedSearch,
  status: ShipmentStatusFilter
): T[] {
  if (status === "claim") {
    const { recipient, product } = resolved.filter;
    return filterShipments(items, { recipient, product, status: "claim" });
  }
  return filterShipments(filterShipments(items, resolved.filter), { status });
}
