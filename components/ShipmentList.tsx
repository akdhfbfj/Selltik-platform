"use client";

import { useMemo, useState } from "react";
import { ExternalLink, Loader2, RefreshCw, Search, X } from "lucide-react";
import {
  filterShipments,
  type ShipmentFilter,
  type ShipmentItem,
  type ShipmentStatusFilter,
} from "@/lib/shipments";

/**
 * 송장 목록 (셀러 /seller/shipments 와 운영진 미리보기 /admin/shipments 가 같이 쓴다).
 * 폰은 카드형, PC(md 이상)는 표.
 */

const PAGE_SIZE = 100;

type FilterState = Required<Omit<ShipmentFilter, "claimOnly">> & { claimOnly: boolean };

const EMPTY_FILTER: FilterState = {
  from: "",
  to: "",
  product: "",
  recipient: "",
  status: "all",
  claimOnly: false,
};

function formatDate(value: string): string {
  const m = value.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : value;
}

function formatFetchedAt(iso: string): string {
  return new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}

function StatusBadge({ item }: { item: ShipmentItem }) {
  const base = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium";
  if (item.status === "발송됨") {
    return <span className={`${base} border-green-200 bg-green-50 text-green-700`}>발송됨</span>;
  }
  if (item.status === "클레임 처리 중") {
    return <span className={`${base} border-rose-200 bg-rose-50 text-rose-700`}>클레임 처리 중</span>;
  }
  const days = item.waitingDays;
  const tone =
    days !== null && days >= 8
      ? "border-red-200 bg-red-50 text-red-700"
      : days !== null && days >= 3
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-slate-200 bg-slate-50 text-slate-600";
  return (
    <span className={`${base} ${tone}`}>
      송장 대기{days !== null ? ` · ${days}일째` : ""}
    </span>
  );
}

function ClaimBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
      클레임
    </span>
  );
}

/** 운영진 미리보기 전용: 출처·업체·엇갈린 두 번호 (셀러 응답에는 admin이 없어 안 보임) */
function AdminInvoiceDetail({ item }: { item: ShipmentItem }) {
  const a = item.admin;
  if (!a) return null;
  if (a.conflict) {
    return (
      <div className="mt-1 space-y-0.5 text-xs text-violet-700">
        <span className="inline-flex rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium">
          번호 다름 (운영진만 보임)
        </span>
        <div>
          종합: <span className="font-mono">{a.conflict.jonghap.invoiceNo}</span> ({a.conflict.jonghap.courier || "-"})
        </div>
        <div>
          {a.conflict.makerTab.maker}: <span className="font-mono">{a.conflict.makerTab.invoiceNo}</span> (
          {a.conflict.makerTab.courier || "-"})
        </div>
      </div>
    );
  }
  const source = a.invoiceSource === "maker_tab" ? "업체 탭" : a.invoiceSource === "jonghap" ? "종합" : "";
  return (
    <div className="mt-0.5 text-[11px] text-slate-400">
      {[a.maker ?? "업체 탭 없음", source && `송장 출처: ${source}`].filter(Boolean).join(" · ")}
    </div>
  );
}

