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
  row("12/1A", "주주네", "P1", "R1", "111111111111", "롯데"), // 종합 송장
  row("", "", "P2", "R2"),                            // 업체 탭에서 보완 (같은 발주서: 파일·업체명은 첫 줄에만)
  row("", "", "P3", "R3", "333333333333", "롯데"),             // 충돌
  row("", "", "P4", "R4"),                            // 둘 다 없음
  row("12/1B", "띵동이네", "P9", "R9", "", ""),         // 다른 셀러, 업체 탭에 송장 있음
];

function makerIndex(): MakerIndex {
  return buildMakerIndex([
    parseMakerTab("히트컴퍼니", [
      HEADER,
      row("12/1A", "", "P1", "R1", "111111111111", "롯데"),
      row("12/1A", "", "P2", "R2", "222222222222", "CJ대한통운"),
      row("12/1A", "", "P3", "R3", "444444444444", "한진"),
      row("12/1A", "", "P4", "R4"),
      row("12/1B", "", "P9", "R9", "999999999999", "롯데"),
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
    assert.equal(by("P1").invoiceNo, "111111111111");

    assert.equal(by("P2").status, "발송됨");
    assert.equal(by("P2").invoiceNo, "222222222222");
    assert.equal(by("P2").courierLabel, "CJ대한통운");
    assert.ok(by("P2").trackingUrl);

    // 번호 충돌: 셀러에게는 '종합' 번호 그대로, 발송됨
    assert.equal(by("P3").status, "발송됨");
    assert.equal(by("P3").invoiceNo, "333333333333");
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
    for (const leak of ["444444444444", "히트컴퍼니", "P9", "999999999999", "010-0000"]) {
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
    assert.equal(p3.invoiceNo, "333333333333");
    assert.equal(p3.admin?.conflict?.jonghap.invoiceNo, "333333333333");
    assert.equal(p3.admin?.conflict?.makerTab.invoiceNo, "444444444444");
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

describe("shipments-server: 셀러 응답에 업체명 없음", () => {
  // 실제 업체 탭 22개 이름 (업체명은 고객 정보 아님)
  const MAKER_TABS = [
    "퍼스트", "히트컴퍼니", "코르", "지노", "신밧드", "KLJ", "기봉코리아", "바이탈플랜트", "따수운테이블", "직거랩",
    "씨엘피에스", "헤븐코퍼레이션", "리빙아트", "쿡스타", "대산코리아", "홈텍코리아", "삼원무역", "엘라비스",
    "와이케이버스", "글라스락", "에버그린", "원그래비티",
  ];

  it("22개 업체 탭이 모두 송장 보완·번호 다름에 쓰여도 셀러 응답 JSON에는 업체 탭 이름이 없다", async () => {
    // 주주네 발주서 한 개에 업체마다 한 줄: 짝수 줄은 업체 탭에서 보완, 홀수 줄은 번호 다름
    const jonghap: string[][] = [HEADER];
    const tabs = MAKER_TABS.map((maker, i) => {
      const odd = i % 2 === 1;
      jonghap.push(row(i === 0 ? "12/1A" : "", i === 0 ? "주주네" : "", `P${i}`, `R${i}`,
        odd ? `1000000000${i}` : "", odd ? "롯데" : ""));
      return parseMakerTab(maker, [HEADER, row("12/1A", "", `P${i}`, `R${i}`, `2000000000${i}`, "CJ대한통운")]);
    });
    const service = createShipmentsService({
      readJonghap: async () => jonghap,
      loadMakerIndex: async () => buildMakerIndex(tabs),
      log: () => {},
      today: () => "2026-12-08",
      now: () => 0,
    });

    const seller = await service.getShipmentsForShopName("주주네", "seller");
    assert.equal(seller.shipments.length, MAKER_TABS.length);
    // 셀러 API가 실제로 돌려주는 모양 그대로 검사
    const json = JSON.stringify({ shipments: seller.shipments, fetchedAt: seller.fetchedAt });
    for (const maker of MAKER_TABS) assert.ok(!json.includes(maker), `셀러 응답에 업체명 노출: ${maker}`);
    assert.ok(!json.includes('"admin"') && !json.includes("maker"));

    // 같은 데이터를 운영진으로 보면 업체명이 붙는다 (검사가 헛돌지 않음을 확인)
    const admin = await service.getShipmentsForShopName("주주네", "admin");
    const adminJson = JSON.stringify(admin.shipments);
    for (const maker of MAKER_TABS) assert.ok(adminJson.includes(maker), `운영진 상세에 업체명 없음: ${maker}`);
  });
});

describe("shipments-server: 업체 탭 번호가 다른 셀러 주문에도 걸린 경우", () => {
  it("셀러에게는 '송장 대기', 운영진 미리보기에는 확인 필요(번호 중복)", async () => {
    const jonghap: string[][] = [
      HEADER,
      row("12/1A", "주주네", "P1", "R1"),
      row("12/1B", "띵동이네", "P2", "R2"),
    ];
    const service = createShipmentsService({
      readJonghap: async () => jonghap,
      loadMakerIndex: async () =>
        buildMakerIndex([
          parseMakerTab("삼원무역", [
            HEADER,
            row("12/1A", "", "P1", "R1", "123412341234", "롯데"),
            row("12/1B", "", "P2", "R2", "1234-1234-1234", "롯데"),
          ]),
        ]),
      log: () => {},
      today: () => "2026-12-08",
      now: () => 0,
    });
    const seller = await service.getShipmentsForShopName("주주네", "seller");
    assert.equal(seller.shipments[0].status, "송장 대기");
    assert.equal(seller.shipments[0].invoiceNo, "");
    assert.ok(!JSON.stringify(seller.shipments).includes("1234"));

    const admin = await service.getShipmentsForShopName("주주네", "admin");
    assert.equal(admin.shipments[0].status, "송장 대기");
    assert.equal(admin.shipments[0].admin?.duplicateMakerInvoice?.invoiceNo, "123412341234");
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
    assert.equal(by("P3").invoiceNo, "333333333333");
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
