/**
 * 발주·송장 시트의 업체별 탭(퍼스트, 히트컴퍼니 …)으로 '종합' 행의 업체를 정한다. 순수 함수.
 * 기존 자동화가 '종합' 주문을 업체 탭으로 나눠 넣으므로, 파일명 + 수령인 + 제품명으로 맞춘다.
 *
 * 업체 탭 구조 (2026-12 확인)
 * - 대부분 '종합'과 같은 A~U. 일부(지노, 따수운테이블)는 열 순서가 달라 머리글 이름으로 열을 찾는다.
 * - 머리글이 1행 또는 2행.
 * - 숨김 탭, '사본'·'원본'·'(aside)'가 붙은 탭은 쓰지 않는다.
 */

import type { SheetCell } from "./sheet-orders";
import { normalizeInvoiceNo, normalizeKeyPart } from "./sheet-orders";

export interface TabInfo {
  title: string;
  hidden: boolean;
}

/** 업체 탭으로 쓸 탭만: 업체명 목록에 정확히 있는 제목, 숨김·사본·원본·(aside) 제외 */
export function selectMakerTabs(tabs: readonly TabInfo[], makerNames: readonly string[]): string[] {
  const makers = new Set(makerNames.map((m) => m.trim()).filter(Boolean));
  return tabs
    .filter((t) => !t.hidden)
    .filter((t) => !/사본|원본|\(aside\)/i.test(t.title))
    .filter((t) => makers.has(t.title.trim()))
    .map((t) => t.title);
}

export interface MakerTabColumns {
  headerRow: number; // 0부터
  fileName: number;
  recipientName: number;
  productName: number;
  orderDate: number | null;
  courier: number | null;
  invoiceNo: number | null;
}

function cell(row: readonly SheetCell[] | undefined, i: number | null): string {
  if (!row || i === null || i < 0) return "";
  const v = row[i];
  return v === null || v === undefined ? "" : String(v).trim();
}

/** 앞 5행에서 머리글('파일', '수령인', '제품명'이 모두 있는 행)을 찾아 열 위치를 정한다 */
export function detectMakerTabColumns(rows: readonly (readonly SheetCell[])[]): MakerTabColumns | null {
  for (let r = 0; r < Math.min(5, rows.length); r++) {
    const names = (rows[r] ?? []).map((c) => String(c ?? "").replace(/\s+/g, ""));
    const find = (label: string) => {
      const i = names.indexOf(label);
      return i >= 0 ? i : null;
    };
    const fileName = find("파일");
    const recipientName = find("수령인");
    const productName = find("제품명");
    if (fileName === null || recipientName === null || productName === null) continue;
    return {
      headerRow: r,
      fileName,
      recipientName,
      productName,
      orderDate: find("발주일"),
      courier: find("택배사"),
      invoiceNo: find("송장번호"),
    };
  }
  return null;
}

export interface MakerTabRow {
  maker: string;
  fileName: string;
  recipientName: string;
  productName: string;
  courier: string;
  invoiceNo: string;
}

/** 업체 탭 행 → 업체 행 목록. 파일명은 '종합'처럼 첫 줄에만 있을 수 있어 아래로 채운다 */
export function parseMakerTab(maker: string, rows: readonly (readonly SheetCell[])[]): MakerTabRow[] {
  const cols = detectMakerTabColumns(rows);
  if (!cols) return [];
  const out: MakerTabRow[] = [];
  let curFile = "";
  for (let r = cols.headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    const file = cell(row, cols.fileName);
    if (file) curFile = file;
    const recipientName = cell(row, cols.recipientName);
    const productName = cell(row, cols.productName);
    if (!recipientName && !productName) continue; // 빈 행·합계 행
    out.push({
      maker,
      fileName: curFile,
      recipientName,
      productName,
      courier: cell(row, cols.courier),
      invoiceNo: cell(row, cols.invoiceNo),
    });
  }
  return out;
}

type MatchFields = { fileName: string; recipientName: string; productName: string };

function baseKey(o: MatchFields): string {
  return [o.fileName, o.recipientName, o.productName].map(normalizeKeyPart).join("|");
}

/** 파일명 + 수령인 + 제품명 (+ 같은 조합 중 순번) 키를 순서대로 붙인다 */
export function withMatchKeys<T extends MatchFields>(items: readonly T[]): { item: T; key: string }[] {
  const seq = new Map<string, number>();
  return items.map((item) => {
    const b = baseKey(item);
    const n = (seq.get(b) ?? 0) + 1;
    seq.set(b, n);
    return { item, key: `${b}|${n}` };
  });
}

export interface MakerIndex {
  byKey: Map<string, MakerTabRow>;
  /** 같은 키가 두 업체 탭에 있던 경우 (첫 번째 업체를 씀) */
  conflicts: number;
}

