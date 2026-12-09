/**
 * 발주·송장 시트 '종합' 탭 → 주문 객체, 그리고 v2 동기화 판단용 순수 함수.
 * DB·네트워크 의존 없음. (시트 읽기는 B단계 lib/google-sheets.ts 예정)
 *
 * 시트 구조 (2026-12 확인): 머리글 1행, 월별 탭 없음. 열 A~U:
 *  A 발주일(YY.M.D 글자), B 파일, C 업체명(=셀러명), D 제품명, E 수량, F 주문자, G 수령인,
 *  H 연락처1, I 연락처2, J 우편번호, K 주소, L 배송메모, M 매입가, N 택배비, O 계,
 *  P 입금, Q 입금여부, R 발주, S 기타, T 택배사, U 송장번호
 */

import { isClaimBatch } from "./parse-order-history-csv";
import { classifyClaim, type ClaimStatus } from "./claim-status";

export type SheetCell = string | number | boolean | null | undefined;

/** 운영진 확인이 필요한 행 표시 */
export type SheetAnomaly =
  /** 업체명 칸에 파일명처럼 보이는 값('11/30클' 등) → 셀러명으로 쓰지 않음 */
  | "seller_looks_like_file"
  /** 채우기 후에도 업체명이 비어 있음 */
  | "seller_missing"
  /** 발주일을 날짜로 바꾸지 못함 */
  | "date_unparsed";

export interface SheetOrder {
  /** 발주일 원문 (예: '26.11.2') */
  orderDateRaw: string;
  /** 발주일 YYYY-MM-DD. 바꾸지 못하면 null (anomalies에 date_unparsed) */
  orderDate: string | null;
  fileName: string;
  /** 셀러명으로 인정된 값. 이상 값이면 '' */
  sellerName: string;
  /** 업체명 칸 원문 (채우기 반영) */
  sellerNameRaw: string;
  productName: string;
  quantity: number | null;
  ordererName: string;
  recipientName: string;
  phone1: string;
  phone2: string;
  postalCode: string;
  address: string;
  shippingMemo: string;
  purchasePrice: number | null;
  shippingFee: number | null;
  total: number | null;
  deposit: number | null;
  depositStatus: string;
  orderFlag: string;
  etc: string;
  courier: string;
  invoiceNo: string;
  /** 파일명에 '클'이 들어간 묶음 = 클레임 행 */
  isClaim: boolean;
  /** 업체명이 '셀틱' = 내부 주문. 셀러 화면에서 제외 */
  isInternal: boolean;
  anomalies: SheetAnomaly[];
  /**
   * 같은 파일 안에서 (수령인, 제품명, 연락처1)이 같은 행 중 몇 번째인지 (1부터).
   * 다른 행이 끼어들거나 빠져도 바뀌지 않도록 "같은 내용 중 순번"으로 센다.
   */
  seqInFile: number;
  /** makeRowKey 결과 */
  rowKey: string;
  /** 넘겨받은 rows 배열 기준 1부터 시작하는 위치 (디버깅·운영진 확인용, 키에는 안 씀) */
  sourceRow: number;
}

const COL = {
  orderDate: 0,
  fileName: 1,
  sellerName: 2,
  productName: 3,
  quantity: 4,
  ordererName: 5,
  recipientName: 6,
  phone1: 7,
  phone2: 8,
  postalCode: 9,
  address: 10,
  shippingMemo: 11,
  purchasePrice: 12,
  shippingFee: 13,
  total: 14,
  deposit: 15,
  depositStatus: 16,
  orderFlag: 17,
  etc: 18,
  courier: 19,
  invoiceNo: 20,
} as const;

const COLUMN_COUNT = 21;

const INTERNAL_SELLER_NAME = "셀틱";

function cellText(row: readonly SheetCell[], index: number): string {
  const v = row[index];
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

/** "12,000", "₩12,000", "12000원", 12000 → 12000. 빈칸·숫자 아님 → null */
export function parseSheetNumber(value: SheetCell): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = value.replace(/[,\s₩원]/g, "");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/**
 * 시트 발주일 글자 → YYYY-MM-DD.
 * '26.11.2', '26. 11. 2', '26.11.2.', '2026.11.2' 허용. 없는 날짜(26.2.30)·다른 형식 → null
 */
export function parseSheetDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{2}|\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?$/);
  if (!m) return null;
  const year = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** 업체명 칸 값이 파일명처럼 보이는지 ('11/30클', '12/1A', '26.11.2' 등 날짜 토큰으로 시작) */
