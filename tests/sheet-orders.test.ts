import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSellerViews,
  classifyChange,
  diffOrders,
  filterBySeller,
  findByInvoice,
  looksLikeFileName,
  makeRowKey,
  matchOrders,
  parseJonghap,
  parseSheetDate,
  parseSheetNumber,
  daysBetween,
  pendingAgeBucket,
  todayKstIso,
  toSellerView,
  type SheetCell,
  type SheetOrder,
} from "../lib/sheet-orders";

// 고객 정보는 모두 가짜. 셀러 표기만 실제 값 사용.
type RowInput = Partial<{
  date: string; file: string; seller: string; product: string; qty: SheetCell;
  orderer: string; recipient: string; phone1: string; phone2: string; zip: string;
  address: string; memo: string; price: SheetCell; ship: SheetCell; total: SheetCell;
  deposit: SheetCell; depositStatus: string; flag: string; etc: string;
  courier: string; invoice: string;
}>;

function row(r: RowInput): SheetCell[] {
  return [
    r.date ?? "", r.file ?? "", r.seller ?? "", r.product ?? "", r.qty ?? "",
    r.orderer ?? "", r.recipient ?? "", r.phone1 ?? "", r.phone2 ?? "", r.zip ?? "",
    r.address ?? "", r.memo ?? "", r.price ?? "", r.ship ?? "", r.total ?? "",
    r.deposit ?? "", r.depositStatus ?? "", r.flag ?? "", r.etc ?? "",
    r.courier ?? "", r.invoice ?? "",
  ];
}

const HEADER: SheetCell[] = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2",
  "우편번호", "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주",
  "기타", "택배사", "송장번호",
];

/** 셀러 표기 매핑 (테스트용 — DB 테이블은 D단계) */
const SELLER_ALIASES: Record<string, string[]> = {
  주주네: ["주주네", "주주픽"],
  리빙유마켓: ["유승은"],
  짠주부: ["조유란"],
  일품몰: ["일품몰", "이슬기"],
  밝은집: ["이소영"],
  잘샀네몰: ["잘샀네몰", "잘샀네몰(민경)"],
};

/** 셀러A 발주서 1개(3줄) + 빈 행 + 셀러B 발주서 1개(2줄) */
function sampleRows(): SheetCell[][] {
  return [
    HEADER,
    row({ date: "26.12.1", file: "12/1A", seller: "셀러A", product: "테스트상품1", qty: "2",
      recipient: "가상수령인1", phone1: "010-0000-0001", address: "가상시 가상구 1",
      price: "10,000", ship: "3,000", total: "23,000", courier: "롯데", invoice: "1111-2222-3333" }),
    row({ product: "테스트상품2", qty: 1, recipient: "가상수령인2", phone1: "010-0000-0002",
      address: "가상시 가상구 2", price: 5000, ship: 3000, total: 8000 }),
    row({ product: "테스트상품1", qty: 1, recipient: "가상수령인3", phone1: "010-0000-0003",
      address: "가상시 가상구 3" }),
    row({}),
    row({ date: "26.12.2", file: "12/2셀러B", seller: "셀러B", product: "테스트상품9", qty: 1,
      recipient: "가상수령인9", phone1: "010-0000-0009", address: "가상시 다른구 9",
      courier: "CJ대한통운", invoice: "999988887777" }),
    row({ product: "테스트상품8", qty: 3, recipient: "가상수령인8", phone1: "010-0000-0008",
      address: "가상시 다른구 8" }),
  ];
}

function first(orders: SheetOrder[], recipient: string): SheetOrder {
  const o = orders.find((x) => x.recipientName === recipient);
  assert.ok(o, `${recipient} 행이 없음`);
  return o;
}

describe("parseSheetNumber", () => {
  it("콤마·원 표기·숫자 셀을 숫자로", () => {
    assert.equal(parseSheetNumber("12,000"), 12000);
    assert.equal(parseSheetNumber("₩3,000원"), 3000);
    assert.equal(parseSheetNumber(500), 500);
    assert.equal(parseSheetNumber("-1,000"), -1000);
  });
  it("빈칸·문자는 null", () => {
    assert.equal(parseSheetNumber(""), null);
    assert.equal(parseSheetNumber("-"), null);
    assert.equal(parseSheetNumber(undefined), null);
    assert.equal(parseSheetNumber("확인중"), null);
  });
});

