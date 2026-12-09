import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getSheetNamesForShop, SELLER_SHEET_ALIASES } from "../lib/seller-aliases";
import { parseJonghap, type SheetCell } from "../lib/sheet-orders";
import {
  addMonthsIso,
  buildShipmentList,
  courierLabelFor,
  EMPTY_SEARCH,
  filterShipments,
  formatOrderSheetTitle,
  groupByOrderSheet,
  latestOrderDate,
  resolveSearch,
  selectShipmentView,
} from "../lib/shipments";

// 고객 정보는 모두 가짜. 셀러 표기만 실제 값.
function row(
  date: string, file: string, seller: string, product: string, recipient: string,
  courier = "", invoice = "", qty: SheetCell = 1
): SheetCell[] {
  return [date, file, seller, product, qty, "가상주문자", recipient, "010-0000-0000", "",
    "00000", "가상시 가상구", "", 10000, 3000, 13000, "", "", "", "", courier, invoice];
}

const TODAY = "2026-12-08";

const ROWS: SheetCell[][] = [
  ["발주일", "파일", "업체명"],
  row("26.12.1", "12/1A", "유승은", "상품A", "가상수령인1", "롯데", "1111-2222"),
  row("", "", "", "상품B", "가상수령인2"),
  row("26.12.1", "12/1B", "띵동이네", "상품C", "가상수령인3", "CJ", "9999"),
  row("26.12.5", "12/5A", "유승은", "상품D", "가상수령인4"),
  row("26.12.5", "12/5클", "유승은", "상품E", "가상수령인5", "한진", "5555"),
  row("26.11.20", "11/20클", "유승은", "상품H", "가상수령인7"),
  row("26.12.7", "12/7A", "주주픽", "상품F", "가상수령인6"),
  row("26.12.7", "12/7셀틱", "셀틱", "상품G", "내부"),
];
const ORDERS = parseJonghap(ROWS);

describe("buildShipmentList", () => {
  const list = buildShipmentList(ORDERS, getSheetNamesForShop("유승은"), TODAY);

  it("그 셀러 행만", () => {
    assert.deepEqual(list.map((i) => i.productName).sort(), ["상품A", "상품B", "상품D", "상품E", "상품H"]);
  });

  it("최신 발주가 위로, 같은 날 안에서는 '종합' 시트 행 순서 그대로", () => {
    // 12/5: 12/5A(상품D)가 시트에서 12/5클(상품E)보다 위
    assert.deepEqual(list.map((i) => i.productName), ["상품D", "상품E", "상품A", "상품B", "상품H"]);
  });

  it("허용 열 + 조회 링크·택배사 이름·대기 일수만", () => {
    assert.deepEqual(Object.keys(list[0]).sort(), [
      "claim", "courier", "courierLabel", "fileName", "invoiceNo", "isClaim", "orderDate", "productName",
      "quantity", "recipientName", "status", "trackingLinks", "trackingUrl", "waitingDays",
    ]);
    const json = JSON.stringify(list);
    for (const leak of ["010-0000", "가상시", "00000", "13000", "가상주문자", "띵동이네", "가상수령인3", "9999"]) {
      assert.ok(!json.includes(leak), `노출됨: ${leak}`);
    }
  });

  it("발송됨은 조회 링크, 송장 대기는 대기 일수", () => {
    const a = list.find((i) => i.productName === "상품A")!;
    assert.equal(a.status, "발송됨");
    assert.ok(a.trackingUrl?.includes("11112222"));
    assert.equal(a.courierLabel, "롯데택배");
    assert.equal(a.waitingDays, null);

    assert.equal(a.trackingLinks.length, 1);
    assert.equal(a.trackingLinks[0].url, a.trackingUrl);

    const b = list.find((i) => i.productName === "상품B")!;
    assert.equal(b.status, "송장 대기");
    assert.equal(b.trackingUrl, null);
    assert.deepEqual(b.trackingLinks, []);
    assert.equal(b.waitingDays, 7);
  });

  it("송장 없는 클레임은 '클레임 처리 중', 경과 일수 없음", () => {
    const h = list.find((i) => i.productName === "상품H")!;
    assert.equal(h.isClaim, true);
    assert.equal(h.status, "클레임 처리 중");
    assert.equal(h.waitingDays, null);
    assert.equal(h.trackingUrl, null);
  });

  it("송장 있는 클레임은 발송됨 + 조회 링크", () => {
    const e = list.find((i) => i.productName === "상품E")!;
    assert.equal(e.isClaim, true);
    assert.equal(e.status, "발송됨");
    assert.ok(e.trackingUrl);
  });
});

