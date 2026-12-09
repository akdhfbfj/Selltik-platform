"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye } from "lucide-react";
import AdminNav from "@/components/AdminNav";
import BackupNotice from "@/components/BackupNotice";
import ShipmentList from "@/components/ShipmentList";
import { getShopShipmentsPreview } from "@/lib/api/shipments";
import type { ShipmentItem } from "@/lib/shipments";
import type { Shop } from "@/lib/types";

/**
 * 운영진용: 셀러를 고르면 그 셀러가 /seller/shipments 에서 보는 것과 같은 목록을 보여 준다.
 * (메뉴 링크 없음 — 주소로 직접 접속. /admin/* 는 PIN 로그인 필요)
 */
export default function AdminShipmentsPreviewPage() {
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopId, setShopId] = useState("");
  const [items, setItems] = useState<ShipmentItem[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [makerTabsUsed, setMakerTabsUsed] = useState(true);
  /** 켜면 운영진 추가 정보(송장 출처·업체·번호 다름·시트 표기)를 숨겨 셀러 화면 그대로 */
  const [sellerView, setSellerView] = useState(false);
  const [fetchedAt, setFetchedAt] = useState("");
  const [backupIncomplete, setBackupIncomplete] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/admin/shops")
      .then((r) => r.json())
      .then((d: { shops?: Shop[] }) =>
        setShops((d.shops ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, "ko")))
      )
      .catch(() => setError("셀러 목록을 불러오지 못했습니다."));
  }, []);

  const load = useCallback(async () => {
    if (!shopId) return;
    setLoading(true);
    setError("");
    try {
      const data = await getShopShipmentsPreview(shopId);
      setItems(data.shipments);
      setSheetNames(data.sheetNames);
      setMakerTabsUsed(data.makerTabsUsed);
      setFetchedAt(data.fetchedAt);
      setBackupIncomplete(data.backupIncomplete === true);
    } catch (e) {
      setItems([]);
      setSheetNames([]);
      setError(e instanceof Error ? e.message : "송장 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    load();
  }, [load]);

  // 셀러 응답과 같은 모양: 운영진 상세(admin)를 뺀 목록
  const sellerItems = useMemo(() => items.map(({ admin: _admin, ...rest }) => rest), [items]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/30 to-slate-100">
      <AdminNav />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4">
          <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <Eye className="h-6 w-6 text-blue-600" />
            셀러 송장 화면 미리보기
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            셀러를 고르면 그 셀러가 송장 조회 화면에서 보는 목록을 그대로 보여 줍니다.
          </p>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <label className="text-sm font-medium text-slate-700" htmlFor="shop">
            셀러
          </label>
          <select
            id="shop"
            value={shopId}
            onChange={(e) => setShopId(e.target.value)}
            className="min-w-48 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          >
            <option value="">선택하세요</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {shopId && !loading && !error && !sellerView && (
            <span className="text-xs text-slate-500">
              시트 표기: {sheetNames.length ? sheetNames.join(", ") : "(없음 — 다른 셀러 표기와 겹쳐 아무것도 보이지 않음)"}
            </span>
          )}
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={sellerView}
              onChange={(e) => setSellerView(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            셀러 화면 그대로 보기
          </label>
        </div>

        {shopId && !sellerView && !loading && !error && !makerTabsUsed && sheetNames.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            업체 탭을 읽지 못해 &apos;종합&apos; 송장만으로 보여 주고 있습니다 (셀러 화면도 같음). 서버 로그를 확인하세요.
          </div>
        )}

        <BackupNotice show={!!shopId && backupIncomplete && !loading && !error} />

        {shopId ? (
          <ShipmentList
            key={shopId}
            items={sellerView ? sellerItems : items}
            loading={loading}
            error={error}
            fetchedAt={fetchedAt}
            onReload={load}
            emptyMessage="이 셀러의 시트 표기로 기록된 발주가 없습니다."
          />
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            {error || "셀러를 선택하세요."}
          </div>
        )}
      </main>
    </div>
  );
}