function InvoiceCell({ item }: { item: ShipmentItem }) {
  if (!item.invoiceNo) {
    return (
      <>
        <span className="text-slate-400">-</span>
        <AdminInvoiceDetail item={item} />
      </>
    );
  }
  if (!item.trackingUrl) {
    return (
      <>
        <span className="font-mono text-slate-700">{item.invoiceNo}</span>
        <AdminInvoiceDetail item={item} />
      </>
    );
  }
  return (
    <>
      <a
        href={item.trackingUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-mono text-emerald-700 underline-offset-2 hover:underline"
      >
        {item.invoiceNo}
        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
      </a>
      <AdminInvoiceDetail item={item} />
    </>
  );
}

interface Props {
  items: ShipmentItem[];
  loading: boolean;
  error: string;
  fetchedAt: string;
  onReload: () => void;
  /** 목록이 비었을 때 문구 */
  emptyMessage?: string;
}

export default function ShipmentList({ items, loading, error, fetchedAt, onReload, emptyMessage }: Props) {
  const [filter, setFilter] = useState<FilterState>(EMPTY_FILTER);
  const [visible, setVisible] = useState(PAGE_SIZE);

  const filtered = useMemo(() => filterShipments(items, filter), [items, filter]);
  const shown = filtered.slice(0, visible);

  const counts = useMemo(() => {
    const c = { all: items.length, 발송됨: 0, "송장 대기": 0, "클레임 처리 중": 0 };
    for (const i of items) c[i.status]++;
    return c;
  }, [items]);

  const update = (patch: Partial<FilterState>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setVisible(PAGE_SIZE);
  };

  const hasFilter =
    filter.from || filter.to || filter.product || filter.recipient || filter.status !== "all" || filter.claimOnly;

  const inputClass =
    "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100";

  const statusTabs: { value: ShipmentStatusFilter; label: string; count: number }[] = [
    { value: "all", label: "전체", count: counts.all },
    { value: "송장 대기", label: "송장 대기", count: counts["송장 대기"] },
    { value: "클레임 처리 중", label: "클레임 처리 중", count: counts["클레임 처리 중"] },
    { value: "발송됨", label: "발송됨", count: counts.발송됨 },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-2 overflow-x-auto">
          {statusTabs.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => update({ status: t.value })}
              className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition ${
                filter.status === t.value
                  ? "bg-emerald-600 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t.label} <span className="ml-0.5 opacity-80">{t.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onReload}
          disabled={loading}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          새로고침
          {fetchedAt && !loading && <span className="text-xs text-slate-400">{formatFetchedAt(fetchedAt)}</span>}
        </button>
      </div>

      {/* 검색 */}
      <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <label className="col-span-1 text-xs text-slate-500">
            시작일
            <input type="date" value={filter.from} onChange={(e) => update({ from: e.target.value })}
              className={`${inputClass} mt-1`} />
          </label>
          <label className="col-span-1 text-xs text-slate-500">
            종료일
            <input type="date" value={filter.to} onChange={(e) => update({ to: e.target.value })}
              className={`${inputClass} mt-1`} />
          </label>
          <label className="col-span-2 text-xs text-slate-500 md:col-span-1">
            상품
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input type="search" value={filter.product} placeholder="상품명"
                onChange={(e) => update({ product: e.target.value })} className={`${inputClass} pl-9`} />
            </div>
          </label>
          <label className="col-span-2 text-xs text-slate-500 md:col-span-1">
            수령인
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input type="search" value={filter.recipient} placeholder="수령인 이름"
                onChange={(e) => update({ recipient: e.target.value })} className={`${inputClass} pl-9`} />
            </div>
          </label>
          <div className="col-span-2 flex items-end gap-3 md:col-span-1">
            <label className="flex items-center gap-2 py-2.5 text-sm text-slate-600">
              <input type="checkbox" checked={filter.claimOnly}
                onChange={(e) => update({ claimOnly: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600" />
              클레임만
            </label>
            {hasFilter && (
              <button type="button" onClick={() => update(EMPTY_FILTER)}
                className="ml-auto inline-flex items-center gap-1 py-2.5 text-sm text-slate-500 hover:text-slate-700">
                <X className="h-4 w-4" />
                초기화
              </button>
            )}
          </div>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" />
          불러오는 중…
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
          {error}
          <button type="button" onClick={onReload} className="ml-3 font-medium underline">
            다시 시도
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          {items.length === 0
            ? (emptyMessage ?? "시트에 기록된 발주가 아직 없어요. 발주 후 반영까지 시간이 걸릴 수 있어요.")
            : "검색 조건에 맞는 발주가 없어요."}
        </div>
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-500">
            {filtered.length.toLocaleString()}건{hasFilter ? ` (전체 ${items.length.toLocaleString()}건 중)` : ""}
          </p>

          {/* 폰: 카드 */}
          <ul className="space-y-2 md:hidden">
            {shown.map((it, i) => (
              <li key={`${it.fileName}-${i}`} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <StatusBadge item={it} />
                  {it.isClaim && it.status !== "클레임 처리 중" && <ClaimBadge />}
                  <span className="ml-auto text-xs text-slate-400">
                    {formatDate(it.orderDate)} · {it.fileName}
                  </span>
                </div>
                <p className="font-medium text-slate-900">
                  {it.productName}
                  {it.quantity !== null && <span className="ml-1 text-slate-500">× {it.quantity}</span>}
                </p>
                <p className="mt-0.5 text-sm text-slate-600">{it.recipientName || "-"}</p>
                {(it.invoiceNo || it.admin) && (
                  <div className="mt-2 flex items-start gap-2 border-t border-slate-100 pt-2 text-sm">
                    <span className="text-slate-500">{it.courierLabel || "택배"}</span>
                    <div>
                      <InvoiceCell item={it} />
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>

          {/* PC: 표 */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">발주일</th>
                  <th className="px-4 py-3">파일</th>
                  <th className="px-4 py-3">상품</th>
                  <th className="px-4 py-3 text-right">수량</th>
                  <th className="px-4 py-3">수령인</th>
                  <th className="px-4 py-3">상태</th>
                  <th className="px-4 py-3">택배사</th>
                  <th className="px-4 py-3">송장번호</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((it, i) => (
                  <tr key={`${it.fileName}-${i}`} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(it.orderDate)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        {it.fileName}
                        {it.isClaim && it.status !== "클레임 처리 중" && <ClaimBadge />}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-900">{it.productName}</td>
                    <td className="px-4 py-3 text-right text-slate-700">{it.quantity ?? "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">{it.recipientName || "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3"><StatusBadge item={it} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{it.courierLabel || "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3"><InvoiceCell item={it} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {filtered.length > visible && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setVisible((v) => v + PAGE_SIZE)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm text-slate-600 hover:bg-slate-100"
              >
                더 보기 ({(filtered.length - visible).toLocaleString()}건 남음)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
