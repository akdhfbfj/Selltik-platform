/**
 * 송장 목록 만들기 (서버 전용). 셀러 API와 운영진 미리보기 API가 같은 함수를 써서
 * 운영진이 보는 목록 = 셀러가 보는 목록이 되도록 한다.
 *
 * 송장 정보: '종합' 우선, '종합'에 없으면 업체 탭(퍼스트, 히트컴퍼니 …)의 송장번호·택배사.
 * 업체 탭은 3분 캐시. 업체 탭을 못 읽으면 '종합'만으로 보여 주고 서버 로그에 남긴다.
 * 백업 파일(BACKUP_SHEET_IDS)의 '종합'도 읽어 합친다 (겹치면 현재 우선). 못 읽은 백업은 건너뛰고
 * backupIncomplete로 화면에 알린다.
 */

import { mergeJonghapOrders, NO_BACKUP, parseBackupSheetIds, type BackupStatus } from "./backup-sheets";
import {
  a1Range,
  DEFAULT_CACHE_TTL_MS,
  JONGHAP_RANGE,
  listSheetTabs,
  readJonghapRows,
  readSheetRange,
  readSheetRanges,
  TtlCache,
  type SheetRows,
} from "./google-sheets";
import {
  buildMakerIndex,
  parseMakerTab,
  recipientKey,
  resolveInvoices,
  selectMakerTabs,
  type InvoiceResolution,
  type MakerIndex,
} from "./maker-tabs";
import { getSheetNamesForShop, shopNameForSheetLabel } from "./seller-aliases";
import { parseJonghap, todayKstIso, type SheetOrder } from "./sheet-orders";
import { buildShipmentList, type ShipmentItem } from "./shipments";

export type ShipmentsAudience = "seller" | "admin";

export interface ShopShipments {
  sheetNames: string[];
  shipments: ShipmentItem[];
  fetchedAt: string;
  /** 업체 탭으로 송장을 보완했는지 (false면 '종합'만 사용) */
  makerTabsUsed: boolean;
  /** 백업 파일 중 못 읽은 것이 있음 → 화면에 '백업 일부 못 읽음' */
  backupIncomplete: boolean;
}

export interface ShipmentsDeps {
  readJonghap: () => Promise<SheetRows>;
  /** 업체 탭 → 키 색인. 실패하면 throw */
  loadMakerIndex: () => Promise<MakerIndex>;
  /** 백업 파일 ID 목록 (BACKUP_SHEET_IDS). 없으면 [] */
  backupSheetIds?: () => string[];
  /** 백업 파일의 '종합' 탭 읽기 (읽기 전용). 실패하면 throw */
  readBackupJonghap?: (spreadsheetId: string) => Promise<SheetRows>;
  log: (message: string) => void;
  today: () => string;
  now: () => number;
}

/** 업체 탭·백업을 못 읽었을 때 다시 시도하기까지 (매 요청마다 실패 요청을 반복하지 않도록) */
const MAKER_FAILURE_RETRY_MS = 60_000;