/** 여러 업체 탭 행 → 키별 업체 행. 키 순번은 업체 탭마다 따로 센다 */
export function buildMakerIndex(tabs: readonly (readonly MakerTabRow[])[]): MakerIndex {
  const byKey = new Map<string, MakerTabRow>();
  let conflicts = 0;
  for (const rows of tabs) {
    for (const { item, key } of withMatchKeys(rows)) {
      const prev = byKey.get(key);
      if (prev) {
        if (prev.maker !== item.maker) conflicts++;
        continue;
      }
      byKey.set(key, item);
    }
  }
  return { byKey, conflicts };
}

export const NO_MAKER_TAB = "업체 탭 없음";

export interface MakerLookupResult<T> {
  item: T;
  maker: string;
  makerRow: MakerTabRow | null;
  /** 업체 탭에는 송장이 있는데 이 행(종합)에는 없음 */
  invoiceOnlyInMakerTab: boolean;
}

// ── 송장 합치기 ────────────────────────────────────────────

export type InvoiceSource = "jonghap" | "maker_tab" | "none";

export interface InvoiceResolution {
  /** 셀러 화면에 쓸 송장번호·택배사 (충돌이면 '종합' 값) */
  invoiceNo: string;
  courier: string;
  source: InvoiceSource;
  /** 맞춰진 업체 탭 (없으면 null) */
  maker: string | null;
  /** '종합'과 업체 탭 송장번호가 서로 다름 — 운영진 확인용 */
  conflict: {
    jonghap: { invoiceNo: string; courier: string };
    makerTab: { invoiceNo: string; courier: string; maker: string };
  } | null;
  /**
   * 업체 탭 송장번호가 다른 셀러의 주문에도 걸려 있어 쓰지 않은 경우 그 번호 (운영진 확인용).
   * 이때 invoiceNo는 ''(셀러에게는 '송장 대기').
   */
  duplicateMakerInvoice: { invoiceNo: string; courier: string; maker: string } | null;
  /**
   * '종합' 송장번호가 다른 셀러 또는 같은 셀러의 다른 수령인 행에도 걸려 있어 쓰지 않은 경우 그 번호.
   * 이때 invoiceNo는 ''(셀러에게는 '송장 대기'). 운영진 화면 '확인 필요(종합 번호 중복)'.
   */
  duplicateJonghapInvoice: { invoiceNo: string; courier: string } | null;
  /** 쓰는 송장 칸(또는 막힌 업체 탭 칸)에 번호가 여러 개 */
  multipleNumbers: boolean;
  /**
   * '종합' 송장 칸에 값은 있는데 송장번호 모양(9자리 이상 숫자)이 아님 — 칸 밀림 등.
   * 이때 '종합' 값은 쓰지 않는다 (업체 탭에 있으면 그것으로 보완).
   */
  malformedJonghapInvoice: boolean;
}

/** 송장번호로 볼 수 있는 값인지: 하이픈·공백 뺀 9자리 이상 숫자 덩어리가 있음 */
export function looksLikeInvoiceNo(text: string): boolean {
  return /\d{9,}/.test(text.replace(/[-‐‑–—\s]/g, ""));
}

export interface ResolveInvoicesOptions<T> {
  /**
   * 행 → 셀러 구분값 (예: DB 셀러명). 주면 같은 업체 탭 송장번호가 서로 다른 셀러 행에 걸린 경우를 막는다.
   * (예: 업체 탭에 손으로 입력한 번호가 다른 셀러 주문과 같은 경우)
   */
  sellerKeyOf?: (item: T) => string;
  /**
   * 행 → 수령인 구분값 (예: recipientKey(이름, 전화)). 주면 같은 셀러라도 수령인이 다르면 같은 번호를 막는다.
   * 같은 수령인 여러 행(합포장)은 허용.
   */
  recipientKeyOf?: (item: T) => string;
}

/** 한 칸에 송장번호가 여러 개인지 (하이픈 뺀 9자리 이상 숫자 덩어리가 2개 이상) */
export function hasMultipleInvoiceNumbers(text: string): boolean {
  const runs = text.replace(/[-‐‑–—]/g, "").match(/\d{9,}/g);
  return (runs?.length ?? 0) >= 2;
}

/**
 * 송장 정보 정하기: '종합' 우선, '종합'에 없으면 업체 탭의 송장번호·택배사.
 * 두 곳 번호가 다르면 conflict. (하이픈·공백 차이는 같은 번호)
 * 같은 번호가 다른 셀러 행, 또는 같은 셀러의 다른 수령인 행에도 쓰이면(sellerKeyOf·recipientKeyOf) 쓰지 않는다.
 * index가 null이면(업체 탭을 못 읽음) '종합'만 쓴다.
 * 순번이 '종합' 전체 기준이어야 하므로 걸러내기 전의 전체 행을 넘긴다.
 */