describe("parseSheetDate", () => {
  it("YY.M.D 글자 → YYYY-MM-DD", () => {
    assert.equal(parseSheetDate("26.11.2"), "2026-11-02");
    assert.equal(parseSheetDate("26.1.15"), "2026-01-15");
    assert.equal(parseSheetDate(" 26. 11. 2. "), "2026-11-02");
    assert.equal(parseSheetDate("2026.12.31"), "2026-12-31");
  });
  it("없는 날짜·다른 형식은 null", () => {
    assert.equal(parseSheetDate("26.2.30"), null);
    assert.equal(parseSheetDate("26.13.1"), null);
    assert.equal(parseSheetDate("11/2"), null);
    assert.equal(parseSheetDate(""), null);
    assert.equal(parseSheetDate("발주일"), null);
  });
});

describe("송장 대기 기간", () => {
  it("todayKstIso: 한국 시간 기준", () => {
    assert.equal(todayKstIso(new Date("2026-12-07T15:30:00Z")), "2026-12-08");
    assert.equal(todayKstIso(new Date("2026-12-07T14:59:00Z")), "2026-12-07");
  });

  it("daysBetween", () => {
    assert.equal(daysBetween("2026-12-01", "2026-12-08"), 7);
    assert.equal(daysBetween("2026-11-30", "2026-12-01"), 1);
    assert.equal(daysBetween("2026-12-08", "2026-12-08"), 0);
    assert.equal(daysBetween("26.12.1", "2026-12-08"), null);
  });

  it("pendingAgeBucket: 2일 이내 / 3~7일 / 8일 이상 경계", () => {
    const today = "2026-12-10";
    assert.equal(pendingAgeBucket("2026-12-10", today), "2일 이내");
    assert.equal(pendingAgeBucket("2026-12-08", today), "2일 이내");
    assert.equal(pendingAgeBucket("2026-12-07", today), "3~7일");
    assert.equal(pendingAgeBucket("2026-12-03", today), "3~7일");
    assert.equal(pendingAgeBucket("2026-12-02", today), "8일 이상");
    assert.equal(pendingAgeBucket("2026-12-12", today), "2일 이내"); // 미래 날짜
    assert.equal(pendingAgeBucket(null, today), "날짜 없음");
  });
});

describe("parseJonghap", () => {
  it("머리글·완전히 빈 행은 건너뛴다", () => {
    assert.equal(parseJonghap(sampleRows()).length, 5);
  });

  it("발주일·파일·업체명을 아래로 채운다", () => {
    const orders = parseJonghap(sampleRows());
    for (const name of ["가상수령인1", "가상수령인2", "가상수령인3"]) {
      const o = first(orders, name);
      assert.equal(o.orderDateRaw, "26.12.1");
      assert.equal(o.orderDate, "2026-12-01");
      assert.equal(o.fileName, "12/1A");
      assert.equal(o.sellerName, "셀러A");
      assert.deepEqual(o.anomalies, []);
    }
    for (const name of ["가상수령인9", "가상수령인8"]) {
      const o = first(orders, name);
      assert.equal(o.orderDate, "2026-12-02");
      assert.equal(o.fileName, "12/2셀러B");
      assert.equal(o.sellerName, "셀러B");
    }
  });

  it("빈 행을 사이에 두어도 같은 발주서의 채우기는 이어진다", () => {
    const orders = parseJonghap([
      row({ date: "26.12.3", file: "F1", seller: "셀러A", product: "P", recipient: "R1" }),
      row({}),
      row({ product: "P", recipient: "R2" }),
    ]);
    assert.equal(orders.length, 2);
    assert.equal(orders[1].fileName, "F1");
    assert.equal(orders[1].sellerName, "셀러A");
  });

  it("업체명이 빈 새 발주서는 앞 셀러를 이어받지 않고 seller_missing", () => {
    const orders = parseJonghap([
      row({ date: "26.12.3", file: "F1", seller: "셀러A", product: "P", recipient: "R1" }),
      row({ file: "F2", product: "P", recipient: "R2" }),
    ]);
    assert.equal(orders[1].fileName, "F2");
    assert.equal(orders[1].sellerName, "");
    assert.deepEqual(orders[1].anomalies, ["seller_missing"]);
    assert.equal(orders[1].orderDate, "2026-12-03"); // 날짜는 이어받음
  });

  it("발주일을 못 바꾸면 원문 보관 + date_unparsed", () => {
    const [o] = parseJonghap([row({ date: "12월초", file: "F", seller: "셀러A", product: "P" })]);
    assert.equal(o.orderDateRaw, "12월초");
    assert.equal(o.orderDate, null);
    assert.ok(o.anomalies.includes("date_unparsed"));
    assert.equal(toSellerView(o).orderDate, "12월초");
  });

  it("짧게 잘린 행(뒤쪽 빈 열 생략)도 읽는다", () => {
    const orders = parseJonghap([["26.12.4", "F3", "셀러A", "P", "1", "", "R"]]);
    assert.equal(orders.length, 1);
    assert.equal(orders[0].invoiceNo, "");
    assert.equal(orders[0].quantity, 1);
  });

  it("숫자 열을 변환한다", () => {
    const o = first(parseJonghap(sampleRows()), "가상수령인1");
    assert.equal(o.quantity, 2);
    assert.equal(o.purchasePrice, 10000);
    assert.equal(o.shippingFee, 3000);
    assert.equal(o.total, 23000);
    assert.equal(o.sourceRow, 2);
  });
});

