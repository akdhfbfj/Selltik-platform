/**
 * 운영진 송장 누락 발주서 (순수 함수).
 *
 * 대상: '종합'의 일반 주문 행 (클레임·셀틱 내부 제외)
 * - 누락: '종합' U(송장번호)에도, 업체 탭에도 송장이 없는 행 → 업체별 → 발주일별(펼치면 셀러 발주서별)
 *   발주일마다 '누락 / 그날 그 업체 전체' 건수, 전부 누락이면 '전체 누락'
 * - 보정 대기: 업체 탭에는 송장이 있는데 '종합'에는 없는 행 (셀러 화면에는 업체 탭 번호로 보임)
 * - 확인 필요(번호 중복): 업체 탭 번호가 다른 셀러 주문에도 걸려 셀러에게 보여 주지 않은 행
 * - 확인 필요(종합 번호 중복): '종합' 번호가 다른 셀러·같은 셀러의 다른 수령인 주문에도 걸린 행 (셀러에게 '송장 대기')
 * - 확인 필요(번호 여러 개): 송장 칸 하나에 번호가 여러 개인 행
 * - 확인 필요(송장 칸 이상): '종합' 송장 칸 값이 송장번호 모양이 아닌 행 (칸 밀림 등). 누락·보정 대기로도 센다
 * 업체에 보낼 요청 목록에는 발주일·상품명·수량·수령인 이름만 넣는다 (발주서명·쇼핑몰명·주소·전화 없음).
 * 수령인은 시트 원래 이름 그대로 (업체가 그 이름으로 발송했으므로).
 */

import { looksLikeInvoiceNo, NO_MAKER_TAB, type InvoiceResolution } from "./maker-tabs";
import { shopNameForSheetLabel } from "./seller-aliases";
import { daysBetween, type SheetOrder } from "./sheet-orders";
import { formatOrderSheetTitle } from "./shipments";

export interface MissingRow {
  productName: string;
  quantity: number | null;
  recipientName: string;
  sourceRow: number;
}

export interface OrderSheetCount {
  key: string;
  /** YYYY-MM-DD, 못 바꾸면 원문 */
  orderDate: string;
  fileName: string;
  sheetTitle: string;
  seller: string;
  count: number;
  elapsedDays: number | null;
  rows: MissingRow[];
}

/** 한 줄 = 업체 + 발주일 */
export interface MakerDateGroup {
  key: string;
  /** YYYY-MM-DD, 못 바꾸면 원문 */
  orderDate: string;
  /** 그날 그 업체 누락 행 수 */
  missingCount: number;
  /** 그날 그 업체 전체 행 수 (클레임·셀틱 내부 제외, 송장 유무 무관) */
  totalCount: number;
  /** 누락 = 전체 → '파일 누락', 아니면 '일부 누락' */
  allMissing: boolean;
  elapsedDays: number | null;
  /** 펼치면: 셀러 발주서별 누락 행 */
  sheets: OrderSheetCount[];
}

export interface MakerMissingGroup {
  maker: string;
  /** 누락 행 수 */
  missingCount: number;
  /** 발주일별 (오래된 날짜부터) */
  days: MakerDateGroup[];
  allMissingDays: number;
  partialMissingDays: number;
  /** 보정 대기 행 수 */
  pendingFixCount: number;
  /** 발주일(YYYY-MM-DD, 못 바꾸면 원문) → 보정 대기 행 수 */
  pendingFixByDate: Record<string, number>;
}

export type CheckKind = "duplicate" | "duplicate_jonghap" | "multiple" | "malformed";

export interface CheckSheet extends OrderSheetCount {
  kind: CheckKind;
  maker: string;
}

export interface MissingInvoicesReport {
  makers: MakerMissingGroup[];
  checks: CheckSheet[];
  totals: {
    missing: number;
    pendingFix: number;
    checkDuplicate: number;
    checkDuplicateJonghap: number;
    checkMultiple: number;
    checkMalformed: number;
  };
}