export function looksLikeFileName(value: string): boolean {
  const s = value.trim();
  return /^\d{1,2}\/\d{1,2}/.test(s) || /^\d{2,4}\.\d{1,2}\.\d{1,2}/.test(s);
}

function isEmptyRow(row: readonly SheetCell[]): boolean {
  for (let i = 0; i < COLUMN_COUNT; i++) {
    if (cellText(row, i) !== "") return false;
  }
  return true;
}

function isHeaderRow(row: readonly SheetCell[]): boolean {
  return cellText(row, COL.orderDate) === "발주일";
}

/** 키·비교용: 모든 공백·하이픈 제거, 영문 소문자 */
export function normalizeKeyPart(value: string): string {
  return value.replace(/[\s\-‐‑–—]/g, "").toLowerCase();
}

/** 송장번호 비교용: 공백·하이픈 제거 */
export function normalizeInvoiceNo(value: string): string {
  return value.replace(/[\s\-‐‑–—]/g, "");
}

type KeyFields = Pick<SheetOrder, "fileName" | "recipientName" | "productName" | "phone1" | "seqInFile">;

function duplicateGroupKey(o: Omit<KeyFields, "seqInFile">): string {
  return [o.fileName, o.recipientName, o.productName, o.phone1].map(normalizeKeyPart).join("|");
}

/** 파일명 + 수령인 + 제품명 + 연락처1 + 같은 파일 안 순번 → 고정 키 */
export function makeRowKey(order: KeyFields): string {
  return `${duplicateGroupKey(order)}|${order.seqInFile}`;
}

function normalizeSellerName(name: string): string {
  return name.replace(/\s+/g, "").toLowerCase();
}

/**
 * '종합' 탭 행 → 주문 배열.
 * - 발주일·파일·업체명은 같은 발주서 첫 줄에만 있으므로 아래로 채운다.
 *   파일 칸이 새로 나오면 새 발주서로 본다. 업체명은 발주서를 넘어 이어 채우지 않는다
 *   (업체명이 빈 새 발주서가 앞 셀러로 잘못 붙는 것을 막기 위함).
 * - 완전히 빈 행과 머리글 행(A열 '발주일')은 건너뛴다.
 */
export function parseJonghap(rows: readonly (readonly SheetCell[])[]): SheetOrder[] {
  const out: SheetOrder[] = [];
  const seqCounter = new Map<string, number>();

  let curDate = "";
  let curFile = "";
  let curSeller = "";

  rows.forEach((row, i) => {
    if (!row || isEmptyRow(row) || isHeaderRow(row)) return;

    const date = cellText(row, COL.orderDate);
    const file = cellText(row, COL.fileName);
    const seller = cellText(row, COL.sellerName);

    if (file) {
      // 새 발주서 시작
      curFile = file;
      curSeller = seller;
      if (date) curDate = date;
    } else {
      if (date) curDate = date;
      if (seller) curSeller = seller;
    }

    const anomalies: SheetAnomaly[] = [];
    let sellerName = curSeller;
    if (curSeller && looksLikeFileName(curSeller)) {
      anomalies.push("seller_looks_like_file");
      sellerName = "";
    } else if (!curSeller) {
      anomalies.push("seller_missing");
    }

    const orderDate = parseSheetDate(curDate);
    if (!orderDate) anomalies.push("date_unparsed");

    const base = {
      fileName: curFile,
      recipientName: cellText(row, COL.recipientName),
      productName: cellText(row, COL.productName),
      phone1: cellText(row, COL.phone1),
    };
    const groupKey = duplicateGroupKey(base);
    const seqInFile = (seqCounter.get(groupKey) ?? 0) + 1;
    seqCounter.set(groupKey, seqInFile);

    out.push({
      orderDateRaw: curDate,
      orderDate,
      fileName: curFile,
      sellerName,
      sellerNameRaw: curSeller,
      productName: base.productName,
      quantity: parseSheetNumber(row[COL.quantity]),
      ordererName: cellText(row, COL.ordererName),
      recipientName: base.recipientName,
      phone1: base.phone1,
      phone2: cellText(row, COL.phone2),
      postalCode: cellText(row, COL.postalCode),
      address: cellText(row, COL.address),
      shippingMemo: cellText(row, COL.shippingMemo),
      purchasePrice: parseSheetNumber(row[COL.purchasePrice]),
      shippingFee: parseSheetNumber(row[COL.shippingFee]),
      total: parseSheetNumber(row[COL.total]),
      deposit: parseSheetNumber(row[COL.deposit]),
      depositStatus: cellText(row, COL.depositStatus),
      orderFlag: cellText(row, COL.orderFlag),
      etc: cellText(row, COL.etc),
      courier: cellText(row, COL.courier),
      invoiceNo: cellText(row, COL.invoiceNo),
      isClaim: isClaimBatch(curFile),
      isInternal: normalizeSellerName(sellerName) === INTERNAL_SELLER_NAME,
      anomalies,
      seqInFile,
      rowKey: makeRowKey({ ...base, seqInFile }),
      sourceRow: i + 1,
    });
  });

  return out;
}

