import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildClaimList, CLAIM_PERIODS, countBy, filterClaimsByPeriod, type ClaimPeriod } from "../lib/claims";
import { buildMakerIndex, parseMakerTab, recipientKey, resolveInvoices } from "../lib/maker-tabs";
import {
  buildDateRequestText,
  buildMakerRequestText,
  buildMissingInvoicesReport,
  buildRangeView,
  missingBadge,
  resolveMissingQuery,
  splitMissingViews,
  summarizeDays,
} from "../lib/missing-invoices";
import { SELLER_SHEET_ALIASES, shopNameForSheetLabel } from "../lib/seller-aliases";
import { parseJonghap, type SheetCell } from "../lib/sheet-orders";

// 고객 정보·송장번호는 모두 가짜. 셀러·업체 이름은 실제 구조를 흉내 냄.
const HEADER = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2", "우편번호",
  "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주", "기타", "택배사", "송장번호",
];

function row(
  date: string, file: string, seller: string, product: string, recipient: string,
  opts: { invoice?: string; etc?: string; flag?: string; deposit?: string } = {}
): SheetCell[] {
  return [date, file, seller, product, 2, "가상주문자", recipient, "010-1234-5678", "", "12345",
    "가상시 가상구 가상로 1", "가상 메모", "", "", "", opts.deposit ?? "", "", opts.flag ?? "", opts.etc ?? "",
    opts.invoice ? "롯데" : "", opts.invoice ?? ""];
}

const TODAY = "2026-12-10";

const JONGHAP: SheetCell[][] = [
  HEADER,
  // 일반 주문
  row("26.12.1", "26.12.1. 유승은", "유승은", "냄비", "가상수령인1"),                 // 누락 (히트컴퍼니)
  row("", "", "", "프라이팬", "가상수령인2"),                                          // 누락 (히트컴퍼니)
  row("26.12.1", "26.12.1. 주주픽", "주주픽", "도마", "가상수령인3"),                  // 보정 대기 (히트컴퍼니)
  row("26.12.3", "26.12.3. 일품몰", "일품몰", "컵", "가상수령인4"),                    // 누락 (삼원무역)
  row("26.12.3", "26.12.3. 일품몰", "", "접시", "가상수령인5", { invoice: "300000000001" }), // 종합 송장 있음
  row("26.12.4", "26.12.4. 띵동이네", "띵동이네", "수저", "가상수령인6"),               // 번호 중복 (삼원무역)
  row("26.12.4", "26.12.4. 망고몰", "망고몰", "수저", "가상수령인7"),                   // 번호 중복 (삼원무역)
  row("26.12.5", "26.12.5. 망고몰", "망고몰", "국자", "가상수령인8", { invoice: "111111111111/222222222222" }), // 번호 여러 개
  row("26.12.6", "26.12.6. 슬생마켓", "슬생마켓", "주걱", "가상수령인10", { invoice: "가상 주소 칸 밀림" }), // 송장 칸 이상 → 누락
  row("26.12.9", "26.12.9. 복덩이몰", "복덩이몰", "냄비", "가상수령인9"),               // 업체 탭에 없음, 누락
  row("26.12.9", "26.12.9. 셀틱", "셀틱", "샘플", "내부"),                             // 내부 제외
  // '종합' 번호 중복 (업체 탭 없음)
  row("26.12.7", "26.12.7. 모두다해", "모두다해", "솥", "가상수령인11", { invoice: "500000000005" }),   // 다른 셀러와 같은 번호
  row("26.12.7", "26.12.7. 망고몰", "망고몰", "솥", "가상수령인12", { invoice: "500000000005" }),
  row("26.12.8", "26.12.8. 일품몰", "일품몰", "잔", "가상수령인13", { invoice: "600000000006" }),     // 같은 셀러, 다른 수령인
  row("", "", "", "잔", "가상수령인14", { invoice: "600000000006" }),
  row("", "", "", "볼", "가상수령인15", { invoice: "700000000007" }),                                 // 같은 수령인 합포장 → 허용
  row("", "", "", "볼뚜껑", "가상수령인15", { invoice: "700000000007" }),
  // 클레임
  row("26.11.20", "11/20클", "유승은", "냄비", "가상수령인1", { etc: "변심반품(11/30 환불완료)", flag: "발주 완료", deposit: "-15,000" }),
  row("26.12.2", "12/2클", "주주픽", "도마", "가상수령인3", { etc: "교환", flag: "발주 요청" }),
  row("26.12.2", "", "", "컵", "가상수령인4", { etc: "변심반품", flag: "발주 요청" }),
];

