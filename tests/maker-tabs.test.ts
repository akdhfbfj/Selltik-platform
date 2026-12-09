import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignMakers,
  buildMakerIndex,
  detectMakerTabColumns,
  hasMultipleInvoiceNumbers,
  looksLikeInvoiceNo,
  NO_MAKER_TAB,
  parseMakerTab,
  recipientKey,
  resolveInvoices,
  selectMakerTabs,
} from "../lib/maker-tabs";
import { shopNameForSheetLabel } from "../lib/seller-aliases";
import { parseJonghap, type SheetCell } from "../lib/sheet-orders";

// 고객 정보는 모두 가짜. 업체·탭 이름은 실제 구조를 흉내 냄.
const STD_HEADER = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2", "우편번호",
  "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주", "기타", "택배사", "송장번호",
];

function std(file: string, product: string, recipient: string, invoice = "", seller = ""): SheetCell[] {
  return ["26.12.1", file, seller, product, 1, "", recipient, "010-0000-0000", "", "", "가상시", "", "", "", "",
    "", "", "", "", invoice ? "롯데" : "", invoice];
}

describe("selectMakerTabs", () => {
  it("업체명과 정확히 같은 보이는 탭만, 숨김·사본·원본·(aside) 제외", () => {
    const tabs = [
      { title: "종합", hidden: false },
      { title: "히트컴퍼니", hidden: false },
      { title: "히트컴퍼니의 사본", hidden: true },
      { title: "히트컴퍼니(~11/4 원본)", hidden: true },
      { title: "코르", hidden: false },
      { title: "코르(원본)", hidden: false },
      { title: "삼원무역 정산(11월 1차)(aside)", hidden: false },
      { title: "삼원무역", hidden: false },
      { title: "KLJ", hidden: true }, // 숨김이면 업체명이어도 제외
    ];
    assert.deepEqual(selectMakerTabs(tabs, ["히트컴퍼니", "코르", "삼원무역", "KLJ"]), ["히트컴퍼니", "코르", "삼원무역"]);
  });
});

describe("detectMakerTabColumns", () => {
  it("표준 머리글 1행", () => {
    const c = detectMakerTabColumns([STD_HEADER]);
    assert.ok(c);
    assert.equal(c.headerRow, 0);
    assert.equal(c.fileName, 1);
    assert.equal(c.productName, 3);
    assert.equal(c.recipientName, 6);
    assert.equal(c.invoiceNo, 20);
  });

  it("머리글 2행 + 열 순서가 다른 탭(지노형)", () => {
    const jino = ["발주일", "파일", "업체명", "수령인", "공", "연락처1", "공", "주소", "공", "배송메모", "제품명",
      "공", "수량", "매입가", "택배비", "계", "입금", "발주", "기타", "택배사", "송장번호"];
    const c = detectMakerTabColumns([["안내 문구"], jino]);
    assert.ok(c);
    assert.equal(c.headerRow, 1);
    assert.equal(c.recipientName, 3);
    assert.equal(c.productName, 10);
  });

  it("머리글이 없으면 null", () => {
    assert.equal(detectMakerTabColumns([["a", "b"], ["c"]]), null);
  });
});

describe("parseMakerTab", () => {
  it("파일명 아래로 채우기, 빈 행 건너뜀", () => {
    const rows = parseMakerTab("히트컴퍼니", [
      STD_HEADER,
      std("12/1A", "P1", "R1", "111"),
      ["", "", "", "P2", 1, "", "R2"],
      [],
      std("12/1B", "P3", "R3"),
    ]);
    assert.deepEqual(rows.map((r) => [r.fileName, r.productName]), [["12/1A", "P1"], ["12/1A", "P2"], ["12/1B", "P3"]]);
    assert.equal(rows[0].invoiceNo, "111");
    assert.equal(rows[0].maker, "히트컴퍼니");
  });
});