describe("셀러 분리 (다른 셀러 표기로 요청해도 남의 행이 안 나옴)", () => {
  it("모든 등록 셀러: 결과의 모든 행이 자기 표기 행", () => {
    const owner = new Map(ORDERS.map((o) => [o.productName, o.sellerName]));
    for (const [shop, aliases] of Object.entries(SELLER_SHEET_ALIASES)) {
      const list = buildShipmentList(ORDERS, getSheetNamesForShop(shop), TODAY);
      for (const item of list) {
        assert.ok(aliases.includes(owner.get(item.productName)!), `${shop}에 남의 행: ${item.productName}`);
      }
    }
  });

  it("남의 표기를 셀러명으로 가진 셀러는 아무것도 못 봄", () => {
    // 예: shops.name이 '주주픽'인 다른 셀러
    assert.deepEqual(buildShipmentList(ORDERS, getSheetNamesForShop("주주픽"), TODAY), []);
  });

  it("셀틱 내부 행은 누구에게도 안 나옴", () => {
    assert.deepEqual(buildShipmentList(ORDERS, ["셀틱"], TODAY), []);
    assert.deepEqual(buildShipmentList(ORDERS, getSheetNamesForShop("셀틱"), TODAY), []);
  });

  it("주주네는 '주주픽' 표기 행을 본다", () => {
    const list = buildShipmentList(ORDERS, getSheetNamesForShop("주주네"), TODAY);
    assert.deepEqual(list.map((i) => i.productName), ["상품F"]);
  });

  it("빈 표기 목록은 빈 결과", () => {
    assert.deepEqual(buildShipmentList(ORDERS, [], TODAY), []);
  });
});

describe("filterShipments", () => {
  const list = buildShipmentList(ORDERS, getSheetNamesForShop("유승은"), TODAY);
  const names = (f: Parameters<typeof filterShipments>[1]) => filterShipments(list, f).map((i) => i.productName);

  it("기간 (양 끝 포함)", () => {
    assert.deepEqual(names({ from: "2026-12-05" }), ["상품D", "상품E"]);
    assert.deepEqual(names({ to: "2026-12-01" }), ["상품A", "상품B", "상품H"]);
    assert.deepEqual(names({ from: "2026-12-02", to: "2026-12-04" }), []);
  });

  it("상품·수령인 (공백·대소문자 무시, 부분 일치)", () => {
    assert.deepEqual(names({ product: "상품 d" }), ["상품D"]);
    assert.deepEqual(names({ recipient: "수령인1" }), ["상품A"]);
  });

  it("상태·클레임만", () => {
    assert.deepEqual(names({ status: "발송됨" }), ["상품E", "상품A"]);
    assert.deepEqual(names({ status: "송장 대기" }), ["상품D", "상품B"]);
    assert.deepEqual(names({ status: "클레임 처리 중" }), ["상품H"]);
    assert.deepEqual(names({ claimOnly: true }), ["상품E", "상품H"]);
    assert.equal(filterShipments(list, { status: "all" }).length, 5);
  });
});