const tab = (file: string, product: string, recipient: string, invoice = "") =>
  row("", file, "", product, recipient, { invoice });

const INDEX = buildMakerIndex([
  parseMakerTab("히트컴퍼니", [
    HEADER,
    tab("26.12.1. 유승은", "냄비", "가상수령인1"),
    tab("26.12.1. 유승은", "프라이팬", "가상수령인2"),
    tab("26.12.1. 주주픽", "도마", "가상수령인3", "400000000001"),
    tab("11/20클", "냄비", "가상수령인1"),
    tab("12/2클", "도마", "가상수령인3"),
  ]),
  parseMakerTab("삼원무역", [
    HEADER,
    tab("26.12.3. 일품몰", "컵", "가상수령인4"),
    tab("26.12.3. 일품몰", "접시", "가상수령인5", "300000000001"),
    tab("26.12.4. 띵동이네", "수저", "가상수령인6", "900000000009"),
    tab("26.12.4. 망고몰", "수저", "가상수령인7", "900000000009"),
    tab("26.12.5. 망고몰", "국자", "가상수령인8"),
    tab("12/2클", "컵", "가상수령인4"),
  ]),
]);

const ORDERS = parseJonghap(JONGHAP);
const INVOICES = resolveInvoices(ORDERS, INDEX, {
  sellerKeyOf: (o) => shopNameForSheetLabel(o.sellerName || o.sellerNameRaw),
  recipientKeyOf: (o) => recipientKey(o.recipientName, o.phone1),
});

describe("클레임 현황 (운영진)", () => {
  const claims = buildClaimList(ORDERS, INVOICES, TODAY);

  it("클레임 행만, 오래된 순, 경과일", () => {
    assert.deepEqual(claims.map((c) => c.productName), ["냄비", "도마", "컵"]);
    assert.equal(claims[0].elapsedDays, 20);
    assert.equal(claims[1].elapsedDays, 8);
  });

  it("상태·업체·셀러(DB 셀러명으로 묶음)", () => {
    assert.deepEqual(
      claims.map((c) => [c.label, c.maker, c.seller]),
      [
        ["반품 · 환불 완료", "히트컴퍼니", "유승은"],
        ["교환 접수", "히트컴퍼니", "주주네"], // 주주픽 표기 → 주주네
        ["반품 · 업체 회신 대기", "삼원무역", "주주네"],
      ]
    );
    assert.equal(claims[1].sheetTitle, "12/2클");
  });

  it("countBy: 많은 순", () => {
    assert.deepEqual(countBy(claims, (c) => c.seller), [
      { value: "주주네", count: 2 },
      { value: "유승은", count: 1 },
    ]);
  });
});