describe("클레임·이상 행·내부 주문", () => {
  it("파일명에 '클'이 있으면 isClaim (묶음 전체)", () => {
    const orders = parseJonghap([
      row({ date: "26.11.30", file: "11/30클", seller: "주주네", product: "P1", recipient: "R1" }),
      row({ product: "P2", recipient: "R2" }),
      row({ date: "26.11.30", file: "11/30A", seller: "주주네", product: "P3", recipient: "R3" }),
    ]);
    assert.deepEqual(orders.map((o) => o.isClaim), [true, true, false]);
    assert.equal(toSellerView(orders[0]).isClaim, true);
  });

  it("셀러 상태: 송장 없는 클레임은 '클레임 처리 중'", () => {
    const orders = parseJonghap([
      row({ date: "26.11.30", file: "11/30클", seller: "주주네", product: "P1", recipient: "R1" }),
      row({ date: "26.11.30", file: "11/30클B", seller: "주주네", product: "P2", recipient: "R2", invoice: "123" }),
      row({ date: "26.11.30", file: "11/30A", seller: "주주네", product: "P3", recipient: "R3" }),
    ]);
    assert.deepEqual(orders.map((o) => toSellerView(o).status), ["클레임 처리 중", "발송됨", "송장 대기"]);
  });

  it("looksLikeFileName", () => {
    for (const s of ["11/30클", "12/1A", "26.11.2", "26.11.2.A"]) assert.ok(looksLikeFileName(s), s);
    for (const s of ["주주네", "잘샀네몰(민경)", "셀틱", "클린샵", ""]) assert.ok(!looksLikeFileName(s), s);
  });

  it("업체명 칸에 파일명 같은 값 → 셀러명으로 안 쓰고 이상 행 (묶음 전체)", () => {
    const orders = parseJonghap([
      row({ date: "26.11.30", file: "11/30클", seller: "11/30클", product: "P1", recipient: "R1", invoice: "777" }),
      row({ product: "P2", recipient: "R2" }),
    ]);
    for (const o of orders) {
      assert.equal(o.sellerName, "");
      assert.equal(o.sellerNameRaw, "11/30클");
      assert.ok(o.anomalies.includes("seller_looks_like_file"));
    }
    // 어떤 셀러 화면에도 나오지 않음
    const allAliases = Object.values(SELLER_ALIASES).flat();
    assert.equal(filterBySeller(orders, allAliases).length, 0);
    assert.equal(filterBySeller(orders, ["11/30클"]).length, 0);
    assert.deepEqual(findByInvoice(orders, "777", ["11/30클"]), []);
  });

  it("업체명 '셀틱'은 내부 주문 → 셀러 화면·송장 찾기에서 제외", () => {
    const orders = parseJonghap([
      row({ date: "26.12.1", file: "12/1셀틱", seller: "셀틱", product: "P", recipient: "R", invoice: "888" }),
      row({ date: "26.12.1", file: "12/1주주", seller: "주주네", product: "P", recipient: "R2" }),
    ]);
    assert.equal(orders[0].isInternal, true);
    assert.equal(orders[1].isInternal, false);
    // '셀틱'을 표기 목록에 넣어도 나오지 않음
    assert.deepEqual(buildSellerViews(orders, ["셀틱"]), []);
    assert.equal(filterBySeller(orders, ["셀틱", "주주네"]).length, 1);
    assert.deepEqual(findByInvoice(orders, "888", ["셀틱"]), []);
  });
});

