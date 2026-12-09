import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignMakers,
  buildMakerIndex,
  detectMakerTabColumns,
  NO_MAKER_TAB,
  parseMakerTab,
  resolveInvoices,
  selectMakerTabs,
} from "../lib/maker-tabs";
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
    jongRow("F", "P1", "R1", "1111-2222", "롯데"), // 종합 있음, 업체 탭 같은 번호
    jongRow("F", "P2", "R2", "3333", "롯데"),      // 종합 있음, 업체 탭 없음
    jongRow("F", "P3", "R3"),                     // 종합 없음 → 업체 탭 보완
    jongRow("F", "P4", "R4", "5555", "롯데"),      // 번호 충돌
    jongRow("F", "P5", "R5"),                     // 둘 다 없음
    jongRow("G", "P6", "R6"),                     // 업체 탭에 행 자체가 없음
  ]);
  const index = buildMakerIndex([
    parseMakerTab("히트컴퍼니", [
      STD_HEADER,
      tabRow("F", "P1", "R1", "11112222", "롯데택배"),
      tabRow("F", "P2", "R2"),
      tabRow("F", "P3", "R3", "7777", "CJ대한통운"),
      tabRow("F", "P4", "R4", "6666", "CJ대한통운"),
      tabRow("F", "P5", "R5"),
    ]),
  ]);
  const res = resolveInvoices(jonghap, index);
  const by = (p: string) => res.get(jonghap.find((o) => o.productName === p)!)!;

  it("종합 우선: 하이픈 차이는 같은 번호, 충돌 아님", () => {
    assert.equal(by("P1").source, "jonghap");
    assert.equal(by("P1").invoiceNo, "1111-2222");
    assert.equal(by("P1").courier, "롯데");
    assert.equal(by("P1").conflict, null);
    assert.equal(by("P2").source, "jonghap");
    assert.equal(by("P2").invoiceNo, "3333");
  });

  it("업체 탭 보완: 종합에 없으면 업체 탭 송장번호·택배사", () => {
    assert.equal(by("P3").source, "maker_tab");
    assert.equal(by("P3").invoiceNo, "7777");
    assert.equal(by("P3").courier, "CJ대한통운");
    assert.equal(by("P3").maker, "히트컴퍼니");
  });

  it("번호 충돌: 종합 값을 두고 두 번호를 기록", () => {
    const r = by("P4");
    assert.equal(r.source, "jonghap");
    assert.equal(r.invoiceNo, "5555");
    assert.deepEqual(r.conflict, {
      jonghap: { invoiceNo: "5555", courier: "롯데" },
      makerTab: { invoiceNo: "6666", courier: "CJ대한통운", maker: "히트컴퍼니" },
    });
  });

  it("둘 다 없거나 업체 탭에 행이 없으면 none", () => {
    assert.equal(by("P5").source, "none");
    assert.equal(by("P5").maker, "히트컴퍼니");
    assert.equal(by("P6").source, "none");
    assert.equal(by("P6").maker, null);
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