export function resolveInvoices<T extends MatchFields & { invoiceNo: string; courier: string }>(
  jonghapRows: readonly T[],
  index: MakerIndex | null,
  options: ResolveInvoicesOptions<T> = {}
): Map<T, InvoiceResolution> {
  const out = new Map<T, InvoiceResolution>();
  const pairs: { item: T; makerRow: MakerTabRow | null }[] = index
    ? assignMakers(jonghapRows, index).map((a) => ({ item: a.item, makerRow: a.makerRow }))
    : jonghapRows.map((item) => ({ item, makerRow: null }));

  for (const { item, makerRow } of pairs) {
    // 송장번호 모양이 아닌 값(칸 밀림 등)은 송장으로 쓰지 않는다
    const jRaw = normalizeInvoiceNo(item.invoiceNo);
    const j = jRaw && looksLikeInvoiceNo(item.invoiceNo) ? jRaw : "";
    const m = makerRow && looksLikeInvoiceNo(makerRow.invoiceNo) ? normalizeInvoiceNo(makerRow.invoiceNo) : "";
    const maker = makerRow?.maker ?? null;

    const base = {
      maker,
      conflict: null,
      duplicateMakerInvoice: null,
      duplicateJonghapInvoice: null,
      malformedJonghapInvoice: !!jRaw && !j,
    };
    if (j) {
      out.set(item, {
        ...base,
        invoiceNo: item.invoiceNo,
        courier: item.courier,
        source: "jonghap",
        conflict:
          m && m !== j && makerRow
            ? {
                jonghap: { invoiceNo: item.invoiceNo, courier: item.courier },
                makerTab: { invoiceNo: makerRow.invoiceNo, courier: makerRow.courier, maker: makerRow.maker },
              }
            : null,
        multipleNumbers: hasMultipleInvoiceNumbers(item.invoiceNo),
      });
    } else if (m && makerRow) {
      out.set(item, {
        ...base,
        invoiceNo: makerRow.invoiceNo,
        // '종합' 칸이 밀린 행이면 '종합' 택배사 칸도 믿지 않는다
        courier: makerRow.courier || (base.malformedJonghapInvoice ? "" : item.courier),
        source: "maker_tab",
        multipleNumbers: hasMultipleInvoiceNumbers(makerRow.invoiceNo),
      });
    } else {
      out.set(item, {
        ...base,
        invoiceNo: "",
        courier: base.malformedJonghapInvoice ? "" : item.courier,
        source: "none",
        multipleNumbers: false,
      });
    }
  }

  // 같은 번호가 다른 주문에 걸린 경우 막는다 (sellerKeyOf 필요)
  //  - 다른 셀러 행, 또는 같은 셀러라도 다른 수령인(recipientKeyOf) 행에 같은 번호 → 셀러에게 숨김
  //  - 같은 셀러·같은 수령인(합포장)은 허용
  //  - '종합' 번호와 업체 탭 번호 모두 같은 규칙 (막기 전 번호 기준으로 판단)
  const sellerKeyOf = options.sellerKeyOf;
  if (sellerKeyOf) {
    const recipientKeyOf = options.recipientKeyOf ?? (() => "");
    const ownerKey = (item: T) => `${sellerKeyOf(item)}\u0000${recipientKeyOf(item)}`;
    const ownersByNumber = new Map<string, Set<string>>();
    for (const [item, r] of out) {
      const n = normalizeInvoiceNo(r.invoiceNo);
      if (!n) continue;
      if (!ownersByNumber.has(n)) ownersByNumber.set(n, new Set());
      ownersByNumber.get(n)!.add(ownerKey(item));
    }
    const shared = (r: InvoiceResolution) => (ownersByNumber.get(normalizeInvoiceNo(r.invoiceNo))?.size ?? 0) >= 2;
    for (const [item, r] of [...out]) {
      if (r.source === "none" || !shared(r)) continue;
      const blocked = { invoiceNo: r.invoiceNo, courier: r.courier };
      out.set(item, {
        ...r,
        invoiceNo: "",
        courier: r.malformedJonghapInvoice ? "" : item.courier,
        source: "none",
        duplicateMakerInvoice: r.source === "maker_tab" ? { ...blocked, maker: r.maker ?? "" } : null,
        duplicateJonghapInvoice: r.source === "jonghap" ? blocked : null,
      });
    }
  }
  return out;
}

/** 수령인 구분: 이름(공백 제거) + 전화 끝 4자리. 합포장(같은 수령인) 판단용 */
export function recipientKey(name: string, phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `${name.replace(/\s+/g, "")}|${digits.slice(-4)}`;
}

/**
 * '종합' 행들에 업체를 붙인다.
 * 순번은 넘겨받은 '종합' 행 전체 기준으로 세야 하므로, 걸러내기 전의 전체 행을 넘긴다.
 */
export function assignMakers<T extends MatchFields & { invoiceNo: string }>(
  jonghapRows: readonly T[],
  index: MakerIndex
): MakerLookupResult<T>[] {
  return withMatchKeys(jonghapRows).map(({ item, key }) => {
    const makerRow = index.byKey.get(key) ?? null;
    return {
      item,
      maker: makerRow?.maker ?? NO_MAKER_TAB,
      makerRow,
      invoiceOnlyInMakerTab:
        !!makerRow && !normalizeInvoiceNo(item.invoiceNo) && !!normalizeInvoiceNo(makerRow.invoiceNo),
    };
  });
}
