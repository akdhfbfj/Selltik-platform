import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeJonghapOrders, parseBackupSheetIds } from "../lib/backup-sheets";
import { buildClaimList } from "../lib/claims";
import { buildMakerIndex, parseMakerTab } from "../lib/maker-tabs";
import { buildMissingInvoicesReport } from "../lib/missing-invoices";
import { parseJonghap } from "../lib/sheet-orders";
import { createShipmentsService } from "../lib/shipments-server";

// 고객 정보·송장번호·시트 ID는 모두 가짜. 셀러 표기만 실제 값.
const HEADER = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2", "우편번호",
  "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주", "기타", "택배사", "송장번호",
];

function row(date: string, file: string, seller: string, product: string, recipient: string, invoice = "", etc = ""): string[] {
  return [date, file, seller, product, "1", "", recipient, "010-0000-0000", "", "", "가상시", "",
    "", "", "", "", "", "", etc, invoice ? "롯데" : "", invoice];
}

// 현재 '종합': 12/8 발주 + 백업과 겹치는 11/28 발주 1행(그사이 송장이 들어옴)
const CURRENT = [
  HEADER,
  row("26.11.28", "26.11.28. 주주네", "주주네", "겹침", "가상수령인1", "100000000001"),
  row("26.12.8", "26.12.8. 주주네", "주주네", "현재", "가상수령인2", "100000000002"),
];
// 백업 1: 11월 발주 (겹치는 행은 송장 없음 — 현재 시트가 우선해야 함)
const BACKUP_A = [
  HEADER,
  row("26.11.28", "26.11.28. 주주네", "주주네", "겹침", "가상수령인1"),
  row("26.11.20", "26.11.20. 주주네", "주주네", "백업A", "가상수령인3"),
  row("26.11.21", "11/21클", "주주네", "백업A클레임", "가상수령인4", "", "변심반품"),
];
// 백업 2: 10월 발주
const BACKUP_B = [HEADER, row("26.10.15", "26.10.15. 주주네", "주주네", "백업B", "가상수령인5", "100000000005")];

describe("parseBackupSheetIds", () => {
  it("쉼표 구분, 빈 값·중복·현재 시트 ID 무시, 시트 주소에서 ID만", () => {
    assert.deepEqual(parseBackupSheetIds(undefined), []);
    assert.deepEqual(parseBackupSheetIds(""), []);
    assert.deepEqual(parseBackupSheetIds(" , ,"), []);
    assert.deepEqual(parseBackupSheetIds("fakeA, fakeB ,,fakeA"), ["fakeA", "fakeB"]);
    assert.deepEqual(
      parseBackupSheetIds("https://docs.google.com/spreadsheets/d/fake_C-1/edit#gid=0,fakeD", "fakeD"),
      ["fake_C-1"]
    );
    assert.deepEqual(parseBackupSheetIds("이상한 값!, fakeE"), ["fakeE"]);
  });
});

describe("mergeJonghapOrders", () => {
  const current = parseJonghap(CURRENT);
  const merged = mergeJonghapOrders(current, [parseJonghap(BACKUP_A), parseJonghap(BACKUP_B)]);

  it("겹치는 행은 현재 시트 우선, 백업에만 있는 행 추가", () => {
    assert.deepEqual(merged.map((o) => o.productName), ["백업A", "백업A클레임", "백업B", "겹침", "현재"]);
    const overlap = merged.filter((o) => o.productName === "겹침");
    assert.equal(overlap.length, 1);
    assert.equal(overlap[0].invoiceNo, "100000000001");
  });

  it("시트마다 따로 채운 발주일·파일·업체명 유지, sourceRow는 겹치지 않게 다시 매김", () => {
    assert.equal(merged.find((o) => o.productName === "백업B")!.orderDate, "2026-10-15");
    assert.equal(new Set(merged.map((o) => o.sourceRow)).size, merged.length);
    assert.deepEqual(merged.map((o) => o.sourceRow), [2, 3, 4, 5, 6]);
  });

  it("백업이 없으면 현재 그대로", () => {
    assert.deepEqual(mergeJonghapOrders(current, []), current);
  });
});