describe("makeRowKey", () => {
  it("같은 파일 안 같은 수령인·제품 두 줄은 키가 다르다", () => {
    const orders = parseJonghap([
      row({ date: "26.12.5", file: "F", seller: "셀러A", product: "P", recipient: "R", phone1: "010-0000-0001" }),
      row({ product: "P", recipient: "R", phone1: "010-0000-0001" }),
    ]);
    assert.equal(orders[0].seqInFile, 1);
    assert.equal(orders[1].seqInFile, 2);
    assert.notEqual(orders[0].rowKey, orders[1].rowKey);
  });

  it("공백·하이픈 차이는 같은 키", () => {
    const a = makeRowKey({ fileName: "12/5 A", recipientName: "가상 수령인", productName: "상품 1",
      phone1: "010-0000-0001", seqInFile: 1 });
    const b = makeRowKey({ fileName: "12/5A", recipientName: "가상수령인", productName: "상품1",
      phone1: "01000000001", seqInFile: 1 });
    assert.equal(a, b);
  });

  it("다른 행이 끼어들어도 기존 행의 키는 그대로", () => {
    const before = parseJonghap([
      row({ date: "26.12.5", file: "F", seller: "셀러A", product: "P", recipient: "R1" }),
      row({ product: "P", recipient: "R2" }),
    ]);
    const after = parseJonghap([
      row({ date: "26.12.5", file: "F", seller: "셀러A", product: "새상품", recipient: "R0" }),
      row({ product: "P", recipient: "R1" }),
      row({ product: "P", recipient: "R2" }),
    ]);
    assert.equal(first(before, "R1").rowKey, first(after, "R1").rowKey);
    assert.equal(first(before, "R2").rowKey, first(after, "R2").rowKey);
  });

  it("다른 파일이면 같은 수령인·제품이라도 키가 다르다", () => {
    const orders = parseJonghap([
      row({ date: "26.12.5", file: "F1", seller: "셀러A", product: "P", recipient: "R" }),
      row({ date: "26.12.5", file: "F2", seller: "셀러A", product: "P", recipient: "R" }),
    ]);
    assert.notEqual(orders[0].rowKey, orders[1].rowKey);
  });
});