export function createShipmentsService(deps: ShipmentsDeps) {
  const makerCache = new TtlCache<MakerIndex | null>();
  let makerInflight: Promise<MakerIndex | null> | null = null;
  /** 백업 파일별 실패 기억 (1분) */
  const backupFailures = new TtlCache<true>();

  /**
   * 백업 파일들의 '종합' (적은 순서대로). 못 읽은 파일은 건너뛰고 failed로 센다 — 나머지는 정상 표시.
   * 실패한 파일은 1분 동안 다시 읽지 않는다.
   */
  async function readBackups(): Promise<{ orders: SheetOrder[][]; status: BackupStatus }> {
    const ids = deps.backupSheetIds?.() ?? [];
    if (ids.length === 0 || !deps.readBackupJonghap) return { orders: [], status: NO_BACKUP };
    const read = deps.readBackupJonghap;
    const results = await Promise.all(
      ids.map(async (id, i): Promise<SheetOrder[] | null> => {
        if (backupFailures.get(id, deps.now())) return null;
        try {
          return parseJonghap(await read(id));
        } catch (e) {
          const err = e as { code?: string; message?: string };
          deps.log(
            `[shipments] 백업 ${i + 1}번째 파일의 '종합'을 읽지 못해 건너뜀: ${err.code ?? ""} ${err.message ?? String(e)}`.trim()
          );
          backupFailures.set(id, true, MAKER_FAILURE_RETRY_MS, deps.now());
          return null;
        }
      })
    );
    return {
      orders: results.filter((r): r is SheetOrder[] => r !== null),
      status: { configured: ids.length, failed: results.filter((r) => r === null).length },
    };
  }

  /** 업체 탭 색인 (3분 캐시). 실패는 null로 1분 기억하고 로그 */
  function getMakerIndex(): Promise<MakerIndex | null> {
    const hit = makerCache.get("index", deps.now());
    if (hit !== undefined) return Promise.resolve(hit);
    if (makerInflight) return makerInflight;
    makerInflight = deps
      .loadMakerIndex()
      .then((index) => {
        makerCache.set("index", index, DEFAULT_CACHE_TTL_MS, deps.now());
        return index;
      })
      .catch((e: unknown) => {
        const err = e as { code?: string; message?: string };
        deps.log(
          `[shipments] 업체 탭을 읽지 못해 '종합'만 사용: ${err.code ?? ""} ${err.message ?? String(e)}`.trim()
        );
        makerCache.set("index", null, MAKER_FAILURE_RETRY_MS, deps.now());
        return null;
      })
      .finally(() => {
        makerInflight = null;
      });
    return makerInflight;
  }

  /**
   * '종합' 전체 + 송장 합치기 결과. 셀러 송장·클레임 현황·송장 누락 화면이 모두 이것을 쓴다.
   * '종합' 읽기 오류는 그대로 던진다.
   */
  async function getSheetSnapshot(): Promise<SheetSnapshot> {
    const [rows, makerIndex, backups] = await Promise.all([deps.readJonghap(), getMakerIndex(), readBackups()]);
    // 백업 '종합' + 현재 '종합' (겹치면 현재 우선). 업체 탭은 현재 시트만
    const orders = mergeJonghapOrders(parseJonghap(rows), backups.orders);
    const invoices = resolveInvoices(orders, makerIndex, INVOICE_OWNER_KEYS);
    return {
      orders,
      invoices,
      backup: backups.status,
      makerTabsUsed: makerIndex !== null,
      today: deps.today(),
      fetchedAt: new Date(deps.now()).toISOString(),
    };
  }

  /** DB 셀러명(shops.name) → 그 셀러 화면의 송장 목록. '종합' 읽기 오류는 그대로 던진다 */
  async function getShipmentsForShopName(
    shopName: string,
    audience: ShipmentsAudience = "seller"
  ): Promise<ShopShipments> {
    const sheetNames = getSheetNamesForShop(shopName);
    if (sheetNames.length === 0) {
      return {
        sheetNames,
        shipments: [],
        fetchedAt: new Date(deps.now()).toISOString(),
        makerTabsUsed: false,
        backupIncomplete: false,
      };
    }

    const snap = await getSheetSnapshot();
    return {
      sheetNames,
      shipments: buildShipmentList(snap.orders, sheetNames, snap.today, {
        invoices: snap.invoices,
        includeAdminDetail: audience === "admin",
      }),
      fetchedAt: snap.fetchedAt,
      makerTabsUsed: snap.makerTabsUsed,
      backupIncomplete: snap.backup.failed > 0,
    };
  }

  return { getShipmentsForShopName, getSheetSnapshot, clearMakerCache: () => makerCache.clear() };
}

export interface SheetSnapshot {
  orders: SheetOrder[];
  invoices: Map<SheetOrder, InvoiceResolution>;
  /** 백업 '종합' 읽기 상태 */
  backup: BackupStatus;
  makerTabsUsed: boolean;
  /** YYYY-MM-DD (KST) */
  today: string;
  fetchedAt: string;
}

/** 번호 중복 판단용 셀러 구분: 시트 표기 → DB 셀러명 (주주네·주주픽은 같은 셀러) */
export function sellerKeyOfOrder(o: SheetOrder): string {
  return shopNameForSheetLabel(o.sellerName || o.sellerNameRaw) || "(업체명 없음)";
}

/** 번호 중복 판단용 수령인 구분: 이름 + 연락처1 끝 4자리 (같으면 합포장으로 허용) */
export function recipientKeyOfOrder(o: SheetOrder): string {
  return recipientKey(o.recipientName, o.phone1);
}

/** resolveInvoices에 넘기는 번호 중복 판단 기준 (셀러 화면·운영진 화면·check-sheet 공통) */
export const INVOICE_OWNER_KEYS = { sellerKeyOf: sellerKeyOfOrder, recipientKeyOf: recipientKeyOfOrder };

// ── 실제 시트 (기본 인스턴스) ───────────────────────────────

/** '설정_제조사' A열 업체명 → 보이는 업체 탭 → 한 번에 읽어 색인 */
async function loadMakerIndexFromSheet(): Promise<MakerIndex> {
  const [makerRows, tabs] = await Promise.all([
    readSheetRange(a1Range("설정_제조사", "A", "A")),
    listSheetTabs(),
  ]);
  const makerNames = makerRows.slice(1).map((r) => (r[0] ?? "").trim()).filter(Boolean);
  const makerTabs = selectMakerTabs(tabs, makerNames);
  if (makerTabs.length === 0) throw new Error("업체 탭을 찾지 못했습니다 ('설정_제조사' 확인)");
  const tabRows = await readSheetRanges(makerTabs.map((t) => a1Range(t, "A", "U")));
  return buildMakerIndex(makerTabs.map((t, i) => parseMakerTab(t, tabRows[i])));
}

const defaultService = createShipmentsService({
  readJonghap: () => readJonghapRows(),
  loadMakerIndex: loadMakerIndexFromSheet,
  // 쉼표 구분, 비어 있으면 백업 없음. 현재 시트와 같은 ID는 뺀다
  backupSheetIds: () => parseBackupSheetIds(process.env.BACKUP_SHEET_IDS, process.env.ORDER_SHEET_ID?.trim()),
  readBackupJonghap: (spreadsheetId) => readSheetRange(JONGHAP_RANGE, { spreadsheetId }),
  log: (m) => console.error(m),
  today: () => todayKstIso(),
  now: () => Date.now(),
});

export const getShipmentsForShopName = defaultService.getShipmentsForShopName;
export const getSheetSnapshot = defaultService.getSheetSnapshot;