describe("송장 누락 기본 보기: 최근 7일(어제까지) 날짜 중심 / 지난 미처리", () => {
  const report = buildMissingInvoicesReport(ORDERS, INVOICES, TODAY); // TODAY = 12/10 → 기간 12/3~12/9
  const v = splitMissingViews(report, TODAY);

  it("기간: 어제부터 거꾸로 7일 (오늘 제외)", () => {
    assert.deepEqual(v.window, { from: "2026-12-03", to: "2026-12-09" });
  });

  it("한 줄 = 발주일 + 업체, 최신 날짜가 위, 파일 누락·일부 누락, 누락 N / 전체 M", () => {
    assert.deepEqual(
      v.recent.map((r) => [r.day.orderDate, r.maker, missingBadge(r.day), r.day.missingCount, r.day.totalCount]),
      [
        ["2026-12-09", "업체 탭 없음", "파일 누락", 1, 1],
        ["2026-12-06", "업체 탭 없음", "파일 누락", 1, 1],
        ["2026-12-03", "삼원무역", "일부 누락", 1, 2],
      ]
    );
  });

  it("상단 요약은 기본 보기 기준 (최근 7일)", () => {
    assert.deepEqual(v.recentTotals, { missing: 3, fileMissingRows: 2, partialMissingRows: 1, pendingFix: 0 });
  });

  it("7일보다 오래된 건은 지난 미처리 (업체별, 보정 대기 포함)", () => {
    assert.equal(v.olderMissing, 2);
    assert.deepEqual(
      v.older.map((g) => [g.maker, g.missingCount, g.pendingFixCount, g.days.map((d) => d.orderDate)]),
      [["히트컴퍼니", 2, 1, ["2026-12-01"]]]
    );
    assert.deepEqual(report.makers.find((m) => m.maker === "히트컴퍼니")!.pendingFixByDate, { "2026-12-01": 1 });
  });

  it("업체별 묶어 복사: 기본 보기 기간 안의 날짜만, 파일 누락 날짜는 한 줄", () => {
    const none = v.recentByMaker.find((m) => m.maker === "업체 탭 없음")!;
    assert.deepEqual(none.days.map((d) => d.orderDate), ["2026-12-06", "2026-12-09"]);
    assert.equal(
      buildMakerRequestText(none.maker, none.days),
      [
        "[업체 탭 없음] 송장 회신 요청 2건",
        "12/6 발주분 송장 전체(1건) 회신 부탁드립니다",
        "12/9 발주분 송장 전체(1건) 회신 부탁드립니다",
      ].join("\n\n")
    );
  });

  it("줄별 요청 복사: 일부 누락은 빠진 건 목록 (셀러명·발주서명 없음)", () => {
    const text = buildDateRequestText(v.recent[2].day);
    assert.deepEqual(text.split("\n"), [
      "12/3 발주분 송장 1건 회신 부탁드립니다 (전체 2건 중)",
      "발주일\t상품명\t수량\t수령인",
      "12/3\t컵\t2\t가상수령인4",
    ]);
    for (const name of ["일품몰", "12/3 일품몰", "26.12.3. 일품몰"]) assert.ok(!text.includes(name), name);
  });

  it("오늘 발주분은 기본 보기에도 지난 미처리에도 없음", () => {
    const t = splitMissingViews(report, "2026-12-09"); // 12/9가 오늘 → 기간 12/2~12/8
    assert.deepEqual(t.window, { from: "2026-12-02", to: "2026-12-08" });
    const all = [...t.recent.map((r) => r.day.orderDate), ...t.older.flatMap((g) => g.days.map((d) => d.orderDate))];
    assert.ok(!all.includes("2026-12-09"));
    assert.deepEqual(t.recent.map((r) => r.day.orderDate), ["2026-12-06", "2026-12-03"]);
    assert.equal(t.recentTotals.missing + t.olderMissing, report.totals.missing - 1);
  });

  it("발주일을 날짜로 못 바꾼 건은 지난 미처리로", () => {
    const fake = {
      makers: [
        {
          ...report.makers[0],
          days: [{ ...report.makers[0].days[0], orderDate: "26.13.40", key: "x" }],
          pendingFixByDate: { "26.13.40": 2 },
        },
      ],
    };
    const t = splitMissingViews(fake, TODAY);
    assert.equal(t.recent.length, 0);
    assert.deepEqual(t.older.map((g) => [g.days[0].orderDate, g.pendingFixCount]), [["26.13.40", 2]]);
  });
});