describe("classifyChange", () => {
  const base = () => first(parseJonghap(sampleRows()), "가상수령인2"); // 송장 없음

  it("같으면 same", () => {
    assert.equal(classifyChange(base(), base()), "same");
  });

  it("송장번호 하이픈·공백 차이는 same", () => {
    const saved = { ...base(), courier: "롯데", invoiceNo: "1111-2222-3333" };
    const cur = { ...base(), courier: "롯데", invoiceNo: "1111 2222 3333" };
    assert.equal(classifyChange(saved, cur), "same");
  });

  it("비어 있던 택배사·송장번호가 채워지면 auto", () => {
    const cur = { ...base(), courier: "롯데택배", invoiceNo: "123456789012" };
    assert.equal(classifyChange(base(), cur), "auto");
    assert.deepEqual(diffOrders(base(), cur).map((c) => c.field).sort(), ["courier", "invoiceNo"]);
  });

  it("입금여부 같은 기록용 필드만 바뀌면 auto", () => {
    assert.equal(classifyChange(base(), { ...base(), depositStatus: "확인" }), "auto");
  });

  it("송장번호가 다른 번호로 바뀌면 review", () => {
    const saved = { ...base(), courier: "롯데", invoiceNo: "111" };
    assert.equal(classifyChange(saved, { ...saved, invoiceNo: "222" }), "review");
  });

  it("있던 송장번호가 지워지면 review", () => {
    const saved = { ...base(), courier: "롯데", invoiceNo: "111" };
    assert.equal(classifyChange(saved, { ...saved, invoiceNo: "" }), "review");
  });

  it("수량·제품명·금액·수령인 변경은 review", () => {
    const b = base();
    assert.equal(classifyChange(b, { ...b, quantity: 5 }), "review");
    assert.equal(classifyChange(b, { ...b, productName: "다른상품" }), "review");
    assert.equal(classifyChange(b, { ...b, purchasePrice: 9999 }), "review");
    assert.equal(classifyChange(b, { ...b, shippingFee: 0 }), "review");
    assert.equal(classifyChange(b, { ...b, total: 1 }), "review");
    assert.equal(classifyChange(b, { ...b, recipientName: "다른수령인" }), "review");
  });

  it("업체명이 바뀌면 review", () => {
    const b = base();
    assert.equal(classifyChange(b, { ...b, sellerNameRaw: "셀러B" }), "review");
  });

  it("송장 채움(auto)과 수량 변경(review)이 같이 있으면 review", () => {
    const b = base();
    assert.equal(classifyChange(b, { ...b, invoiceNo: "123", quantity: 9 }), "review");
  });
});

describe("matchOrders (방법 1: 키 → 송장번호 → 연락처1)", () => {
  const savedRows = () => [
    row({ date: "26.12.1", file: "F", seller: "주주네", product: "P1", recipient: "가상수령인1",
      phone1: "010-0000-0001", invoice: "" }),
    row({ product: "P2", recipient: "가상수령인2", phone1: "010-0000-0002", courier: "롯데", invoice: "222" }),
    row({ product: "P3", recipient: "가상수령인3", phone1: "010-0000-0003" }),
  ];

  it("아무것도 안 바뀌면 모두 key·same, 추가·누락 없음", () => {
    const r = matchOrders(parseJonghap(savedRows()), parseJonghap(savedRows()));
    assert.equal(r.pairs.length, 3);
    assert.ok(r.pairs.every((p) => p.matchedBy === "key" && p.kind === "same"));
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.missing, []);
  });

  it("송장 채움은 key 짝 + auto", () => {
    const cur = savedRows();
    cur[0] = row({ date: "26.12.1", file: "F", seller: "주주네", product: "P1", recipient: "가상수령인1",
      phone1: "010-0000-0001", courier: "CJ", invoice: "111" });
    const r = matchOrders(parseJonghap(savedRows()), parseJonghap(cur));
    const p = r.pairs.find((x) => x.saved.recipientName === "가상수령인1")!;
    assert.equal(p.matchedBy, "key");
    assert.equal(p.kind, "auto");
  });

  it("수령인이 고쳐져 키가 바뀌어도 같은 파일·같은 송장번호면 짝지어 review", () => {
    const cur = savedRows();
    cur[1] = row({ product: "P2", recipient: "가상수령인2정정", phone1: "010-0000-0099", courier: "롯데", invoice: "2-2-2" });
    const r = matchOrders(parseJonghap(savedRows()), parseJonghap(cur));
    const p = r.pairs.find((x) => x.saved.recipientName === "가상수령인2")!;
    assert.equal(p.matchedBy, "invoice");
    assert.equal(p.kind, "review");
    assert.equal(p.current.recipientName, "가상수령인2정정");
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.missing, []);
  });

  it("제품명이 고쳐지고 송장이 없으면 연락처1로 짝지어 review", () => {
    const cur = savedRows();
    cur[2] = row({ product: "P3수정", recipient: "가상수령인3", phone1: "01000000003" });
    const r = matchOrders(parseJonghap(savedRows()), parseJonghap(cur));
    const p = r.pairs.find((x) => x.saved.recipientName === "가상수령인3")!;
    assert.equal(p.matchedBy, "phone1");
    assert.equal(p.kind, "review");
    assert.ok(p.changes.some((c) => c.field === "productName"));
    assert.deepEqual(r.added, []);
  });

  it("다른 파일의 같은 연락처1은 짝짓지 않는다 → 새 행", () => {
    const saved = parseJonghap(savedRows());
    const cur = parseJonghap([
      ...savedRows(),
      row({ date: "26.12.2", file: "G", seller: "주주네", product: "P9", recipient: "가상수령인1",
        phone1: "010-0000-0001" }),
    ]);
    const r = matchOrders(saved, cur);
    assert.equal(r.added.length, 1);
    assert.equal(r.added[0].fileName, "G");
  });

  it("시트에서 사라진 행은 missing으로만 돌려준다 (삭제 없음)", () => {
    const saved = parseJonghap(savedRows());
    const r = matchOrders(saved, parseJonghap(savedRows().slice(0, 1)));
    assert.equal(r.missing.length, 2);
    assert.equal(saved.length, 3); // 입력 배열을 건드리지 않음
    assert.deepEqual(matchOrders(saved, []).missing.length, 3); // 시트를 비운 경우
  });

  const twoLines = (a: string, b: string) => parseJonghap([
    row({ date: "26.12.1", file: "F", seller: "주주네", product: a, recipient: "R", phone1: "010-0000-0005" }),
    row({ product: b, recipient: "R", phone1: "010-0000-0005" }),
  ]);

  it("키로 먼저 짝지어진 행은 후보에서 빠진다", () => {
    const r = matchOrders(twoLines("A", "B"), twoLines("A2", "B"));
    const p = r.pairs.find((x) => x.matchedBy === "phone1")!;
    assert.equal(p.kind, "review");
    assert.equal(p.ambiguous, false);
    assert.equal(p.saved.productName, "A");
  });

  it("짝 후보가 여럿이면 ambiguous로 표시 (모두 review)", () => {
    const r = matchOrders(twoLines("A", "B"), twoLines("A2", "B2"));
    assert.equal(r.pairs.length, 2);
    assert.ok(r.pairs.every((p) => p.matchedBy === "phone1" && p.kind === "review"));
    assert.equal(r.pairs[0].ambiguous, true);
    assert.equal(r.pairs[1].ambiguous, false);
  });
});