// ── 변경 분류 ──────────────────────────────────────────────

export type ChangeKind = "auto" | "review" | "same";

/** 비교 대상 필드 — 시트 원문에 해당하는 값만 (파생값·키·위치 제외) */
export type ComparableField =
  | "orderDateRaw" | "fileName" | "sellerNameRaw" | "productName" | "quantity"
  | "ordererName" | "recipientName" | "phone1" | "phone2" | "postalCode" | "address"
  | "shippingMemo" | "purchasePrice" | "shippingFee" | "total" | "deposit"
  | "depositStatus" | "orderFlag" | "etc" | "courier" | "invoiceNo";

export interface FieldChange {
  field: ComparableField;
  before: string | number | null;
  after: string | number | null;
  kind: Exclude<ChangeKind, "same">;
}

const COMPARABLE_FIELDS: ComparableField[] = [
  "orderDateRaw", "fileName", "sellerNameRaw", "productName", "quantity", "ordererName",
  "recipientName", "phone1", "phone2", "postalCode", "address", "shippingMemo",
  "purchasePrice", "shippingFee", "total", "deposit", "depositStatus", "orderFlag",
  "etc", "courier", "invoiceNo",
];

/** 바뀌면 운영진 확인이 필요한 필드 */
const REVIEW_FIELDS = new Set<ComparableField>([
  "quantity", "productName", "purchasePrice", "shippingFee", "total", "recipientName",
  // 셀러가 바뀌면 다른 셀러 화면에 보이게 되므로 반드시 확인
  "sellerNameRaw",
]);

function normalizeForCompare(field: ComparableField, v: string | number | null): string | number | null {
  if (v === null || typeof v === "number") return v;
  if (field === "invoiceNo") return normalizeInvoiceNo(v);
  return v.trim().replace(/\s+/g, " ");
}

function isBlank(v: string | number | null): boolean {
  return v === null || v === "";
}

/** 저장본과 현재 시트 행의 달라진 필드 목록 (각 필드에 auto / review 표시) */
export function diffOrders(saved: SheetOrder, current: SheetOrder): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of COMPARABLE_FIELDS) {
    const before = normalizeForCompare(field, saved[field]);
    const after = normalizeForCompare(field, current[field]);
    if (before === after) continue;

    let kind: FieldChange["kind"];
    if (field === "courier" || field === "invoiceNo") {
      // 비어 있던 것이 채워짐 → 자동, 다른 값으로 바뀜·지워짐 → 확인
      kind = isBlank(before) ? "auto" : "review";
    } else if (REVIEW_FIELDS.has(field)) {
      kind = "review";
    } else {
      // 입금여부, 배송메모, 기타 등 — 기록만 갱신
      kind = "auto";
    }
    changes.push({ field, before: saved[field], after: current[field], kind });
  }
  return changes;
}

/**
 * 같은 rowKey의 저장본과 현재 행 비교.
 * - review 필드가 하나라도 바뀌면 'review' (auto 변경이 함께 있어도)
 * - 그 밖의 변경만 있으면 'auto'
 * - 변경 없음 'same'
 * 시트에서 행이 사라진 경우는 이 함수의 대상이 아니다 (삭제를 만들지 않음).
 */