function setup(opts: { failIds?: string[]; ids?: string[] } = {}) {
  let clock = 0;
  const logs: string[] = [];
  const backupCalls: string[] = [];
  const service = createShipmentsService({
    readJonghap: async () => CURRENT,
    loadMakerIndex: async () =>
      buildMakerIndex([parseMakerTab("히트컴퍼니", [HEADER, row("", "26.12.8. 주주네", "", "현재", "가상수령인2")])]),
    backupSheetIds: () => opts.ids ?? ["fakeA", "fakeB"],
    readBackupJonghap: async (id) => {
      backupCalls.push(id);
      if (opts.failIds?.includes(id)) throw Object.assign(new Error("permission denied"), { code: "forbidden" });
      return id === "fakeA" ? BACKUP_A : BACKUP_B;
    },
    log: (m) => logs.push(m),
    today: () => "2026-12-09",
    now: () => clock,
  });
  return { service, logs, backupCalls, tick: (ms: number) => { clock += ms; } };
}

describe("shipments-server: 백업 시트 '종합' 합치기", () => {
  it("셀러 화면에 백업 발주도 보이고, 겹치면 현재 시트 값", async () => {
    const t = setup();
    const r = await t.service.getShipmentsForShopName("주주네", "seller");
    assert.equal(r.backupIncomplete, false);
    assert.deepEqual(r.shipments.map((s) => s.productName), ["현재", "겹침", "백업A클레임", "백업A", "백업B"]);
    assert.equal(r.shipments.find((s) => s.productName === "겹침")!.status, "발송됨");
    assert.equal(r.shipments.find((s) => s.productName === "백업B")!.status, "발송됨");
  });

  it("클레임 현황·송장 누락에도 백업 행이 들어감", async () => {
    const t = setup();
    const snap = await t.service.getSheetSnapshot();
    assert.deepEqual(buildClaimList(snap.orders, snap.invoices, snap.today).map((c) => c.productName), ["백업A클레임"]);
    const missing = buildMissingInvoicesReport(snap.orders, snap.invoices, snap.today);
    assert.equal(missing.totals.missing, 1); // 백업A (송장 없음). 겹침은 현재 시트에 송장 있음
    assert.deepEqual(missing.makers[0].days.map((d) => d.orderDate), ["2026-11-20"]);
  });

  it("백업 하나를 못 읽으면 backupIncomplete, 나머지는 정상 표시, 로그에 ID는 남기지 않음", async () => {
    const t = setup({ failIds: ["fakeA"] });
    const r = await t.service.getShipmentsForShopName("주주네", "seller");
    assert.equal(r.backupIncomplete, true);
    assert.deepEqual(r.shipments.map((s) => s.productName), ["현재", "겹침", "백업B"]);
    assert.equal(t.logs.length, 1);
    assert.ok(t.logs[0].includes("백업 1번째"));
    assert.ok(!t.logs[0].includes("fakeA"));
  });

  it("못 읽은 백업은 1분 동안 다시 읽지 않음", async () => {
    const t = setup({ failIds: ["fakeA"] });
    await t.service.getSheetSnapshot();
    await t.service.getSheetSnapshot();
    assert.equal(t.backupCalls.filter((id) => id === "fakeA").length, 1);
    t.tick(60_000);
    const snap = await t.service.getSheetSnapshot();
    assert.equal(t.backupCalls.filter((id) => id === "fakeA").length, 2);
    assert.deepEqual(snap.backup, { configured: 2, failed: 1 });
  });

  it("BACKUP_SHEET_IDS가 비어 있으면 백업을 읽지 않음", async () => {
    const t = setup({ ids: [] });
    const snap = await t.service.getSheetSnapshot();
    assert.equal(t.backupCalls.length, 0);
    assert.deepEqual(snap.backup, { configured: 0, failed: 0 });
    assert.deepEqual(snap.orders.map((o) => o.productName), ["겹침", "현재"]);
  });
});