describe("셀러 분리", () => {
  const orders = parseJonghap(sampleRows());

  it("filterBySeller: 자기 행만, 표기 여러 개 허용", () => {
    const a = filterBySeller(orders, ["셀러 A", "셀러A(구표기)"]);
    assert.equal(a.length, 3);
    assert.ok(a.every((o) => o.sellerName === "셀러A"));
  });

  it("filterBySeller: 부분 일치·빈 목록·빈 이름은 통과시키지 않음", () => {
    assert.equal(filterBySeller(orders, ["셀러"]).length, 0);
    assert.equal(filterBySeller(orders, []).length, 0);
    assert.equal(filterBySeller(orders, ["", "  "]).length, 0);
    const withBlank = parseJonghap([row({ file: "F", product: "P", recipient: "R" })]);
    assert.equal(filterBySeller(withBlank, ["", "셀러A"]).length, 0);
  });

  it("toSellerView: 허용 열만, 상태 표시", () => {
    const views = buildSellerViews(orders, ["셀러A"]);
    assert.deepEqual(Object.keys(views[0]).sort(), [
      "claim", "courier", "fileName", "invoiceNo", "isClaim", "orderDate", "productName", "quantity",
      "recipientName", "status",
    ]);
    assert.equal(views[0].orderDate, "2026-12-01");
    assert.equal(views[0].status, "발송됨");
    assert.equal(views[1].status, "송장 대기");
    const json = JSON.stringify(views);
    for (const leak of ["010-0000", "가상시", "10000", "셀러B", "가상수령인9", "999988887777"]) {
      assert.ok(!json.includes(leak), `셀러 화면에 노출됨: ${leak}`);
    }
  });

  it("findByInvoice: 하이픈·공백 무시하고 자기 송장 찾음", () => {
    const hit = findByInvoice(orders, " 1111 2222-3333 ", ["셀러A"]);
    assert.equal(hit.length, 1);
    assert.equal(hit[0].recipientName, "가상수령인1");
  });

  it("findByInvoice: 다른 셀러의 송장이면 빈 결과", () => {
    assert.deepEqual(findByInvoice(orders, "999988887777", ["셀러A"]), []);
    assert.deepEqual(findByInvoice(orders, "1111-2222-3333", ["셀러B"]), []);
  });

  it("findByInvoice: 빈 송장번호·빈 셀러 목록은 빈 결과", () => {
    assert.deepEqual(findByInvoice(orders, " - ", ["셀러A"]), []);
    assert.deepEqual(findByInvoice(orders, "1111-2222-3333", []), []);
  });

  it("findByInvoice: 한 송장에 여러 상품이면 모두", () => {
    const multi = parseJonghap([
      row({ date: "26.12.6", file: "F", seller: "셀러A", product: "P1", recipient: "R", invoice: "555" }),
      row({ product: "P2", recipient: "R", invoice: "555" }),
      row({ date: "26.12.6", file: "G", seller: "셀러B", product: "P3", recipient: "X", invoice: "555" }),
    ]);
    assert.deepEqual(findByInvoice(multi, "555", ["셀러A"]).map((o) => o.productName), ["P1", "P2"]);
  });
});