describe("송장 누락 날짜 조회: 날짜 선택 / 기간 설정", () => {
  const report = buildMissingInvoicesReport(ORDERS, INVOICES, TODAY); // TODAY = 12/10

  it("최근 7일(기본)은 어제까지, 오늘 제외", () => {
    assert.deepEqual(resolveMissingQuery({ mode: "recent" }, TODAY), {
      ok: true,
      from: "2026-12-03",
      to: "2026-12-09",
      includesToday: false,
    });
  });

  it("날짜 선택: 그날 하루, 같은 형식(발주일+업체, 파일·일부 누락)", () => {
    const r = resolveMissingQuery({ mode: "day", date: "2026-12-01" }, TODAY);
    assert.ok(r.ok);
    const v = buildRangeView(report, r.from, r.to);
    assert.deepEqual(
      v.recent.map((x) => [x.day.orderDate, x.maker, missingBadge(x.day), x.day.missingCount, x.day.totalCount, x.pendingFixCount]),
      [["2026-12-01", "히트컴퍼니", "일부 누락", 2, 3, 1]]
    );
    assert.deepEqual(v.recentTotals, { missing: 2, fileMissingRows: 0, partialMissingRows: 1, pendingFix: 1 });
    assert.deepEqual(v.recentByMaker.map((m) => [m.maker, m.missingCount]), [["히트컴퍼니", 2]]);
  });

  it("기간 설정: 시작~종료 포함, 최신 날짜가 위, 시작·종료가 뒤바뀌면 바로잡음", () => {
    const r = resolveMissingQuery({ mode: "range", from: "2026-12-06", to: "2026-12-01" }, TODAY);
    assert.deepEqual(r, { ok: true, from: "2026-12-01", to: "2026-12-06", includesToday: false });
    const v = buildRangeView(report, "2026-12-01", "2026-12-06");
    assert.deepEqual(v.recent.map((x) => [x.day.orderDate, x.maker]), [
      ["2026-12-06", "업체 탭 없음"],
      ["2026-12-03", "삼원무역"],
      ["2026-12-01", "히트컴퍼니"],
    ]);
    assert.deepEqual(v.recentTotals, { missing: 4, fileMissingRows: 1, partialMissingRows: 2, pendingFix: 1 });
  });

  it("오늘을 고르면 안내만(includesToday), 오늘 발주분도 그대로 보여 줌", () => {
    const r = resolveMissingQuery({ mode: "day", date: "2026-12-09" }, "2026-12-09");
    assert.deepEqual(r, { ok: true, from: "2026-12-09", to: "2026-12-09", includesToday: true });
    const v = buildRangeView(report, "2026-12-09", "2026-12-09");
    assert.deepEqual(v.recent.map((x) => [x.day.orderDate, x.maker]), [["2026-12-09", "업체 탭 없음"]]);
    const range = resolveMissingQuery({ mode: "range", from: "2026-12-01", to: "2026-12-09" }, "2026-12-09");
    assert.ok(range.ok && range.includesToday);
  });

  it("날짜를 안 고르면 오류 (조회하지 않음)", () => {
    assert.deepEqual(resolveMissingQuery({ mode: "day", date: "" }, TODAY), { ok: false, error: "날짜를 고르세요." });
    assert.equal(resolveMissingQuery({ mode: "range", from: "2026-12-01", to: "" }, TODAY).ok, false);
  });

  it("기본 보기와 같은 기간이면 결과도 같음", () => {
    const split = splitMissingViews(report, TODAY);
    const range = buildRangeView(report, split.window.from, split.window.to);
    assert.deepEqual(range.recent, split.recent);
    assert.deepEqual(range.recentTotals, split.recentTotals);
  });
});

describe("클레임 현황: 기간 선택 (최근 1개월 / 3개월 / 전체)", () => {
  const items = [
    { orderDate: "2026-08-31", id: "8월말" },
    { orderDate: "2026-09-10", id: "9/10" },
    { orderDate: "2026-09-11", id: "9/11" },
    { orderDate: "2026-11-09", id: "11/9" },
    { orderDate: "2026-11-10", id: "11/10" },
    { orderDate: "2026-12-09", id: "12/9" },
    { orderDate: "26.13.40", id: "날짜 원문" },
  ];
  const ids = (p: ClaimPeriod) => filterClaimsByPeriod(items, p, "2026-12-10").map((c) => c.id);

  it("전체(기본)는 그대로, 날짜로 못 바꾼 행도 포함", () => {
    assert.equal(CLAIM_PERIODS.find((p) => p.value === "all")!.label, "전체");
    assert.equal(ids("all").length, items.length);
  });

  it("최근 1개월: 오늘 - 1개월 날짜부터", () => {
    assert.deepEqual(ids("1m"), ["11/10", "12/9"]);
  });

  it("최근 3개월: 오늘 - 3개월 날짜부터, 날짜 원문 행은 빠짐", () => {
    assert.deepEqual(ids("3m"), ["9/10", "9/11", "11/9", "11/10", "12/9"]);
  });

  it("말일 넘침: 5/31 기준 3개월 전은 2/28", () => {
    assert.deepEqual(
      filterClaimsByPeriod([{ orderDate: "2026-02-27" }, { orderDate: "2026-02-28" }], "3m", "2026-05-31"),
      [{ orderDate: "2026-02-28" }]
    );
  });
});