describe("assignMakers", () => {
  const jonghap = parseJonghap([
    STD_HEADER,
    std("12/1A", "P1", "R1", "", "셀러A"),
    std("12/1A", "P1", "R1", "", ""), // 같은 파일·수령인·제품 두 줄
    std("12/1B", "P9", "R9", "", "셀러B"),
    std("12/1C", "PX", "RX", "", "셀러C"), // 어느 업체 탭에도 없음
  ]);
  const index = buildMakerIndex([
    parseMakerTab("히트컴퍼니", [STD_HEADER, std("12/1A", "P1", "R1", "111"), std("12/1A", "P1", "R1", "")]),
    parseMakerTab("코르", [STD_HEADER, std("12/1B", "P9", "R9", "999")]),
  ]);
  const result = assignMakers(jonghap, index);

  it("파일명 + 수령인 + 제품명으로 업체를 정한다", () => {
    assert.deepEqual(result.map((r) => r.maker), ["히트컴퍼니", "히트컴퍼니", "코르", NO_MAKER_TAB]);
  });

  it("같은 조합 두 줄은 순서대로 짝지어진다", () => {
    assert.equal(result[0].makerRow?.invoiceNo, "111");
    assert.equal(result[1].makerRow?.invoiceNo, "");
  });

  it("업체 탭에만 송장이 있는 행 표시", () => {
    assert.deepEqual(result.map((r) => r.invoiceOnlyInMakerTab), [true, false, true, false]);
  });

  it("공백·하이픈 차이는 같은 키", () => {
    const j = parseJonghap([STD_HEADER, std("12/1 A", "P 1", "R-1", "", "셀러A")]);
    assert.equal(assignMakers(j, index)[0].maker, "히트컴퍼니");
  });

  it("두 업체 탭에 같은 키가 있으면 충돌로 센다 (키 충돌)", () => {
    const dup = buildMakerIndex([
      parseMakerTab("A업체", [STD_HEADER, std("F", "P", "R")]),
      parseMakerTab("B업체", [STD_HEADER, std("F", "P", "R")]),
    ]);
    assert.equal(dup.conflicts, 1);
  });
});

describe("resolveInvoices (종합 우선 → 업체 탭 보완 → 번호 충돌)", () => {
  // 가짜 송장번호만 사용
  function jongRow(file: string, product: string, recipient: string, invoice = "", courier = "") {
    const r = std(file, product, recipient, invoice, "셀러A");
    r[19] = courier || (invoice ? "롯데" : "");
    return r;
  }
  function tabRow(file: string, product: string, recipient: string, invoice = "", courier = "") {
    const r = std(file, product, recipient, invoice);
    r[19] = courier;
    return r;
  }
  const jonghap = parseJonghap([
    STD_HEADER,
    jongRow("F", "P1", "R1", "1111-2222-3333", "롯데"), // 종합 있음, 업체 탭 같은 번호
    jongRow("F", "P2", "R2", "333333333333", "롯데"),      // 종합 있음, 업체 탭 없음
    jongRow("F", "P3", "R3"),                     // 종합 없음 → 업체 탭 보완
    jongRow("F", "P4", "R4", "555555555555", "롯데"),      // 번호 충돌
    jongRow("F", "P5", "R5"),                     // 둘 다 없음
    jongRow("G", "P6", "R6"),                     // 업체 탭에 행 자체가 없음
  ]);
  const index = buildMakerIndex([
    parseMakerTab("히트컴퍼니", [
      STD_HEADER,
      tabRow("F", "P1", "R1", "111122223333", "롯데택배"),
      tabRow("F", "P2", "R2"),
      tabRow("F", "P3", "R3", "777777777777", "CJ대한통운"),
      tabRow("F", "P4", "R4", "666666666666", "CJ대한통운"),
      tabRow("F", "P5", "R5"),
    ]),
  ]);
  const res = resolveInvoices(jonghap, index);
  const by = (p: string) => res.get(jonghap.find((o) => o.productName === p)!)!;

  it("종합 우선: 하이픈 차이는 같은 번호, 충돌 아님", () => {
    assert.equal(by("P1").source, "jonghap");
    assert.equal(by("P1").invoiceNo, "1111-2222-3333");
    assert.equal(by("P1").courier, "롯데");
    assert.equal(by("P1").conflict, null);
    assert.equal(by("P2").source, "jonghap");
    assert.equal(by("P2").invoiceNo, "333333333333");
  });

  it("업체 탭 보완: 종합에 없으면 업체 탭 송장번호·택배사", () => {
    assert.equal(by("P3").source, "maker_tab");
    assert.equal(by("P3").invoiceNo, "777777777777");
    assert.equal(by("P3").courier, "CJ대한통운");
    assert.equal(by("P3").maker, "히트컴퍼니");
  });

  it("번호 충돌: 종합 값을 두고 두 번호를 기록", () => {
    const r = by("P4");
    assert.equal(r.source, "jonghap");
    assert.equal(r.invoiceNo, "555555555555");
    assert.deepEqual(r.conflict, {
      jonghap: { invoiceNo: "555555555555", courier: "롯데" },
      makerTab: { invoiceNo: "666666666666", courier: "CJ대한통운", maker: "히트컴퍼니" },
    });
  });

  it("둘 다 없거나 업체 탭에 행이 없으면 none", () => {
    assert.equal(by("P5").source, "none");
    assert.equal(by("P5").maker, "히트컴퍼니");
    assert.equal(by("P6").source, "none");
    assert.equal(by("P6").maker, null);
  });

  it("sellerKeyOf 없이는 중복 검사 안 함, 새 필드 기본값", () => {
    assert.equal(by("P3").duplicateMakerInvoice, null);
    assert.equal(by("P3").duplicateJonghapInvoice, null);
    assert.equal(by("P3").multipleNumbers, false);
  });

  it("업체 탭을 못 읽으면(index null) 종합만", () => {
    const only = resolveInvoices(jonghap, null);
    const p3 = only.get(jonghap.find((o) => o.productName === "P3")!)!;
    assert.equal(p3.source, "none");
    assert.equal(p3.invoiceNo, "");
    const p4 = only.get(jonghap.find((o) => o.productName === "P4")!)!;
    assert.equal(p4.conflict, null);
  });
});

