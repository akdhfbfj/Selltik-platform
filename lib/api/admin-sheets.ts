import { apiClient } from "./client";
import type { AdminClaimItem } from "../claims";
import type { MissingInvoicesReport } from "../missing-invoices";

interface SheetMeta {
  today: string;
  fetchedAt: string;
  /** false면 업체 탭을 못 읽어 '종합'만 사용 */
  makerTabsUsed: boolean;
  /** 백업 파일 일부를 못 읽음 → '백업 일부 못 읽음' 안내 */
  backupIncomplete?: boolean;
}

export interface AdminClaimsResponse extends SheetMeta {
  claims: AdminClaimItem[];
}

export type MissingInvoicesResponse = MissingInvoicesReport & SheetMeta;

/** 운영진: 클레임 현황 */
export function getAdminClaims(): Promise<AdminClaimsResponse> {
  return apiClient<AdminClaimsResponse>("/api/admin/claims", { cache: "no-store" });
}

/** 운영진: 송장 누락 발주서 */
export function getMissingInvoices(): Promise<MissingInvoicesResponse> {
  return apiClient<MissingInvoicesResponse>("/api/admin/missing-invoices", { cache: "no-store" });
}
