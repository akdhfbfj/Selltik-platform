/**
 * 송장 목록 만들기 (서버 전용). 셀러 API와 운영진 미리보기 API가 같은 함수를 써서
 * 운영진이 보는 목록 = 셀러가 보는 목록이 되도록 한다.
 *
 * 송장 정보: '종합' 우선, '종합'에 없으면 업체 탭(퍼스트, 히트컴퍼니 …)의 송장번호·택배사.
 * 업체 탭은 3분 캐시. 업체 탭을 못 읽으면 '종합'만으로 보여 주고 서버 로그에 남긴다.
 */

import {
  a1Range,
  DEFAULT_CACHE_TTL_MS,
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
  resolveInvoices,
  selectMakerTabs,
  type MakerIndex,
} from "./maker-tabs";
import { getSheetNamesForShop } from "./seller-aliases";
import { parseJonghap, todayKstIso } from "./sheet-orders";
import { buildShipmentList, type ShipmentItem } from "./shipments";

export type ShipmentsAudience = "seller" | "admin";

export interface ShopShipments {
  sheetNames: string[];
  shipments: ShipmentItem[];
  fetchedAt: string;
  /** 업체 탭으로 송장을 보완했는지 (false면 '종합'만 사용) */
  makerTabsUsed: boolean;
}

export interface ShipmentsDeps {
  readJonghap: () => Promise<SheetRows>;
  /** 업체 탭 → 키 색인. 실패하면 throw */
  loadMakerIndex: () => Promise<MakerIndex>;
  log: (message: string) => void;
  today: () => string;
  now: () => number;
}

/** 업체 탭을 못 읽었을 때 다시 시도하기까지 (매 요청마다 실패 요청을 반복하지 않도록) */
const MAKER_FAILURE_RETRY_MS = 60_000;

export function createShipmentsService(deps: ShipmentsDeps) {
  const makerCache = new TtlCache<MakerIndex | null>();
  let makerInflight: Promise<MakerIndex | null> | null = null;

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

  /** DB 셀러명(shops.name) → 그 셀러 화면의 송장 목록. '종합' 읽기 오류는 그대로 던진다 */
  async function getShipmentsForShopName(
    shopName: string,
    audience: ShipmentsAudience = "seller"
  ): Promise<ShopShipments> {
    const sheetNames = getSheetNamesForShop(shopName);
    const fetchedAt = new Date(deps.now()).toISOString();
    if (sheetNames.length === 0) {
      return { sheetNames, shipments: [], fetchedAt, makerTabsUsed: false };
    }

    const [rows, makerIndex] = await Promise.all([deps.readJonghap(), getMakerIndex()]);
    const orders = parseJonghap(rows);
    const invoices = resolveInvoices(orders, makerIndex);
    return {
      sheetNames,
      shipments: buildShipmentList(orders, sheetNames, deps.today(), {
        invoices,
        includeAdminDetail: audience === "admin",
      }),
      fetchedAt,
      makerTabsUsed: makerIndex !== null,
    };
  }

  return { getShipmentsForShopName, clearMakerCache: () => makerCache.clear() };
}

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
  log: (m) => console.error(m),
  today: () => todayKstIso(),
  now: () => Date.now(),
});

export const getShipmentsForShopName = defaultService.getShipmentsForShopName;
