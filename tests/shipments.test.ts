import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getSheetNamesForShop, SELLER_SHEET_ALIASES } from "../lib/seller-aliases";
import { parseJonghap, type SheetCell } from "../lib/sheet-orders";
import { buildShipmentList, filterShipments } from "../lib/shipments";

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

  it("최신 발주가 위로, 같은 날은 나중 발주서가 위, 발주서 안은 시트 순서", () => {
    assert.deepEqual(list.map((i) => i.productName), ["상품E", "상품D", "상품A", "상품B", "상품H"]);
  });

  it("허용 열 + 조회 링크·택배사 이름·대기 일수만", () => {
    assert.deepEqual(Object.keys(list[0]).sort(), [
      "courier", "courierLabel", "fileName", "invoiceNo", "isClaim", "orderDate", "productName",
      "quantity", "recipientName", "status", "trackingUrl", "waitingDays",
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

    const b = list.find((i) => i.productName === "상품B")!;
    assert.equal(b.status, "송장 대기");
    assert.equal(b.trackingUrl, null);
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
    assert.deepEqual(names({ from: "2026-12-05" }), ["상품E", "상품D"]);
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
