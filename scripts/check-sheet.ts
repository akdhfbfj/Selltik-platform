/**
 * '종합' 탭 실제 읽기 확인 (로컬 전용, 읽기 전용).
 *   npx tsx scripts/check-sheet.ts
 *
 * 출력은 집계만 한다: 건수·셀러명·열 이름·발주일 원문 예시.
 * 고객 이름·주소·연락처·송장번호는 출력하지 않는다.
 */

import { loadEnvConfig } from "@next/env";
import {
  a1Range,
  JONGHAP_RANGE,
  listSheetTabs,
  readJonghapRows,
  readSheetRange,
  SheetsReadError,
} from "../lib/google-sheets";
import {
  assignMakers,
  buildMakerIndex,
  NO_MAKER_TAB,
  parseMakerTab,
  resolveInvoices,
  selectMakerTabs,
} from "../lib/maker-tabs";
import { buildShipmentList } from "../lib/shipments";
import { INVOICE_OWNER_KEYS } from "../lib/shipments-server";
import { buildClaimList, countBy } from "../lib/claims";
import { buildMissingInvoicesReport, CHECK_LABELS } from "../lib/missing-invoices";
import { SELLER_SHEET_ALIASES as SELLER_ALIASES } from "../lib/seller-aliases";
import {
  filterBySeller,
  parseJonghap,
  pendingAgeBucket,
  todayKstIso,
  type PendingAgeBucket,
} from "../lib/sheet-orders";

loadEnvConfig(process.cwd());

const EXPECTED_HEADER = [
  "발주일", "파일", "업체명", "제품명", "수량", "주문자", "수령인", "연락처1", "연락처2",
  "우편번호", "주소", "배송메모", "매입가", "택배비", "계", "입금", "입금여부", "발주",
  "기타", "택배사", "송장번호",
];

function line(label: string, value: string | number) {
  console.log(`${label.padEnd(24)} ${value}`);
}