export const CHECK_LABELS: Record<CheckKind, string> = {
  duplicate: "확인 필요(번호 중복)",
  duplicate_jonghap: "확인 필요(종합 번호 중복)",
  multiple: "확인 필요(번호 여러 개)",
  malformed: "확인 필요(송장 칸 이상)",
};

function sheetKey(o: SheetOrder) {
  return `${o.orderDateRaw}\u0000${o.fileName}`;
}

function dateOf(o: SheetOrder): string {
  return o.orderDate ?? o.orderDateRaw;
}

function makerDateKey(maker: string, date: string) {
  return `${maker}\u0000${date}`;
}

function newSheet(o: SheetOrder, todayIso: string): OrderSheetCount {
  const days = o.orderDate ? daysBetween(o.orderDate, todayIso) : null;
  return {
    key: sheetKey(o),
    orderDate: o.orderDate ?? o.orderDateRaw,
    fileName: o.fileName,
    sheetTitle: formatOrderSheetTitle(o.fileName),
    seller: shopNameForSheetLabel(o.sellerName || o.sellerNameRaw) || "(업체명 없음)",
    count: 0,
    elapsedDays: days === null ? null : Math.max(0, days),
    rows: [],
  };
}

function pushRow(s: OrderSheetCount, o: SheetOrder) {
  s.count++;
  s.rows.push({ productName: o.productName, quantity: o.quantity, recipientName: o.recipientName, sourceRow: o.sourceRow });
}

const oldestFirst = (a: OrderSheetCount, b: OrderSheetCount) =>
  a.orderDate !== b.orderDate ? (a.orderDate < b.orderDate ? -1 : 1) : a.rows[0].sourceRow - b.rows[0].sourceRow;

/**
 * invoices가 null(업체 탭을 못 읽음)이면 '종합'만으로 누락을 정한다 (업체는 '업체 탭 없음').
 */