describe("검색 조건 (조회 버튼으로 적용)", () => {
  const items = [
    { orderDate: "2026-12-07" }, { orderDate: "2026-11-20" }, { orderDate: "26.13.40" }, { orderDate: "2026-12-05" },
  ];

  it("latestOrderDate: 날짜로 바뀐 값 중 가장 늦은 날", () => {
    assert.equal(latestOrderDate(items), "2026-12-07");
    assert.equal(latestOrderDate([]), null);
  });

  it("addMonthsIso: 한 달 전, 말일 넘침 보정, 해 넘김", () => {
    assert.equal(addMonthsIso("2026-12-08", -1), "2026-11-08");
    assert.equal(addMonthsIso("2026-03-31", -1), "2026-02-28");
    assert.equal(addMonthsIso("2027-01-15", -1), "2026-12-15");
  });

  it("처음(조건 없음): 목록의 최근 일자 하루", () => {
    const r = resolveSearch(EMPTY_SEARCH, items, TODAY);
    assert.equal(r.mode, "day");
    assert.deepEqual([r.from, r.to], ["2026-12-07", "2026-12-07"]);
  });

  it("일자를 고르면 그 하루", () => {
    const r = resolveSearch({ ...EMPTY_SEARCH, date: "2026-12-01" }, items, TODAY);
    assert.deepEqual([r.mode, r.filter.from, r.filter.to], ["day", "2026-12-01", "2026-12-01"]);
  });

  it("이름이 있으면 최근 1개월 (고른 하루는 쓰지 않음)", () => {
    const r = resolveSearch({ ...EMPTY_SEARCH, recipient: " 가상수령인 ", date: "2026-12-01" }, items, TODAY);
    assert.equal(r.mode, "recent_month");
    assert.deepEqual([r.filter.from, r.filter.to, r.filter.recipient], ["2026-11-08", TODAY, "가상수령인"]);
  });

  it("기간 설정을 켜면 그 기간 + 이름·상품, 1개월보다 이전도 조회", () => {
    const r = resolveSearch(
      { recipient: "가상수령인7", date: "", range: { from: "2026-10-01", to: "" }, product: "상품H" },
      items, TODAY
    );
    assert.equal(r.mode, "range");
    assert.deepEqual(r.filter, { from: "2026-10-01", to: undefined, recipient: "가상수령인7", product: "상품H" });
  });

  it("실제 목록에 적용: 이름 검색 1개월 밖 건은 기간 설정으로만 보인다", () => {
    const today = "2026-12-25";
    const list = buildShipmentList(ORDERS, getSheetNamesForShop("유승은"), today);
    const run = (s: Parameters<typeof resolveSearch>[0]) =>
      filterShipments(list, resolveSearch(s, list, today).filter).map((i) => i.productName);
    assert.deepEqual(run({ ...EMPTY_SEARCH, recipient: "가상수령인7" }), []); // 11/20 건은 최근 1개월(11/25~) 밖
    assert.deepEqual(
      run({ ...EMPTY_SEARCH, recipient: "가상수령인7", range: { from: "2026-11-01", to: today } }),
      ["상품H"]
    );
    assert.deepEqual(run(EMPTY_SEARCH), ["상품D", "상품E"]); // 처음 화면: 최근 일자 12/5 하루
  });
});

describe("courierLabelFor", () => {
  it("아는 택배사는 정식 이름, 짧은 표기는 그대로, 주소 같은 긴 값은 빈칸", () => {
    assert.equal(courierLabelFor("cj대한통운"), "CJ대한통운");
    assert.equal(courierLabelFor("가상택배"), "가상택배");
    assert.equal(courierLabelFor("가상시 가상구 가상로 12 (가상동) 101동 202호"), "");
    assert.equal(courierLabelFor("010-0000-0000"), "");
    assert.equal(courierLabelFor(""), "");
  });
});