describe("resolveInvoices: 번호 중복(다른 셀러) / 번호 여러 개", () => {
  // 송장번호는 모두 가짜
  const jonghap = parseJonghap([
    STD_HEADER,
    std("F1", "P1", "R1", "", "셀러A"),             // 업체 탭 번호 X — 셀러B 행과 같음 → 막음
    std("F2", "P2", "R2", "", "셀러B"),             // 업체 탭 번호 X → 막음
    std("F3", "P3", "R3", "", "셀러A"),             // 업체 탭 번호 Y — 같은 셀러 두 행(합포장) → 허용
    std("", "P4", "R4", "", ""),                    // 같은 발주서 둘째 줄 (파일·업체명은 첫 줄에만)
    std("F4", "P5", "R5", "700000000001", "셀러B"), // 종합 번호 Z
    std("F5", "P6", "R6", "", "셀러A"),             // 업체 탭 번호 Z — 다른 셀러의 종합 번호와 같음 → 막음
    std("F6", "P7", "R7", "", "셀러A"),             // 업체 탭 칸에 번호 두 개
    std("F7", "P8", "R8", "", "주주네"),            // 같은 셀러의 다른 표기 → 허용
    std("F8", "P9", "R9", "", "주주픽"),
  ]);
  const tab = (file: string, p: string, r: string, inv: string) => {
    const row = std(file, p, r, inv);
    row[19] = "CJ대한통운";
    return row;
  };
  const index = buildMakerIndex([
    parseMakerTab("삼원무역", [
      STD_HEADER,
      tab("F1", "P1", "R1", "500000000001"),
      tab("F2", "P2", "R2", "5000-0000-0001"),
      tab("F3", "P3", "R3", "600000000001"),
      tab("F3", "P4", "R4", "600000000001"),
      tab("F5", "P6", "R6", "700000000001"),
      tab("F6", "P7", "R7", "111111111111, 222222222222"),
      tab("F7", "P8", "R8", "800000000001"),
      tab("F8", "P9", "R9", "800000000001"),
    ]),
  ]);
  const sellerKey = (o: (typeof jonghap)[number]) => shopNameForSheetLabel(o.sellerName);
  const res = resolveInvoices(jonghap, index, { sellerKeyOf: sellerKey });
  const by = (p: string) => res.get(jonghap.find((o) => o.productName === p)!)!;

  it("다른 셀러 행에 같은 업체 탭 번호 → 둘 다 쓰지 않고 운영진용으로 남김 (하이픈 차이도 같은 번호)", () => {
    for (const p of ["P1", "P2"]) {
      assert.equal(by(p).source, "none");
      assert.equal(by(p).invoiceNo, "");
      assert.equal(by(p).duplicateMakerInvoice?.maker, "삼원무역");
    }
    assert.equal(by("P1").duplicateMakerInvoice?.invoiceNo, "500000000001");
  });

  it("같은 셀러 여러 행(합포장)은 허용", () => {
    assert.equal(by("P3").source, "maker_tab");
    assert.equal(by("P4").source, "maker_tab");
    assert.equal(by("P3").duplicateMakerInvoice, null);
  });

  it("다른 셀러의 '종합' 번호와 같은 업체 탭 번호 → 둘 다 막음 (종합 쪽은 종합 번호 중복)", () => {
    assert.equal(by("P6").source, "none");
    assert.ok(by("P6").duplicateMakerInvoice);
    assert.equal(by("P6").duplicateJonghapInvoice, null);
    assert.equal(by("P5").source, "none");
    assert.equal(by("P5").invoiceNo, "");
    assert.equal(by("P5").duplicateMakerInvoice, null);
    assert.equal(by("P5").duplicateJonghapInvoice?.invoiceNo, "700000000001");
  });

  it("한 칸에 번호 여러 개 → multipleNumbers", () => {
    assert.equal(by("P7").multipleNumbers, true);
    assert.equal(by("P7").source, "maker_tab");
    assert.equal(hasMultipleInvoiceNumbers("123456789012/234567890123"), true);
    assert.equal(hasMultipleInvoiceNumbers("1234-5678-9012"), false);
    assert.equal(hasMultipleInvoiceNumbers("12/8 123456789012"), false);
  });

  it("'종합' 송장 칸이 송장번호 모양이 아니면(칸 밀림) 쓰지 않고 업체 탭으로 보완, 택배사 칸도 버림", () => {
    const j = parseJonghap([
      STD_HEADER,
      (() => { const r = std("G1", "Q1", "S1", "가상 주소 칸 밀림", "셀러A"); r[19] = "가상시 가상구 가상로 1"; return r; })(),
      (() => { const r = std("G2", "Q2", "S2", "1234", "셀러A"); r[19] = "가상시 가상구 가상로 2"; return r; })(),
    ]);
    const idx = buildMakerIndex([parseMakerTab("코르", [STD_HEADER, tab("G1", "Q1", "S1", "910000000001")])]);
    const r = resolveInvoices(j, idx);
    const q1 = r.get(j[0])!;
    assert.equal(q1.source, "maker_tab");
    assert.equal(q1.invoiceNo, "910000000001");
    assert.equal(q1.courier, "CJ대한통운");
    assert.equal(q1.malformedJonghapInvoice, true);
    const q2 = r.get(j[1])!;
    assert.equal(q2.source, "none");
    assert.equal(q2.courier, "");
    assert.equal(q2.malformedJonghapInvoice, true);
    assert.equal(looksLikeInvoiceNo("6012-3456-7890"), true);
    assert.equal(looksLikeInvoiceNo("010 1234"), false);
  });

  it("주주네·주주픽은 같은 셀러로 본다", () => {
    assert.equal(by("P8").source, "maker_tab");
    assert.equal(by("P9").source, "maker_tab");
  });
});

