import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMakerIndex, parseMakerTab, type MakerIndex } from "../lib/maker-tabs";
import { createShipmentsService } from "../lib/shipments-server";

// 고객 정보·송장번호는 모두 가짜. 셀러 표기만 실제 값.
const HEADER = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2", "우편번호",
  "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주", "기타", "택배사", "송장번호",
];

function row(file: string, seller: string, product: string, recipient: string, invoice = "", courier = ""): string[] {
  return ["26.12.1", file, seller, product, "1", "", recipient, "010-0000-0000", "", "", "가상시", "",
    "", "", "", "", "", "", "", courier, invoice];
}

const JONGHAP: string[][] = [
  HEADER,
  row("12/1A", "주주네", "P1", "R1", "1111", "롯데"), // 종합 송장
  row("", "", "P2", "R2"),                            // 업체 탭에서 보완 (같은 발주서: 파일·업체명은 첫 줄에만)
  row("", "", "P3", "R3", "3333", "롯데"),             // 충돌
  row("", "", "P4", "R4"),                            // 둘 다 없음
  row("12/1B", "띵동이네", "P9", "R9", "", ""),         // 다른 셀러, 업체 탭에 송장 있음
];

function makerIndex(): MakerIndex {
  return buildMakerIndex([
    parseMakerTab("히트컴퍼니", [
      HEADER,
      row("12/1A", "", "P1", "R1", "1111", "롯데"),
      row("12/1A", "", "P2", "R2", "2222", "CJ대한통운"),
      row("12/1A", "", "P3", "R3", "4444", "한진"),
      row("12/1A", "", "P4", "R4"),
      row("12/1B", "", "P9", "R9", "9999", "롯데"),
    ]),
  ]);
}

function setup(opts: { makerFails?: boolean; jonghapFails?: boolean } = {}) {
  let clock = 0;
  const logs: string[] = [];
  let makerCalls = 0;
  const service = createShipmentsService({
    readJonghap: async () => {
      if (opts.jonghapFails) throw new Error("종합 읽기 실패");
      return JONGHAP;
    },
    loadMakerIndex: async () => {
      makerCalls++;
      if (opts.makerFails) throw Object.assign(new Error("permission denied"), { code: "forbidden" });
      return makerIndex();
    },
    log: (m) => logs.push(m),
    today: () => "2026-12-08",
    now: () => clock,
  });
  return { service, logs, makerCalls: () => makerCalls, tick: (ms: number) => { clock += ms; } };
}

describe("shipments-server: 종합 + 업체 탭", () => {
  it("종합 우선 / 업체 탭 보완 / 번호 충돌 / 대기", async () => {
    const { service } = setup();
    const r = await service.getShipmentsForShopName("주주네", "seller");
    assert.equal(r.makerTabsUsed, true);
    const by = (p: string) => r.shipments.find((s) => s.productName === p)!;

    assert.equal(by("P1").status, "발송됨");
    assert.equal(by("P1").invoiceNo, "1111");

    assert.equal(by("P2").status, "발송됨");
    assert.equal(by("P2").invoiceNo, "2222");
    assert.equal(by("P2").courierLabel, "CJ대한통운");
    assert.ok(by("P2").trackingUrl);

    // 번호 충돌: 셀러에게는 '종합' 번호 그대로, 발송됨
    assert.equal(by("P3").status, "발송됨");
    assert.equal(by("P3").invoiceNo, "3333");
    assert.ok(by("P3").trackingUrl);
    assert.equal(by("P3").waitingDays, null);

    assert.equal(by("P4").status, "송장 대기");
  });

  it("셀러 응답에는 운영진 상세·업체 탭 쪽 다른 번호·다른 셀러 행이 없다", async () => {
    const { service } = setup();
    const r = await service.getShipmentsForShopName("주주네", "seller");
    const json = JSON.stringify(r.shipments);
    assert.ok(r.shipments.every((s) => s.admin === undefined));
    assert.ok(!json.includes("conflict"));
    for (const leak of ["4444", "히트컴퍼니", "P9", "9999", "010-0000"]) {
      assert.ok(!json.includes(leak), `셀러 응답에 노출됨: ${leak}`);
    }
  });

  it("운영진 미리보기: 같은 목록·같은 상태 + 두 번호", async () => {
    const { service } = setup();
    const seller = await service.getShipmentsForShopName("주주네", "seller");
    const admin = await service.getShipmentsForShopName("주주네", "admin");
    const strip = (xs: typeof admin.shipments) => xs.map(({ admin: _a, ...rest }) => rest);
    assert.deepEqual(strip(admin.shipments), seller.shipments);

    const p3 = admin.shipments.find((s) => s.productName === "P3")!;
    assert.equal(p3.status, "발송됨"); // 상태는 셀러와 같고, 번호 다름은 상세에만
    assert.equal(p3.invoiceNo, "3333");
    assert.equal(p3.admin?.conflict?.jonghap.invoiceNo, "3333");
    assert.equal(p3.admin?.conflict?.makerTab.invoiceNo, "4444");
    assert.equal(p3.admin?.conflict?.makerTab.maker, "히트컴퍼니");
    assert.equal(admin.shipments.find((s) => s.productName === "P2")!.admin?.invoiceSource, "maker_tab");
  });

  it("업체 탭은 3분 캐시", async () => {
    const t = setup();
    await t.service.getShipmentsForShopName("주주네");
    await t.service.getShipmentsForShopName("띵동이네");
    assert.equal(t.makerCalls(), 1);
    t.tick(3 * 60 * 1000);
    await t.service.getShipmentsForShopName("주주네");
    assert.equal(t.makerCalls(), 2);
  });
});

describe("shipments-server: 업체 탭 읽기 실패", () => {
  it("'종합'만으로 보여 주고 서버 로그에 남긴다", async () => {
    const t = setup({ makerFails: true });
    const r = await t.service.getShipmentsForShopName("주주네", "admin");
    assert.equal(r.makerTabsUsed, false);
    const by = (p: string) => r.shipments.find((s) => s.productName === p)!;
    assert.equal(by("P1").status, "발송됨");
    assert.equal(by("P2").status, "송장 대기"); // 보완 없음
    assert.equal(by("P3").status, "발송됨"); // 충돌 판단 불가 → 종합 값
    assert.equal(by("P3").invoiceNo, "3333");
    assert.equal(t.logs.length, 1);
    assert.ok(t.logs[0].includes("업체 탭"));
    assert.ok(t.logs[0].includes("forbidden"));
  });

  it("실패는 1분 동안 다시 시도하지 않고, 그 뒤 다시 시도", async () => {
    const t = setup({ makerFails: true });
    await t.service.getShipmentsForShopName("주주네");
    await t.service.getShipmentsForShopName("주주네");
    assert.equal(t.makerCalls(), 1);
    t.tick(60_000);
    await t.service.getShipmentsForShopName("주주네");
    assert.equal(t.makerCalls(), 2);
  });

  it("'종합' 읽기 실패는 그대로 오류", async () => {
    const t = setup({ jonghapFails: true });
    await assert.rejects(t.service.getShipmentsForShopName("주주네"));
  });

  it("시트 표기가 없는 셀러는 시트를 읽지 않는다", async () => {
    const t = setup();
    const r = await t.service.getShipmentsForShopName("주주픽");
    assert.deepEqual(r.shipments, []);
    assert.equal(t.makerCalls(), 0);
  });
});