export function classifyChange(saved: SheetOrder, current: SheetOrder): ChangeKind {
  const changes = diffOrders(saved, current);
  if (changes.length === 0) return "same";
  return changes.some((c) => c.kind === "review") ? "review" : "auto";
}

export interface MatchedPair {
  saved: SheetOrder;
  current: SheetOrder;
  /** key: 같은 rowKey / invoice·phone1: 키는 다르지만 같은 파일 안에서 송장번호·연락처1로 짝지음 */
  matchedBy: "key" | "invoice" | "phone1";
  /** key로 짝지은 경우 classifyChange 결과, 그 밖은 항상 'review' */
  kind: ChangeKind;
  changes: FieldChange[];
  /** 짝 후보가 여러 개였음 (운영진이 짝이 맞는지 봐야 함) */
  ambiguous: boolean;
}

export interface MatchResult {
  pairs: MatchedPair[];
  /** 저장본에 없던 새 행 → 그대로 추가 */
  added: SheetOrder[];
  /** 시트에서 사라진 저장 행 → 정상 (백업 후 비움 등). 삭제하지 않는다 */
  missing: SheetOrder[];
}

/**
 * 저장본과 현재 시트를 짝짓는다.
 * 1) rowKey가 같으면 짝 → classifyChange
 * 2) 남은 행끼리 같은 파일 안에서 송장번호가 같으면 짝 → review
 * 3) 그래도 남은 행끼리 같은 파일 안에서 연락처1이 같으면 짝 → review
 *    (수령인·제품명이 고쳐져 키가 바뀐 경우를 잡기 위함)
 */
export function matchOrders(
  saved: readonly SheetOrder[],
  current: readonly SheetOrder[]
): MatchResult {
  const pairs: MatchedPair[] = [];
  const savedByKey = new Map<string, SheetOrder>();
  for (const s of saved) savedByKey.set(s.rowKey, s);

  const usedSaved = new Set<SheetOrder>();
  const leftCurrent: SheetOrder[] = [];

  for (const c of current) {
    const s = savedByKey.get(c.rowKey);
    if (s && !usedSaved.has(s)) {
      usedSaved.add(s);
      pairs.push({
        saved: s, current: c, matchedBy: "key",
        kind: classifyChange(s, c), changes: diffOrders(s, c), ambiguous: false,
      });
    } else {
      leftCurrent.push(c);
    }
  }

  const fallbacks: { by: "invoice" | "phone1"; value: (o: SheetOrder) => string }[] = [
    { by: "invoice", value: (o) => normalizeInvoiceNo(o.invoiceNo) },
    { by: "phone1", value: (o) => normalizeKeyPart(o.phone1) },
  ];

  let remaining = leftCurrent;
  for (const fb of fallbacks) {
    const next: SheetOrder[] = [];
    for (const c of remaining) {
      const v = fb.value(c);
      const file = normalizeKeyPart(c.fileName);
      const candidates = v
        ? saved.filter(
            (s) => !usedSaved.has(s) && normalizeKeyPart(s.fileName) === file && fb.value(s) === v
          )
        : [];
      if (candidates.length === 0) {
        next.push(c);
        continue;
      }
      const s = candidates[0];
      usedSaved.add(s);
      pairs.push({
        saved: s, current: c, matchedBy: fb.by,
        kind: "review", changes: diffOrders(s, c), ambiguous: candidates.length > 1,
      });
    }
    remaining = next;
  }

  return {
    pairs,
    added: remaining,
    missing: saved.filter((s) => !usedSaved.has(s)),
  };
}

// ── 송장 대기 기간 ──────────────────────────────────────────