async function main() {
  const started = Date.now();
  const rows = await readJonghapRows({ fresh: true });
  const elapsed = Date.now() - started;

  console.log(`\n[읽기] ${JONGHAP_RANGE}  (${elapsed}ms)`);
  line("전체 행 수(머리글 포함)", rows.length);

  // 머리글 (열 이름만)
  const header = (rows[0] ?? []).map((c) => c.trim());
  const mismatch = EXPECTED_HEADER.map((name, i) => ({ col: String.fromCharCode(65 + i), name, actual: header[i] ?? "" }))
    .filter((x) => x.actual !== x.name);
  console.log("\n[머리글]");
  console.log(header.join(" | "));
  if (mismatch.length) {
    console.log("예상과 다른 열:");
    for (const m of mismatch) console.log(`  ${m.col}: 예상 '${m.name}' / 실제 '${m.actual}'`);
  } else {
    console.log("A~U 열 이름 예상과 일치");
  }

  const orders = parseJonghap(rows);
  const claims = orders.filter((o) => o.isClaim);
  const internal = orders.filter((o) => o.isInternal);
  const anomalous = orders.filter((o) => o.anomalies.length > 0);

  console.log("\n[주문 행]");
  line("주문 행 수", orders.length);
  line("클레임 행 수", claims.length);
  line("셀틱 내부 행 수", internal.length);
  line("이상 행 수", anomalous.length);
  const anomalyCount = new Map<string, number>();
  for (const o of anomalous) for (const a of o.anomalies) anomalyCount.set(a, (anomalyCount.get(a) ?? 0) + 1);
  for (const [a, n] of anomalyCount) line(`  - ${a}`, n);

  const withInvoice = orders.filter((o) => o.invoiceNo.replace(/[\s-]/g, "") !== "").length;
  line("송장 있는 행", withInvoice);
  line("송장 없는 행", orders.length - withInvoice);

  // 송장 없는 행 — 발주일 기준 경과 (주문/클레임, 셀틱 내부 제외)
  const today = todayKstIso();
  const buckets: PendingAgeBucket[] = ["2일 이내", "3~7일", "8일 이상", "날짜 없음"];
  const pendingRows = orders.filter((o) => !o.isInternal && o.invoiceNo.replace(/[\s-]/g, "") === "");
  console.log(`\n[송장 없는 행 — 발주일 기준, 오늘 ${today}, 셀틱 내부 제외]`);
  console.log(`${"".padEnd(10)}${buckets.map((b) => b.padStart(10)).join("")}${"합계".padStart(8)}`);
  for (const [label, isClaim] of [["주문", false], ["클레임", true]] as const) {
    const group = pendingRows.filter((o) => o.isClaim === isClaim);
    const counts = buckets.map((b) => group.filter((o) => pendingAgeBucket(o.orderDate, today) === b).length);
    console.log(`${label.padEnd(10)}${counts.map((n) => String(n).padStart(12)).join("")}${String(group.length).padStart(10)}`);
  }
  line("셀틱 내부 송장 없는 행", orders.filter((o) => o.isInternal && !o.invoiceNo.trim()).length);

  // 업체 탭 기준 업체 판정 (설정_제조사의 제조사명 = 탭 이름, 숨김·사본·원본·(aside) 제외)
  const makerNames = (await readSheetRange(a1Range("설정_제조사", "A", "A"), { fresh: true }))
    .slice(1)
    .map((r) => (r[0] ?? "").trim())
    .filter(Boolean);
  const makerTabs = selectMakerTabs(await listSheetTabs(), makerNames);
  const tabRows = [];
  for (const tab of makerTabs) {
    tabRows.push(parseMakerTab(tab, await readSheetRange(a1Range(tab, "A", "U"), { fresh: true })));
  }
  const makerIndex = buildMakerIndex(tabRows);
  const missingTabs = makerNames.filter((m) => !makerTabs.includes(m));
  console.log(
    `\n[업체 탭] 사용 ${makerTabs.length}개 / 제조사 ${makerNames.length}곳, 업체 탭 행 ${tabRows.flat().length}, 키 충돌 ${makerIndex.conflicts}` +
      (missingTabs.length ? `, 탭 없음: ${missingTabs.join(", ")}` : "")
  );

  // 순번이 '종합' 전체 기준이어야 하므로 전체 행에 먼저 업체를 붙인 뒤 거른다
  const assigned = assignMakers(orders, makerIndex);
  const makerOf = new Map(assigned.map((a) => [a.item, a]));

  const stale = pendingRows.filter((o) => !o.isClaim && pendingAgeBucket(o.orderDate, today) === "8일 이상");
  const byMaker = new Map<string, { total: number; invoiceInTab: number }>();
  for (const o of stale) {
    const a = makerOf.get(o)!;
    const cur = byMaker.get(a.maker) ?? { total: 0, invoiceInTab: 0 };
    cur.total++;
    if (a.invoiceOnlyInMakerTab) cur.invoiceInTab++;
    byMaker.set(a.maker, cur);
  }
  console.log(`\n[8일 이상 송장 없는 주문 ${stale.length}건 — 업체 탭 기준]  (괄호: 그중 업체 탭에는 송장 있음)`);
  for (const [maker, c] of [...byMaker].sort((a, b) => b[1].total - a[1].total)) {
    line(`  ${maker}`, `${c.total}  (${c.invoiceInTab})`);
  }
  line("  └ '업체 탭 없음'", byMaker.get(NO_MAKER_TAB)?.total ?? 0);

  // 업체 탭에는 송장이 있는데 '종합'에는 없는 건수 (셀틱 내부 제외)
  const invoiceGap = assigned.filter((a) => a.invoiceOnlyInMakerTab && !a.item.isInternal);
  console.log("\n[업체 탭에는 송장 있음 / '종합'에는 없음]");
  line("  전체", invoiceGap.length);
  line("  주문", invoiceGap.filter((a) => !a.item.isClaim).length);
  line("  클레임", invoiceGap.filter((a) => a.item.isClaim).length);
  for (const b of buckets) {
    line(`  발주일 ${b}`, invoiceGap.filter((a) => pendingAgeBucket(a.item.orderDate, today) === b).length);
  }
  line("송장 없는 행 중 업체 탭 없음", assigned.filter((a) => !a.item.isInternal && !a.item.invoiceNo.trim() && !a.makerRow).length);

  // 업체 탭 보완 적용 전/후 셀러 화면 상태 (셀러 화면과 같은 함수, 업체명 있는 모든 셀러 행)
  const allSellerNames = [...new Set(orders.filter((o) => !o.isInternal && o.sellerName).map((o) => o.sellerName))];
  const resolvedInvoices = resolveInvoices(orders, makerIndex, INVOICE_OWNER_KEYS);
  const beforeList = buildShipmentList(orders, allSellerNames, today);
  const afterList = buildShipmentList(orders, allSellerNames, today, { invoices: resolvedInvoices });
  const statuses = ["발송됨", "송장 대기", "클레임 처리 중"] as const;
  const countStatus = (xs: typeof beforeList, s: string) => xs.filter((x) => x.status === s).length;
  console.log(`\n[셀러 화면 상태 — 업체 탭 보완 적용 전 → 후] (셀러 행 ${afterList.length})`);
  for (const s of statuses) line(`  ${s}`, `${countStatus(beforeList, s)} → ${countStatus(afterList, s)}`);
  const adminList = buildShipmentList(orders, allSellerNames, today, {
    invoices: resolvedInvoices,
    includeAdminDetail: true,
  });
  line("  (운영진만) 번호 다름", adminList.filter((x) => x.admin?.conflict).length);
  line("  (운영진만) 번호 중복 → 송장 대기", adminList.filter((x) => x.admin?.duplicateMakerInvoice).length);
  line("  (운영진만) 종합 번호 중복 → 송장 대기", adminList.filter((x) => x.admin?.duplicateJonghapInvoice).length);
  line("  (운영진만) 번호 여러 개", adminList.filter((x) => x.admin?.multipleNumbers).length);

  // 클레임 상태 (셀러 화면 문구와 같은 판정)
  const claimList = buildClaimList(orders, resolvedInvoices, today);
  console.log(`\n[클레임 상태별] (클레임 ${claimList.length}, 셀틱 내부 제외)`);
  for (const { value, count } of countBy(claimList, (c) => c.label)) line(`  ${value}`, count);
  console.log("  업체별: " + countBy(claimList, (c) => c.maker).map((r) => `${r.value} ${r.count}`).join(", "));
  console.log("  셀러별: " + countBy(claimList, (c) => c.seller).map((r) => `${r.value} ${r.count}`).join(", "));

  // 송장 누락 발주서 (운영진 화면과 같은 함수)
  const missing = buildMissingInvoicesReport(orders, resolvedInvoices, today);
  const t = missing.totals;
  console.log(
    `\n[송장 누락 — 클레임 제외] 누락 ${t.missing} / 보정 대기 ${t.pendingFix} / 확인 필요(번호 중복) ${t.checkDuplicate} / 확인 필요(종합 번호 중복) ${t.checkDuplicateJonghap} / 확인 필요(번호 여러 개) ${t.checkMultiple} / 확인 필요(송장 칸 이상) ${t.checkMalformed}`
  );
  console.log(
    `  ${"업체".padEnd(12)}${"누락".padStart(6)}${"발주일".padStart(6)}${"전체누락".padStart(6)}${"일부누락".padStart(6)}${"8일+".padStart(6)}${"보정대기".padStart(6)}`
  );
  for (const m of missing.makers) {
    const stale8 = m.days.filter((d) => (d.elapsedDays ?? 0) >= 8).reduce((n, d) => n + d.missingCount, 0);
    const cols = [m.missingCount, m.days.length, m.allMissingDays, m.partialMissingDays, stale8, m.pendingFixCount];
    console.log(`  ${m.maker.padEnd(12)}${cols.map((n) => String(n).padStart(8)).join("")}`);
  }
  const checkBy = countBy(missing.checks.flatMap((c) => c.rows.map(() => `${CHECK_LABELS[c.kind]} · ${c.maker} · ${c.orderDate}`)), (k) => k);
  console.log("  확인 필요 (구분 · 업체 · 발주일):");
  for (const { value, count } of checkBy) line(`    ${value}`, count);
  const waitBucket = (xs: typeof beforeList, b: PendingAgeBucket) =>
    xs.filter((x) => x.status === "송장 대기" && pendingAgeBucket(x.orderDate, today) === b).length;
  for (const b of buckets) line(`  송장 대기 ${b}`, `${waitBucket(beforeList, b)} → ${waitBucket(afterList, b)}`);

  // 키 중복 (0이어야 함)
  const keyCount = new Map<string, number>();
  for (const o of orders) keyCount.set(o.rowKey, (keyCount.get(o.rowKey) ?? 0) + 1);
  line("행 키 중복", [...keyCount.values()].filter((n) => n > 1).length);

  // 발주일
  const dates = orders.map((o) => o.orderDate).filter((d): d is string => !!d).sort();
  console.log("\n[발주일]");
  line("범위", dates.length ? `${dates[0]} ~ ${dates[dates.length - 1]}` : "(없음)");
  const unparsed = [...new Set(orders.filter((o) => !o.orderDate).map((o) => o.orderDateRaw))];
  line("날짜로 못 바꾼 원문 종류", unparsed.length);
  for (const raw of unparsed.slice(0, 3)) console.log(`  예: '${raw}'`);

  // 셀러별 (매핑 적용)
  console.log("\n[셀러별 행 수 — 매핑 적용]");
  const mapped = new Set<string>();
  for (const [seller, aliases] of Object.entries(SELLER_ALIASES)) {
    const mine = filterBySeller(orders, aliases);
    for (const o of mine) mapped.add(o.rowKey);
    const byAlias = aliases.map((a) => `${a} ${filterBySeller(orders, [a]).length}`).join(", ");
    line(`  ${seller}`, `${mine.length}  (${byAlias})`);
  }

  // 매핑에 없는 업체명 표기 (D단계 매핑 준비용, 셀러 표기만)
  const unmapped = new Map<string, number>();
  for (const o of orders) {
    if (mapped.has(o.rowKey) || o.isInternal || !o.sellerName) continue;
    unmapped.set(o.sellerName, (unmapped.get(o.sellerName) ?? 0) + 1);
  }
  console.log("\n[매핑에 없는 업체명 표기]");
  if (unmapped.size === 0) console.log("  (없음)");
  for (const [name, n] of [...unmapped].sort((a, b) => b[1] - a[1])) line(`  ${name}`, n);

  // 이상 행의 업체명 칸 값 (파일명처럼 보이는 값 — 고객 정보 아님)
  const oddSellerValues = [
    ...new Set(orders.filter((o) => o.anomalies.includes("seller_looks_like_file")).map((o) => o.sellerNameRaw)),
  ];
  if (oddSellerValues.length) {
    console.log("\n[업체명 칸에 파일명처럼 보이는 값]");
    console.log(`  ${oddSellerValues.slice(0, 10).join(", ")}${oddSellerValues.length > 10 ? " …" : ""}`);
  }
  console.log("");
}

main().catch((e) => {
  if (e instanceof SheetsReadError) {
    console.error(`[실패] ${e.code}${e.status ? ` ${e.status}` : ""}: ${e.message}`);
  } else {
    console.error("[실패]", e instanceof Error ? e.message : e);
  }
  process.exit(1);
});
