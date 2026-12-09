"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, RotateCcw } from "lucide-react";
import AdminNav from "@/components/AdminNav";
import BackupNotice from "@/components/BackupNotice";
import { getAdminClaims } from "@/lib/api/admin-sheets";
import { CLAIM_LABELS } from "@/lib/claim-status";
import {
  CLAIM_PERIODS,
  countBy,
  filterClaimsByPeriod,
  type AdminClaimItem,
  type ClaimPeriod,
} from "@/lib/claims";

/**
 * 운영진 클레임 현황: '종합' 클레임 행 전체.
 * 상태(기타 칸 마지막 단계 기준)·업체·셀러별 건수와 목록(오래된 순, 경과일).
 */

const ALL = "";

function shortDate(v: string) {
  const m = v.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : v;
}

function labelTone(label: string) {
  if (label === "반품 · 환불 완료" || label === "교환 취소") return "border-slate-200 bg-slate-50 text-slate-600";
  if (label.startsWith("반품")) return "border-rose-200 bg-rose-50 text-rose-700";
  if (label === "클레임 처리 중") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-orange-200 bg-orange-50 text-orange-700";
}

function CountList({
  title,
  rows,
  selected,
  onSelect,
}: {
  title: string;
  rows: { value: string; count: number }[];
  selected: string;
  onSelect: (v: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="mb-2 text-sm font-semibold text-slate-800">{title}</h3>
      <ul className="max-h-64 space-y-0.5 overflow-y-auto text-sm">
        {rows.map((r) => (
          <li key={r.value}>
            <button
              type="button"
              onClick={() => onSelect(selected === r.value ? ALL : r.value)}
              className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition ${
                selected === r.value ? "bg-blue-50 font-medium text-blue-700" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span className="truncate">{r.value}</span>
              <span className="ml-2 tabular-nums text-slate-500">{r.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AdminClaimsPage() {
  const [allClaims, setAllClaims] = useState<AdminClaimItem[]>([]);
  const [today, setToday] = useState("");
  const [period, setPeriod] = useState<ClaimPeriod>("all");
  const [fetchedAt, setFetchedAt] = useState("");
  const [makerTabsUsed, setMakerTabsUsed] = useState(true);
  const [backupIncomplete, setBackupIncomplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState(ALL);
  const [maker, setMaker] = useState(ALL);
  const [seller, setSeller] = useState(ALL);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getAdminClaims();
      setAllClaims(data.claims);
      setToday(data.today);
      setFetchedAt(data.fetchedAt);
      setMakerTabsUsed(data.makerTabsUsed);
      setBackupIncomplete(data.backupIncomplete === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "클레임 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 기간(기본 전체)으로 먼저 거르고, 건수 표·필터·목록은 그 안에서
  const claims = useMemo(
    () => (today ? filterClaimsByPeriod(allClaims, period, today) : allClaims),
    [allClaims, period, today]
  );

  const statusCounts = useMemo(() => {
    const counts = countBy(claims, (c) => c.label);
    const order = (v: string) => (CLAIM_LABELS.indexOf(v) === -1 ? 99 : CLAIM_LABELS.indexOf(v));
    return counts.sort((a, b) => order(a.value) - order(b.value));
  }, [claims]);
  const makerCounts = useMemo(() => countBy(claims, (c) => c.maker), [claims]);
  const sellerCounts = useMemo(() => countBy(claims, (c) => c.seller), [claims]);

  const filtered = useMemo(
    () =>
      claims.filter(
        (c) => (!status || c.label === status) && (!maker || c.maker === maker) && (!seller || c.seller === seller)
      ),
    [claims, status, maker, seller]
  );

  const selectClass =
    "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100";

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/30 to-slate-100">
      <AdminNav />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
              <RotateCcw className="h-6 w-6 text-blue-600" />
              클레임 현황
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              &apos;종합&apos; 클레임 행(파일명 &apos;클&apos;) 전체. 상태는 기타 칸의 마지막 단계와 발주·입금 칸으로 정합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            새로고침
            {fetchedAt && !loading && (
              <span className="text-xs text-slate-400">
                {new Date(fetchedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
          </button>
        </div>

        <div className="mb-4 inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm" role="group" aria-label="조회 기간">
          {CLAIM_PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPeriod(p.value)}
              aria-pressed={period === p.value}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition ${
                period === p.value ? "bg-blue-600 font-medium text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <BackupNotice show={backupIncomplete && !loading && !error} />

        {!makerTabsUsed && !loading && !error && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            업체 탭을 읽지 못해 업체가 &apos;업체 탭 없음&apos;으로 보일 수 있습니다. 서버 로그를 확인하세요.
          </div>
        )}

        {loading && allClaims.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            불러오는 중…
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{error}</div>
        ) : (
          <>
            <div className="mb-4 grid gap-4 md:grid-cols-3">
              <CountList title={`상태별 (전체 ${claims.length})`} rows={statusCounts} selected={status} onSelect={setStatus} />
              <CountList title="업체별" rows={makerCounts} selected={maker} onSelect={setMaker} />
              <CountList title="셀러별" rows={sellerCounts} selected={seller} onSelect={setSeller} />
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectClass}>
                <option value={ALL}>상태 전체</option>
                {statusCounts.map((r) => (
                  <option key={r.value} value={r.value}>{r.value} ({r.count})</option>
                ))}
              </select>
              <select value={maker} onChange={(e) => setMaker(e.target.value)} className={selectClass}>
                <option value={ALL}>업체 전체</option>
                {makerCounts.map((r) => (
                  <option key={r.value} value={r.value}>{r.value} ({r.count})</option>
                ))}
              </select>
              <select value={seller} onChange={(e) => setSeller(e.target.value)} className={selectClass}>
                <option value={ALL}>셀러 전체</option>
                {sellerCounts.map((r) => (
                  <option key={r.value} value={r.value}>{r.value} ({r.count})</option>
                ))}
              </select>
              <span className="ml-auto text-sm text-slate-500">{filtered.length}건 · 오래된 순</span>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-3">발주일</th>
                    <th className="px-3 py-3 text-right">경과</th>
                    <th className="px-3 py-3">발주서</th>
                    <th className="px-3 py-3">셀러</th>
                    <th className="px-3 py-3">업체</th>
                    <th className="px-3 py-3">상품</th>
                    <th className="px-3 py-3 text-right">수량</th>
                    <th className="px-3 py-3">수령인</th>
                    <th className="px-3 py-3">상태</th>
                    <th className="px-3 py-3">기타 (원문)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((c) => (
                    <tr key={c.sourceRow} className="align-top hover:bg-slate-50">
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{shortDate(c.orderDate)}</td>
                      <td
                        className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${
                          (c.elapsedDays ?? 0) >= 8 ? "font-medium text-red-600" : "text-slate-600"
                        }`}
                      >
                        {c.elapsedDays === null ? "-" : `${c.elapsedDays}일`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{c.sheetTitle}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{c.seller}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{c.maker}</td>
                      <td className="px-3 py-2.5 text-slate-900">{c.productName}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{c.quantity ?? "-"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{c.recipientName || "-"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${labelTone(c.label)}`}>
                          {c.label}
                        </span>
                      </td>
                      <td className="min-w-48 px-3 py-2.5 text-xs text-slate-500">
                        {c.etc || "-"}
                        {c.orderFlag && <span className="ml-1 text-slate-400">· {c.orderFlag}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtered.length === 0 && (
                <p className="p-8 text-center text-sm text-slate-500">조건에 맞는 클레임이 없습니다.</p>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