describe("셀러 표기 매핑 (실제 표기, 가짜 고객)", () => {
  /** 셀러 표기마다 발주서 1개씩 */
  const rows: SheetCell[][] = [HEADER];
  const allAliases = Object.values(SELLER_ALIASES).flat();
  allAliases.forEach((alias, i) => {
    rows.push(row({ date: "26.12.7", file: `12/7-${i}`, seller: alias, product: `상품-${alias}`,
      recipient: `가상수령인-${i}`, phone1: `010-0000-${String(i).padStart(4, "0")}`,
      address: "가상시", courier: "롯데", invoice: `INV${i}` }));
  });
  rows.push(row({ date: "26.12.7", file: "12/7셀틱", seller: "셀틱", product: "상품-셀틱", recipient: "내부" }));
  const orders = parseJonghap(rows);

  it("'유승은'으로 적힌 행이 리빙유마켓 화면에 나온다", () => {
    const views = buildSellerViews(orders, SELLER_ALIASES["리빙유마켓"]);
    assert.deepEqual(views.map((v) => v.productName), ["상품-유승은"]);
  });

  it("'유승은' 행은 다른 셀러 화면·송장 찾기에 나오지 않는다", () => {
    const invoice = orders.find((o) => o.sellerName === "유승은")!.invoiceNo;
    for (const [seller, aliases] of Object.entries(SELLER_ALIASES)) {
      if (seller === "리빙유마켓") continue;
      const json = JSON.stringify(buildSellerViews(orders, aliases));
      assert.ok(!json.includes("유승은"), `${seller} 화면에 노출됨`);
      assert.deepEqual(findByInvoice(orders, invoice, aliases), [], `${seller} 송장 찾기에 노출됨`);
    }
    assert.equal(findByInvoice(orders, invoice, SELLER_ALIASES["리빙유마켓"]).length, 1);
  });

  it("여러 표기를 가진 셀러는 모든 표기 행을 보고, 셀러끼리 겹치지 않는다", () => {
    const seen = new Map<string, string>();
    for (const [seller, aliases] of Object.entries(SELLER_ALIASES)) {
      const mine = filterBySeller(orders, aliases);
      assert.deepEqual(mine.map((o) => o.sellerName).sort(), [...aliases].sort(), seller);
      for (const o of mine) {
        assert.ok(!seen.has(o.rowKey), `${o.rowKey}가 ${seen.get(o.rowKey)}와 ${seller}에 중복`);
        seen.set(o.rowKey, seller);
      }
    }
    // 셀틱 내부 주문은 어느 셀러에게도 안 나옴
    assert.equal(seen.size, allAliases.length);
  });

  it("'잘샀네몰'만으로는 '잘샀네몰(민경)' 행이 걸리지 않는다 (부분 일치 없음)", () => {
    assert.deepEqual(filterBySeller(orders, ["잘샀네몰"]).map((o) => o.sellerName), ["잘샀네몰"]);
  });
});