describe("resolveInvoices: '종합' 번호 중복 (다른 셀러 / 같은 셀러의 다른 수령인)", () => {
  // 송장번호·이름·전화는 모두 가짜
  const withPhone = (file: string, p: string, r: string, phone: string, inv: string, seller = "") => {
    const row = std(file, p, r, inv, seller);
    row[7] = phone;
    return row;
  };
  const jonghap = parseJonghap([
    STD_HEADER,
    withPhone("H1", "J1", "가상 갑", "010-1111-0001", "810000000001", "셀러A"), // 셀러B 행과 같은 번호 → 막음
    withPhone("H2", "J2", "가상 을", "010-1111-0002", "810000000001", "셀러B"),
    withPhone("H3", "J3", "가상 병", "010-1111-0003", "820000000002", "셀러A"), // 같은 셀러, 다른 수령인 → 막음
    withPhone("", "J4", "가상 정", "010-1111-0004", "8200-0000-0002", ""),
    withPhone("H4", "J5", "가상 무", "010-2222-0005", "830000000003", "셀러A"), // 같은 수령인 합포장 → 허용
    withPhone("", "J6", "가상무", "01022220005", "830000000003", ""),           // 띄어쓰기·하이픈 차이는 같은 수령인
    withPhone("H5", "J7", "가상 기", "010-3333-0006", "840000000004", "셀러A"), // 이름 같고 전화 끝 4자리 다름 → 막음
    withPhone("", "J8", "가상 기", "010-3333-0007", "840000000004", ""),
    withPhone("H6", "J9", "가상 경", "010-4444-0008", "850000000005", "셀러C"), // 번호 혼자 → 그대로
  ]);
  const res = resolveInvoices(jonghap, null, {
    sellerKeyOf: (o) => shopNameForSheetLabel(o.sellerName),
    recipientKeyOf: (o) => recipientKey(o.recipientName, o.phone1),
  });
  const by = (p: string) => res.get(jonghap.find((o) => o.productName === p)!)!;

  it("다른 셀러에 같은 '종합' 번호 → 둘 다 숨김, 운영진용 번호 남김", () => {
    for (const p of ["J1", "J2"]) {
      assert.equal(by(p).source, "none");
      assert.equal(by(p).invoiceNo, "");
      assert.equal(by(p).duplicateJonghapInvoice?.invoiceNo, "810000000001");
    }
  });

  it("같은 셀러라도 수령인이 다르면 숨김 (이름 다름, 또는 전화 끝 4자리 다름)", () => {
    for (const p of ["J3", "J4", "J7", "J8"]) {
      assert.equal(by(p).source, "none", p);
      assert.ok(by(p).duplicateJonghapInvoice, p);
    }
  });

  it("같은 셀러·같은 수령인 합포장은 허용, 혼자 쓰는 번호도 그대로", () => {
    for (const p of ["J5", "J6", "J9"]) {
      assert.equal(by(p).source, "jonghap", p);
      assert.equal(by(p).duplicateJonghapInvoice, null, p);
    }
  });

  it("recipientKey: 이름 공백 무시 + 전화 끝 4자리", () => {
    assert.equal(recipientKey("가상 무", "010-2222-0005"), recipientKey("가상무", "01022220005"));
    assert.notEqual(recipientKey("가상 기", "010-3333-0006"), recipientKey("가상 기", "010-3333-0007"));
  });
});