export function buildMissingInvoicesReport(
  orders: readonly SheetOrder[],
  invoices: ReadonlyMap<SheetOrder, InvoiceResolution> | null,
  todayIso: string
): MissingInvoicesReport {
  const missingByMaker = new Map<string, Map<string, OrderSheetCount>>();
  const pendingByMaker = new Map<string, number>();
  const pendingByMakerDate = new Map<string, Record<string, number>>();
  /** 업체 + 발주일 → 그날 그 업체 전체 행 수 (송장 유무 무관) */
  const totalByMakerDate = new Map<string, number>();
  const checks = new Map<string, CheckSheet>();
  const totals = {
    missing: 0,
    pendingFix: 0,
    checkDuplicate: 0,
    checkDuplicateJonghap: 0,
    checkMultiple: 0,
    checkMalformed: 0,
  };

  for (const o of orders) {
    if (o.isClaim || o.isInternal) continue;
    const res = invoices?.get(o);
    const maker = res?.maker ?? NO_MAKER_TAB;
    const hasJonghap = looksLikeInvoiceNo(o.invoiceNo);
    const mdKey = makerDateKey(maker, dateOf(o));
    totalByMakerDate.set(mdKey, (totalByMakerDate.get(mdKey) ?? 0) + 1);

    const addCheck = (kind: CheckKind) => {
      const key = `${kind}\u0000${maker}\u0000${sheetKey(o)}`;
      let c = checks.get(key);
      if (!c) {
        c = { ...newSheet(o, todayIso), kind, maker };
        checks.set(key, c);
      }
      pushRow(c, o);
    };

    // 칸 밀림 등: 표시만 하고, 아래에서 업체 탭 보완·누락으로도 계속 센다
    if (res?.malformedJonghapInvoice) {
      totals.checkMalformed++;
      addCheck("malformed");
    }
    if (res?.multipleNumbers) {
      totals.checkMultiple++;
      addCheck("multiple");
    }
    if (res?.duplicateMakerInvoice) {
      totals.checkDuplicate++;
      addCheck("duplicate");
      continue; // 셀러에게는 '송장 대기'지만 누락과 따로 본다
    }
    if (res?.duplicateJonghapInvoice) {
      totals.checkDuplicateJonghap++;
      addCheck("duplicate_jonghap");
      continue;
    }
    if (res ? res.source === "maker_tab" : false) {
      totals.pendingFix++;
      pendingByMaker.set(maker, (pendingByMaker.get(maker) ?? 0) + 1);
      const byDate = pendingByMakerDate.get(maker) ?? {};
      byDate[dateOf(o)] = (byDate[dateOf(o)] ?? 0) + 1;
      pendingByMakerDate.set(maker, byDate);
      continue;
    }
    if (res ? res.source !== "none" : hasJonghap) continue;

    totals.missing++;
    if (!missingByMaker.has(maker)) missingByMaker.set(maker, new Map());
    const sheets = missingByMaker.get(maker)!;
    let s = sheets.get(sheetKey(o));
    if (!s) {
      s = newSheet(o, todayIso);
      sheets.set(s.key, s);
    }
    pushRow(s, o);
  }

  const makerNames = new Set([...missingByMaker.keys(), ...pendingByMaker.keys()]);
  const makers: MakerMissingGroup[] = [...makerNames]
    .map((maker) => {
      const sheets = [...(missingByMaker.get(maker)?.values() ?? [])].sort(oldestFirst);
      // 발주일별로 묶기 (오래된 날짜부터, 그 안은 셀러 발주서 시트 순서)
      const days: MakerDateGroup[] = [];
      for (const s of sheets) {
        let d = days.find((x) => x.orderDate === s.orderDate);
        if (!d) {
          d = {
            key: makerDateKey(maker, s.orderDate),
            orderDate: s.orderDate,
            missingCount: 0,
            totalCount: totalByMakerDate.get(makerDateKey(maker, s.orderDate)) ?? 0,
            allMissing: false,
            elapsedDays: s.elapsedDays,
            sheets: [],
          };
          days.push(d);
        }
        d.missingCount += s.count;
        d.sheets.push(s);
      }
      for (const d of days) d.allMissing = d.missingCount >= d.totalCount;
      const summary = summarizeDays(days);
      return {
        maker,
        missingCount: sheets.reduce((n, s) => n + s.count, 0),
        days,
        allMissingDays: summary.allMissingDays,
        partialMissingDays: summary.partialMissingDays,
        pendingFixCount: pendingByMaker.get(maker) ?? 0,
        pendingFixByDate: pendingByMakerDate.get(maker) ?? {},
      };
    })
    .sort((a, b) => b.missingCount - a.missingCount || b.pendingFixCount - a.pendingFixCount || a.maker.localeCompare(b.maker, "ko"));

  return {
    makers,
    checks: [...checks.values()].sort((a, b) => (a.kind !== b.kind ? (a.kind < b.kind ? -1 : 1) : oldestFirst(a, b))),
    totals,
  };
}

function shortDate(iso: string): string {
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : iso;
}

// ── 기본 보기(최근 7일, 날짜 중심) / 지난 미처리 보기 ─────────────

/** 배지 문구: 그날 그 업체 전부 누락 → '파일 누락', 일부 → '일부 누락' */
export function missingBadge(day: Pick<MakerDateGroup, "allMissing">): "파일 누락" | "일부 누락" {
  return day.allMissing ? "파일 누락" : "일부 누락";
}

/** 기본 보기 한 줄 = 발주일 + 업체 */
export interface RecentDateRow {
  key: string;
  maker: string;
  day: MakerDateGroup;
  /** 그날 그 업체 보정 대기 */
  pendingFixCount: number;
}

/** 기간 보기 (기본 최근 7일 / 날짜 선택 / 기간 설정 모두 같은 모양) */
export interface RangeView {
  /** 조회 기간 (YYYY-MM-DD, 양 끝 포함) */
  window: { from: string; to: string };
  /** 한 줄 = 발주일 + 업체. 최신 날짜가 위, 같은 날은 누락 많은 업체부터 */
  recent: RecentDateRow[];
  /** 상단 요약 (기간 기준. 확인 필요 카드는 보고서 totals 그대로) */
  recentTotals: { missing: number; fileMissingRows: number; partialMissingRows: number; pendingFix: number };
  /** 업체별 묶음 (업체별 요청 복사용, 날짜는 오래된 순) */
  recentByMaker: { maker: string; days: MakerDateGroup[]; missingCount: number }[];
}

