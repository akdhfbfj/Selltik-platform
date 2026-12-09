"use client";

import { useCallback, useEffect, useState } from "react";
import { Truck } from "lucide-react";
import BackupNotice from "@/components/BackupNotice";
import ShipmentList from "@/components/ShipmentList";
import { getMyShipments } from "@/lib/api/shipments";
import type { ShipmentItem } from "@/lib/shipments";

export default function SellerShipmentsPage() {
  const [items, setItems] = useState<ShipmentItem[]>([]);
  const [fetchedAt, setFetchedAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [backupIncomplete, setBackupIncomplete] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getMyShipments();
      setItems(data.shipments);
      setFetchedAt(data.fetchedAt);
      setBackupIncomplete(data.backupIncomplete === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "송장 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-4">
        <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Truck className="h-7 w-7 text-emerald-600" />
          송장 조회
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          셀틱 발주 시트에 실제로 기록된 내 발주만 보여요. 시트 변경은 몇 분 늦게 반영될 수 있어요.
        </p>
      </div>
      <BackupNotice show={backupIncomplete && !loading && !error} />
      <ShipmentList items={items} loading={loading} error={error} fetchedAt={fetchedAt} onReload={load} />
    </div>
  );
}