describe("발주서 제목·묶음", () => {
  it("formatOrderSheetTitle: 'YY.M.D.A 셀러' → 'M/D 셀러A'", () => {
    assert.equal(formatOrderSheetTitle("26.12.8.A 모두다해"), "12/8 모두다해A");
    assert.equal(formatOrderSheetTitle("26.12.8. 모두다해"), "12/8 모두다해");
    assert.equal(formatOrderSheetTitle("26.12.8 모두다해"), "12/8 모두다해");
    assert.equal(formatOrderSheetTitle("26.11.30.b 유승은"), "11/30 유승은B");
    assert.equal(formatOrderSheetTitle("26.12.2. 유승은A"), "12/2 유승은A");
    assert.equal(formatOrderSheetTitle("11/30클"), "11/30클");
    assert.equal(formatOrderSheetTitle("12/8"), "12/8");
  });

  it("같은 날 발주서 A·B 순서는 시트 순서, 이어지는 행끼리 묶음", () => {
    const rows: SheetCell[][] = [
      ["발주일", "파일", "업체명"],
      row("26.12.8", "26.12.8. 유승은", "유승은", "상품1", "가상수령인1"),
      row("", "", "", "상품2", "가상수령인2"),
      row("26.12.8", "26.12.8. 띵동이네", "띵동이네", "상품X", "가상수령인9"),
      row("26.12.8", "26.12.8.A 유승은", "유승은", "상품3", "가상수령인3"),
      row("26.12.7", "26.12.7. 유승은", "유승은", "상품4", "가상수령인4"),
    ];
    const list = buildShipmentList(parseJonghap(rows), ["유승은"], TODAY);
    const groups = groupByOrderSheet(list);
    assert.deepEqual(
      groups.map((g) => [g.title, g.items.map((i) => i.productName)]),
      [
        ["12/8 유승은", ["상품1", "상품2"]],
        ["12/8 유승은A", ["상품3"]],
        ["12/7 유승은", ["상품4"]],
      ]
    );
  });
});

describe("클레임 탭·클레임 상태 문구", () => {
  const today = "2026-12-25";
  const rows: SheetCell[][] = [
    ["발주일", "파일", "업체명"],
    row("26.12.20", "26.12.20. 유승은", "유승은", "일반", "가상수령인1"),
    claimRow("26.11.3", "11/3클", "유승은", "반품상품", "변심반품(11/30 환불완료)", "발주 완료"),
    claimRow("26.12.1", "12/1클", "유승은", "교환상품", "교환", "발주 요청"),
    claimRow("26.12.2", "12/2클", "유승은", "누락상품", "배송누락", "발주 요청"),
  ];
  function claimRow(date: string, file: string, seller: string, product: string, etc: string, flag: string): SheetCell[] {
    const r = row(date, file, seller, product, "가상수령인");
    r[11] = "가상 메모 010-1111-2222";
    r[17] = flag;
    r[18] = etc;
    return r;
  }
  const list = buildShipmentList(parseJonghap(rows), ["유승은"], today);

  it("클레임 탭은 날짜 조건 없이 전체 클레임, 최신순", () => {
    const resolved = resolveSearch(EMPTY_SEARCH, list, today); // 처음 화면: 12/20 하루
    assert.deepEqual(selectShipmentView(list, resolved, "all").map((i) => i.productName), ["일반"]);
    assert.deepEqual(
      selectShipmentView(list, resolved, "claim").map((i) => i.productName),
      ["누락상품", "교환상품", "반품상품"]
    );
  });

  it("클레임 탭에도 이름 조건은 적용", () => {
    const resolved = resolveSearch({ ...EMPTY_SEARCH, recipient: "없는이름" }, list, today);
    assert.deepEqual(selectShipmentView(list, resolved, "claim"), []);
  });

  it("셀러에게는 상태 문구만, 기타·발주·배송메모 원문은 나가지 않음", () => {
    const by = (p: string) => list.find((i) => i.productName === p)!;
    assert.equal(by("반품상품").claim?.label, "반품 · 환불 완료");
    assert.equal(by("교환상품").claim?.label, "교환 접수");
    assert.equal(by("누락상품").claim?.label, "재발송 접수");
    assert.equal(by("일반").claim, null);
    const json = JSON.stringify(list);
    for (const leak of ["변심반품(", "11/30 환불완료", "발주 완료", "발주 요청", "가상 메모", "010-1111"]) {
      assert.ok(!json.includes(leak), `노출됨: ${leak}`);
    }
  });
});
