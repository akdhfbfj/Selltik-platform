/**
 * 백업 시트의 '종합' 합치기 (순수 함수).
 *
 * 운영 방식: '종합'을 다른 파일로 백업한 뒤 비운다. 그래서 백업 파일들의 '종합' 탭도 읽어
 * 현재 '종합'과 합친다. 같은 행(rowKey 같음)이 겹치면 현재 시트 우선.
 * 업체 탭은 현재 시트만 읽는다.
 */

import type { SheetOrder } from "./sheet-orders";

/**
 * BACKUP_SHEET_IDS 값 → 스프레드시트 ID 목록.
 * 쉼표·공백·줄바꿈 구분, 빈 값 무시, 중복 제거, 시트 주소(…/d/<ID>/…)를 붙여 넣어도 ID만 뽑는다.
 * exclude(현재 시트 ID)와 같은 값은 뺀다.
 */
export function parseBackupSheetIds(raw: string | undefined, exclude?: string): string[] {
  if (!raw) return [];
  const ids: string[] = [];
  for (const part of raw.split(/[,\s]+/)) {
    const t = part.trim();
    if (!t) continue;
    const fromUrl = t.match(/\/d\/([A-Za-z0-9_-]+)/);
    const id = fromUrl ? fromUrl[1] : t;
    if (!/^[A-Za-z0-9_-]+$/.test(id)) continue;
    if (id === exclude || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

/**
 * 현재 '종합' + 백업들의 '종합' → 하나의 주문 목록.
 * - 같은 rowKey가 겹치면 현재 시트 행을 쓴다 (백업끼리 겹치면 앞에 적은 백업 우선)
 * - 순서: 백업(적은 순서) → 현재. 같은 발주일 안에서 시트 행 순서가 유지되도록
 *   sourceRow를 합친 순서대로 다시 매긴다 (sourceRow는 정렬·화면 key용).
 * 각 시트는 따로 parseJonghap 해서 넘긴다 (발주일·파일·업체명 채우기는 시트마다).
 */
export function mergeJonghapOrders(current: readonly SheetOrder[], backups: readonly (readonly SheetOrder[])[]): SheetOrder[] {
  if (backups.length === 0) return [...current];
  const seen = new Set(current.map((o) => o.rowKey));
  const merged: SheetOrder[] = [];
  for (const rows of backups) {
    for (const o of rows) {
      if (seen.has(o.rowKey)) continue;
      seen.add(o.rowKey);
      merged.push(o);
    }
  }
  merged.push(...current);
  return merged.map((o, i) => ({ ...o, sourceRow: i + 2 }));
}

/** 백업 읽기 상태 (화면 안내용) */
export interface BackupStatus {
  /** BACKUP_SHEET_IDS에 적힌 파일 수 */
  configured: number;
  /** 못 읽은 파일 수 (0보다 크면 화면에 '백업 일부 못 읽음') */
  failed: number;
}

export const NO_BACKUP: BackupStatus = { configured: 0, failed: 0 };