export interface MissingViews extends RangeView {
  /** 기본 보기 기간보다 오래된 미처리 (업체별 화면). 발주일을 날짜로 못 바꾼 것도 여기 */
  older: MakerMissingGroup[];
  olderMissing: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 보고서 → 발주일이 from~to(양 끝 포함)인 줄만, 날짜 중심 보기 */
export function buildRangeView(report: Pick<MissingInvoicesReport, "makers">, from: string, to: string): RangeView {
  const inWindow = (d: string) => ISO_DATE.test(d) && d >= from && d <= to;
  const recent: RecentDateRow[] = [];
  const recentByMaker: RangeView["recentByMaker"] = [];
  let pendingFix = 0;

  for (const g of report.makers) {
    const days = g.days.filter((d) => inWindow(d.orderDate));
    for (const d of days) {
      recent.push({ key: d.key, maker: g.maker, day: d, pendingFixCount: g.pendingFixByDate[d.orderDate] ?? 0 });
    }
    if (days.length) {
      recentByMaker.push({ maker: g.maker, days, missingCount: days.reduce((n, d) => n + d.missingCount, 0) });
    }
    pendingFix += Object.entries(g.pendingFixByDate)
      .filter(([d]) => inWindow(d))
      .reduce((n, [, c]) => n + c, 0);
  }

  recent.sort(
    (a, b) =>
      (a.day.orderDate !== b.day.orderDate ? (a.day.orderDate < b.day.orderDate ? 1 : -1) : 0) ||
      b.day.missingCount - a.day.missingCount ||
      a.maker.localeCompare(b.maker, "ko")
  );
  recentByMaker.sort((a, b) => b.missingCount - a.missingCount || a.maker.localeCompare(b.maker, "ko"));
  const fileMissingRows = recent.filter((r) => r.day.allMissing).length;
  return {
    window: { from, to },
    recent,
    recentTotals: {
      missing: recent.reduce((n, r) => n + r.day.missingCount, 0),
      fileMissingRows,
      partialMissingRows: recent.length - fileMissingRows,
      pendingFix,
    },
    recentByMaker,
  };
}

/** 화면에서 고른 조회 조건 (조회 버튼·Enter를 눌러야 반영) */
export type MissingQuery =
  | { mode: "recent" }
  | { mode: "day"; date: string }
  | { mode: "range"; from: string; to: string };

export type ResolvedMissingQuery =
  | { ok: true; from: string; to: string; includesToday: boolean }
  | { ok: false; error: string };

/**
 * 조회 조건 → 기간. 최근 7일은 어제까지(오늘 제외), 날짜 선택·기간 설정은 고른 그대로
 * (오늘을 포함하면 includesToday로 '아직 회신 전일 수 있음' 안내만). 시작·종료가 뒤바뀌면 바로잡는다.
 */
export function resolveMissingQuery(q: MissingQuery, todayIso: string, recentDays = 7): ResolvedMissingQuery {
  if (q.mode === "recent") {
    return { ok: true, from: addDaysIso(todayIso, -recentDays), to: addDaysIso(todayIso, -1), includesToday: false };
  }
  if (q.mode === "day") {
    if (!ISO_DATE.test(q.date)) return { ok: false, error: "날짜를 고르세요." };
    return { ok: true, from: q.date, to: q.date, includesToday: q.date >= todayIso };
  }
  if (!ISO_DATE.test(q.from) || !ISO_DATE.test(q.to)) return { ok: false, error: "시작일과 종료일을 모두 고르세요." };
  const [from, to] = q.from <= q.to ? [q.from, q.to] : [q.to, q.from];
  return { ok: true, from, to, includesToday: to >= todayIso };
}

/**
 * 보고서 → 기본 보기(최근 N일, 어제까지) + 지난 미처리.
 * 오늘(이후) 발주분은 아직 업체 회신 전이라 어느 쪽에도 넣지 않는다.
 */
export function splitMissingViews(report: Pick<MissingInvoicesReport, "makers">, todayIso: string, days = 7): MissingViews {
  const to = addDaysIso(todayIso, -1);
  const from = addDaysIso(todayIso, -days);
  const isOlder = (d: string) => !ISO_DATE.test(d) || d < from;
  const older: MakerMissingGroup[] = [];

  for (const g of report.makers) {
    const pendingEntries = Object.entries(g.pendingFixByDate);
    const olderDays = g.days.filter((d) => isOlder(d.orderDate));
    const olderPending = pendingEntries.filter(([d]) => isOlder(d)).reduce((n, [, c]) => n + c, 0);
    if (olderDays.length || olderPending) {
      const s = summarizeDays(olderDays);
      older.push({
        maker: g.maker,
        missingCount: olderDays.reduce((n, d) => n + d.missingCount, 0),
        days: olderDays,
        allMissingDays: s.allMissingDays,
        partialMissingDays: s.partialMissingDays,
        pendingFixCount: olderPending,
        pendingFixByDate: Object.fromEntries(pendingEntries.filter(([d]) => isOlder(d))),
      });
    }
  }

  older.sort((a, b) => b.missingCount - a.missingCount || b.pendingFixCount - a.pendingFixCount || a.maker.localeCompare(b.maker, "ko"));

  return {
    ...buildRangeView(report, from, to),
    older,
    olderMissing: older.reduce((n, g) => n + g.missingCount, 0),
  };
}

/** 업체 제목줄 요약: 전체 누락 N일 · 일부 누락 N일 */
export function summarizeDays(days: readonly Pick<MakerDateGroup, "allMissing">[]): {
  allMissingDays: number;
  partialMissingDays: number;
} {
  const all = days.filter((d) => d.allMissing).length;
  return { allMissingDays: all, partialMissingDays: days.length - all };
}

/** 업체에 보내는 문구에는 셀러명(발주서명 포함)을 넣지 않는다 */
const REQUEST_HEADER = "발주일\t상품명\t수량\t수령인";

function dateRequestLines(day: MakerDateGroup): string[] {
  const d = shortDate(day.orderDate);
  // 전체 누락: 목록 대신 한 줄
  if (day.allMissing) return [`${d} 발주분 송장 전체(${day.missingCount}건) 회신 부탁드립니다`];
  const lines = [`${d} 발주분 송장 ${day.missingCount}건 회신 부탁드립니다 (전체 ${day.totalCount}건 중)`, REQUEST_HEADER];
  for (const s of day.sheets) {
    for (const r of s.rows) {
      // 수령인은 원래 이름 그대로 (업체가 발송한 이름으로 주문을 찾는다). 발주서명(쇼핑몰명)은 넣지 않는다
      lines.push([d, r.productName, r.quantity ?? "", r.recipientName].join("\t"));
    }
  }
  return lines;
}

/**
 * '이 날짜 요청 복사': 전체 누락이면 한 줄, 일부 누락이면 안내 줄 + 목록.
 * 발주일·상품명·수량·수령인 이름만. 발주서명(쇼핑몰명)·주소·전화는 넣지 않는다.
 */
export function buildDateRequestText(day: MakerDateGroup): string {
  return dateRequestLines(day).join("\n");
}

/** '업체 전체 요청 복사': 업체명 줄 + 날짜별 요청을 오래된 날짜부터 빈 줄로 나눠 이어 붙인다 */
export function buildMakerRequestText(maker: string, days: readonly MakerDateGroup[]): string {
  const total = days.reduce((n, d) => n + d.missingCount, 0);
  return [`[${maker}] 송장 회신 요청 ${total}건`, ...days.map((d) => dateRequestLines(d).join("\n"))].join("\n\n");
}
