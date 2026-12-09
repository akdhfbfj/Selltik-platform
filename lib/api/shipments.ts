import { apiClient } from "./client";
import type { ShipmentItem } from "../shipments";

export interface ShipmentsResponse {
  shipments: ShipmentItem[];
  fetchedAt: string;
  /** 백업 파일 일부를 못 읽음 → '백업 일부 못 읽음' 안내 */
  backupIncomplete?: boolean;
}

export interface AdminShipmentsResponse extends ShipmentsResponse {
  shop: { id: string; name: string };
  sheetNames: string[];
  /** false면 업체 탭을 못 읽어 '종합'만으로 보여 준 것 */
  makerTabsUsed: boolean;
}

/** 셀러: 내 송장 */
export function getMyShipments(): Promise<ShipmentsResponse> {
  return apiClient<ShipmentsResponse>("/api/seller/shipments", { cache: "no-store" });
}

/** 운영진: 고른 셀러가 보는 송장 목록 미리보기 */
export function getShopShipmentsPreview(shopId: string): Promise<AdminShipmentsResponse> {
  return apiClient<AdminShipmentsResponse>(
    `/api/admin/shipments?shopId=${encodeURIComponent(shopId)}`,
    { cache: "no-store" }
  );
}
