import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getTrackingLinks, getTrackingUrl, resolveCourier, splitInvoiceNumbers } from "../lib/courier-links";

describe("resolveCourier", () => {
  it("표기가 달라도 같은 택배사", () => {
    const cases: [string, string][] = [
      ["롯데", "lotte"], ["롯데택배", "lotte"], ["롯데 글로벌로지스", "lotte"], ["현대택배", "lotte"],
      ["CJ", "cj"], ["cj대한통운", "cj"], ["CJ 대한통운", "cj"], ["대한통운", "cj"],
      ["한진", "hanjin"], ["한진택배", "hanjin"],
      ["우체국", "epost"], ["우체국택배", "epost"],
      ["로젠", "logen"], ["로젠택배", "logen"],
      ["경동택배", "kdexp"],
    ];
    for (const [input, code] of cases) {
      assert.equal(resolveCourier(input)?.code, code, input);
    }
  });

  it("모르는 택배사·빈 값은 null", () => {
    assert.equal(resolveCourier(""), null);
    assert.equal(resolveCourier("  "), null);
    assert.equal(resolveCourier("가상택배"), null);
  });
});

describe("getTrackingUrl", () => {
  it("송장번호 하이픈·공백 제거해 링크 생성", () => {
    const url = getTrackingUrl("롯데택배", "1234-5678 9012");
    assert.ok(url);
    assert.ok(url.includes("123456789012"));
    assert.ok(url.startsWith("https://"));
  });

  it("택배사마다 다른 링크", () => {
    const urls = ["CJ", "롯데", "한진", "우체국", "로젠", "경동"].map((c) => getTrackingUrl(c, "1"));
    assert.equal(new Set(urls).size, urls.length);
  });

  it("한 칸에 번호가 여러 개면 첫 번호로 조회", () => {
    const url = getTrackingUrl("CJ대한통운", "111111111111, 222222222222");
    assert.ok(url?.endsWith("=111111111111"));
    assert.ok(getTrackingUrl("로젠", "11111111111/22222222222")?.endsWith("/11111111111"));
  });

  it("모르는 택배사·빈 송장번호는 null", () => {
    assert.equal(getTrackingUrl("가상택배", "123"), null);
    assert.equal(getTrackingUrl("롯데", ""), null);
    assert.equal(getTrackingUrl("롯데", " - "), null);
  });
});

describe("송장번호 여러 개: 번호마다 조회 링크", () => {
  it("splitInvoiceNumbers: 9자리 이상 덩어리가 2개 이상이면 각각, 아니면 원문 하나", () => {
    assert.deepEqual(splitInvoiceNumbers("111111111111, 222222222222"), ["111111111111", "222222222222"]);
    assert.deepEqual(splitInvoiceNumbers("1111-2222-3333\n4444-5555-6666 / 777777777777"), [
      "111122223333",
      "444455556666",
      "777777777777",
    ]);
    assert.deepEqual(splitInvoiceNumbers(" 1234-5678-9012 "), ["1234-5678-9012"]);
    assert.deepEqual(splitInvoiceNumbers(""), []);
  });

  it("getTrackingLinks: 번호마다 각각 링크", () => {
    const links = getTrackingLinks("CJ대한통운", "111111111111/222222222222");
    assert.deepEqual(links.map((l) => l.invoiceNo), ["111111111111", "222222222222"]);
    assert.ok(links[0].url?.endsWith("=111111111111"));
    assert.ok(links[1].url?.endsWith("=222222222222"));
  });

  it("모르는 택배사면 번호는 보이고 링크만 null, 한 개면 원문 그대로", () => {
    assert.deepEqual(getTrackingLinks("가상택배", "111111111111 222222222222"), [
      { invoiceNo: "111111111111", url: null },
      { invoiceNo: "222222222222", url: null },
    ]);
    const one = getTrackingLinks("롯데", "1234-5678-9012");
    assert.equal(one.length, 1);
    assert.equal(one[0].invoiceNo, "1234-5678-9012");
    assert.ok(one[0].url?.includes("123456789012"));
  });
});