/** 한국 시간 기준 오늘 YYYY-MM-DD */
export function todayKstIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** YYYY-MM-DD 두 날짜 사이 일수 (to - from). 형식이 아니면 null */
export function daysBetween(fromIso: string, toIso: string): number | null {
  const parse = (s: string) => {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  };
  const a = parse(fromIso);
  const b = parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export type PendingAgeBucket = "2일 이내" | "3~7일" | "8일 이상" | "날짜 없음";

/** 발주일 기준 경과 일수 구간. 미래 날짜는 0일로 본다 */
export function pendingAgeBucket(orderDate: string | null, todayIso: string): PendingAgeBucket {
  const days = orderDate ? daysBetween(orderDate, todayIso) : null;
  if (days === null) return "날짜 없음";
  if (days <= 2) return "2일 이내";
  if (days <= 7) return "3~7일";
  return "8일 이상";
}

// ── 셀러 범위 ──────────────────────────────────────────────

function sellerNameSet(sellerNames: readonly string[]): Set<string> {
  return new Set(
    sellerNames
      .map(normalizeSellerName)
      .filter((n) => n !== "" && n !== INTERNAL_SELLER_NAME)
  );
}

/**
 * 셀러 표기 목록(한 셀러의 여러 표기)과 정확히 일치하는 행만.
 * 부분 일치는 허용하지 않는다. 내부 주문('셀틱')·업체명 이상 행은 항상 제외.
 */
export function filterBySeller<T extends Pick<SheetOrder, "sellerName" | "isInternal">>(
  orders: readonly T[],
  sellerNames: readonly string[]
): T[] {
  const names = sellerNameSet(sellerNames);
  if (names.size === 0) return [];
  return orders.filter((o) => {
    if (o.isInternal) return false;
    const n = normalizeSellerName(o.sellerName);
    return n !== "" && names.has(n);
  });
}

/** 송장 있으면 발송됨. 없으면 클레임 행은 '클레임 처리 중'(경과 경고 없음), 그 밖은 '송장 대기' */
export type SellerShipmentStatus = "발송됨" | "송장 대기" | "클레임 처리 중";

export function sellerShipmentStatus(order: Pick<SheetOrder, "invoiceNo" | "isClaim">): SellerShipmentStatus {
  if (normalizeInvoiceNo(order.invoiceNo)) return "발송됨";
  return order.isClaim ? "클레임 처리 중" : "송장 대기";
}

export interface SellerOrderView {
  /** YYYY-MM-DD, 바꾸지 못했으면 원문 */
  orderDate: string;
  fileName: string;
  productName: string;
  quantity: number | null;
  recipientName: string;
  courier: string;
  invoiceNo: string;
  status: SellerShipmentStatus;
  /** 클레임(교환 재발송 등) 행 */
  isClaim: boolean;
  /** 클레임 행만: 상태 문구 (기타 칸 원문은 넣지 않음) */
  claim: Pick<ClaimStatus, "kind" | "stage" | "label"> | null;
}

/** 셀러 화면용: 허용 열만 새 객체로 복사 (매입가·연락처·주소·업체명 등은 넣지 않음) */
export function toSellerView(order: SheetOrder): SellerOrderView {
  return {
    orderDate: order.orderDate ?? order.orderDateRaw,
    fileName: order.fileName,
    productName: order.productName,
    quantity: order.quantity,
    recipientName: order.recipientName,
    courier: order.courier,
    invoiceNo: order.invoiceNo,
    status: sellerShipmentStatus(order),
    isClaim: order.isClaim,
    claim: order.isClaim ? claimStatusOf(order) : null,
  };
}

/** 클레임 행 상태 (기타·발주·입금 칸 기준, lib/claim-status.ts) */
export function claimStatusOf(order: Pick<SheetOrder, "etc" | "orderFlag" | "deposit">): ClaimStatus {
  return classifyClaim({ etc: order.etc, orderFlag: order.orderFlag, deposit: order.deposit });
}

/** 셀러 화면 목록 = 셀러 범위로 거른 뒤 허용 열만 */
export function buildSellerViews(
  orders: readonly SheetOrder[],
  sellerNames: readonly string[]
): SellerOrderView[] {
  return filterBySeller(orders, sellerNames).map(toSellerView);
}

/**
 * 송장번호로 원주문 찾기 (클레임 자동 채움용, 서버 전용).
 * 한 송장에 여러 상품이 묶일 수 있어 배열로 돌려준다.
 * 해당 셀러의 행만 대상으로 하므로, 다른 셀러·내부 주문의 송장이면 빈 배열.
 */
export function findByInvoice(
  orders: readonly SheetOrder[],
  invoiceNo: string,
  sellerNames: readonly string[]
): SheetOrder[] {
  const target = normalizeInvoiceNo(invoiceNo);
  if (!target) return [];
  return filterBySeller(orders, sellerNames).filter(
    (o) => normalizeInvoiceNo(o.invoiceNo) === target
  );
}