describe("송장 누락 발주서 (운영진)", () => {
  const report = buildMissingInvoicesReport(ORDERS, INVOICES, TODAY);

  it("합계: 누락 / 보정 대기 / 번호 중복 / 종합 번호 중복 / 번호 여러 개 / 송장 칸 이상 (클레임·내부 제외)", () => {
    assert.deepEqual(report.totals, {
      missing: 5,
      pendingFix: 1,
      checkDuplicate: 2,
      checkDuplicateJonghap: 4,
      checkMultiple: 1,
      checkMalformed: 1,
    });
  });

  it("업체별 → 발주일별: 누락 / 그날 그 업체 전체, 전체·일부 누락, 오래된 날짜부터", () => {
    assert.deepEqual(
      report.makers.map((m) => [
        m.maker,
        m.missingCount,
        m.pendingFixCount,
        m.days.map((d) => [d.orderDate, d.missingCount, d.totalCount, d.allMissing, d.elapsedDays]),
      ]),
      [
        // 누락 많은 순, 같으면 보정 대기 많은 순
        ["히트컴퍼니", 2, 1, [["2026-12-01", 2, 3, false, 9]]], // 12/1 히트컴퍼니 3건 중 2건 누락 (1건 보정 대기)
        ["업체 탭 없음", 2, 0, [["2026-12-06", 1, 1, true, 4], ["2026-12-09", 1, 1, true, 1]]], // 셀틱 내부는 전체에서도 제외
        ["삼원무역", 1, 0, [["2026-12-03", 1, 2, false, 7]]], // 종합 송장 있는 1건 포함 전체 2
      ]
    );
  });

  it("업체 제목줄 요약: 전체 누락 N일 · 일부 누락 N일", () => {
    assert.deepEqual(
      report.makers.map((m) => [m.maker, m.allMissingDays, m.partialMissingDays]),
      [
        ["히트컴퍼니", 0, 1],
        ["업체 탭 없음", 2, 0],
        ["삼원무역", 0, 1],
      ]
    );
    assert.deepEqual(summarizeDays([{ allMissing: true }, { allMissing: false }, { allMissing: true }]), {
      allMissingDays: 2,
      partialMissingDays: 1,
    });
  });

  it("줄을 펼치면 셀러 발주서별 상품·수량·수령인", () => {
    const day = report.makers[0].days[0];
    assert.deepEqual(
      day.sheets.map((s) => [s.sheetTitle, s.seller, s.rows.map((r) => [r.productName, r.quantity, r.recipientName])]),
      [["12/1 유승은", "유승은", [["냄비", 2, "가상수령인1"], ["프라이팬", 2, "가상수령인2"]]]]
    );
  });

  it("확인 필요: 번호 중복은 두 셀러 발주서, 종합 번호 중복, 송장 칸 이상, 번호 여러 개", () => {
    assert.deepEqual(
      report.checks.map((c) => [c.kind, c.maker, c.sheetTitle, c.count]),
      [
        ["duplicate", "삼원무역", "12/4 띵동이네", 1],
        ["duplicate", "삼원무역", "12/4 망고몰", 1],
        ["duplicate_jonghap", "업체 탭 없음", "12/7 모두다해", 1],
        ["duplicate_jonghap", "업체 탭 없음", "12/7 망고몰", 1],
        ["duplicate_jonghap", "업체 탭 없음", "12/8 일품몰", 2], // 합포장 2행(같은 수령인)은 빠짐
        ["malformed", "업체 탭 없음", "12/6 슬생마켓", 1],
        ["multiple", "삼원무역", "12/5 망고몰", 1],
      ]
    );
  });

  it("업체 탭을 못 읽으면 '종합'만으로 (보정 대기도 누락, 업체 탭 없음)", () => {
    const r = buildMissingInvoicesReport(ORDERS, null, TODAY);
    assert.equal(r.totals.missing, 8);
    assert.equal(r.totals.pendingFix, 0);
    assert.deepEqual(r.makers.map((m) => m.maker), ["업체 탭 없음"]);
  });

  const LEAKS = ["010-1234", "5678", "가상시", "12345", "가상 메모", "가상주문자"];

  it("이 날짜 요청 복사 (일부 누락): 안내 줄 + 발주일·상품명·수량·수령인만 (발주서명 없음)", () => {
    const text = buildDateRequestText(report.makers[0].days[0]);
    assert.deepEqual(text.split("\n"), [
      "12/1 발주분 송장 2건 회신 부탁드립니다 (전체 3건 중)",
      "발주일\t상품명\t수량\t수령인",
      "12/1\t냄비\t2\t가상수령인1",
      "12/1\t프라이팬\t2\t가상수령인2",
    ]);
    for (const leak of LEAKS) assert.ok(!text.includes(leak), `요청 목록에 노출: ${leak}`);
  });

  /** 발주서명(파일 칸 원문·제목)과 쇼핑몰명(시트 업체명 칸·DB 셀러명·별칭 표) */
  function orderSheetAndShopNames(orders: typeof ORDERS, r: typeof report): Set<string> {
    const names = new Set<string>();
    const add = (s: string) => s.trim() && names.add(s.trim());
    for (const [shop, aliases] of Object.entries(SELLER_SHEET_ALIASES)) {
      add(shop);
      aliases.forEach(add);
    }
    for (const o of orders) {
      add(o.fileName);
      add(o.sellerNameRaw);
      add(shopNameForSheetLabel(o.sellerName || o.sellerNameRaw));
    }
    for (const m of r.makers) for (const d of m.days) for (const s of d.sheets) add(s.sheetTitle);
    return names;
  }

  it("복사 문구(날짜별·업체 전체)에 발주서명·쇼핑몰명이 없음, 운영진 표에는 셀러명 유지", () => {
    const names = orderSheetAndShopNames(ORDERS, report);
    assert.ok(names.has("26.12.1. 유승은") && names.has("12/1 유승은") && names.has("주주픽") && names.has("복덩이몰"));
    const texts: string[] = [];
    for (const m of report.makers) {
      texts.push(buildMakerRequestText(m.maker, m.days));
      for (const d of m.days) texts.push(buildDateRequestText(d));
    }
    for (const text of texts) {
      for (const name of names) assert.ok(!text.includes(name), `복사 문구에 발주서명·쇼핑몰명 노출: ${name}`);
    }
    // 화면 표(펼친 줄)에는 발주서 제목·셀러명 그대로
    assert.equal(report.makers[0].days[0].sheets[0].sheetTitle, "12/1 유승은");
    assert.equal(report.makers[0].days[0].sheets[0].seller, "유승은");
  });

  it("수령인은 원래 이름 그대로 복사 (셀러와 같은 이름이어도), 발주서명만 빠짐", () => {
    const orders = parseJonghap([
      HEADER,
      row("26.12.2", "26.12.2. 유승은", "유승은", "냄비", "유승은"), // 수령인 = 셀러 본인 이름
      row("", "", "", "냄비", "가상수령인20"),
    ]);
    const r = buildMissingInvoicesReport(orders, null, TODAY);
    const day = r.makers[0].days[0];
    const text = buildDateRequestText({ ...day, allMissing: false });
    assert.deepEqual(text.split("\n").slice(1), [
      "발주일\t상품명\t수량\t수령인",
      "12/2\t냄비\t2\t유승은",
      "12/2\t냄비\t2\t가상수령인20",
    ]);
    for (const title of ["26.12.2. 유승은", "12/2 유승은"]) assert.ok(!text.includes(title), `발주서명 노출: ${title}`);
  });

  it("이 날짜 요청 복사 (전체 누락): 목록 대신 한 줄", () => {
    const text = buildDateRequestText(report.makers[1].days[0]);
    assert.equal(text, "12/6 발주분 송장 전체(1건) 회신 부탁드립니다");
  });

  it("업체 전체 요청 복사: 업체명 줄 + 날짜별(오래된 날짜부터), 전체 누락 날짜는 한 줄", () => {
    const text = buildMakerRequestText("업체 탭 없음", report.makers[1].days);
    assert.equal(
      text,
      [
        "[업체 탭 없음] 송장 회신 요청 2건",
        "12/6 발주분 송장 전체(1건) 회신 부탁드립니다",
        "12/9 발주분 송장 전체(1건) 회신 부탁드립니다",
      ].join("\n\n")
    );
    const all = report.makers.map((m) => buildMakerRequestText(m.maker, m.days)).join("\n");
    for (const leak of LEAKS) assert.ok(!all.includes(leak), `요청 목록에 노출: ${leak}`);
  });
});
