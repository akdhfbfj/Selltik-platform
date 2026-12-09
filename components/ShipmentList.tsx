"use client";

import { useMemo, useState, type FormEvent } from "react";
import { CalendarRange, ExternalLink, Loader2, Search, X } from "lucide-react";
import {
  addMonthsIso,
  EMPTY_SEARCH,
  filterShipments,
  groupByOrderSheet,
  latestOrderDate,
  resolveSearch,
  selectShipmentView,
  type ShipmentItem,
  type ShipmentSearch,
  type ShipmentStatusFilter,
} from "@/lib/shipments";
import { todayKstIso } from "@/lib/sheet-orders";

/**
 * 송장 목록 (셀러 /seller/shipments 와 운영진 미리보기 /admin/shipments 가 같이 쓴다).
 * 폰은 카드형, PC(md 이상)는 표.
 *
 * 검색: 기본은 수령인 이름 + 일자(하루). 이름으로 찾으면 최근 1개월.
 * '조회 기간 설정'으로 기간을 직접 정할 수 있다. 입력을 바꿔도 '조회'(또는 Enter)를 눌러야 적용.
 * 처음에는 목록의 최근 일자 하루를 보여 준다.
 */

const PAGE_SIZE = 100;

function formatDate(value: string): string {
  const m = value.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : value;
}

function formatFetchedAt(iso: string): string {
  return new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}

const BADGE = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium";

/** 클레임 상태 문구 (반품 단계·교환 접수 등). 셀러에게는 기타 칸 원문 대신 이 문구만 */
export function ClaimStatusBadge({ claim }: { claim: NonNullable<ShipmentItem["claim"]> }) {
  const tone =
    claim.kind === "반품"
      ? claim.stage === "환불 완료"
        ? "border-slate-200 bg-slate-50 text-slate-600"
        : "border-rose-200 bg-rose-50 text-rose-700"
      : claim.kind === "교환 취소"
        ? "border-slate-200 bg-slate-50 text-slate-500"
        : "border-orange-200 bg-orange-50 text-orange-700";
  return <span className={`${BADGE} ${tone}`}>{claim.label}</span>;
}

function StatusBadge({ item }: { item: ShipmentItem }) {
  const base = BADGE;
  if (item.status === "발송됨") {
    return <span className={`${base} border-green-200 bg-green-50 text-green-700`}>발송됨</span>;
  }
  if (item.claim) return <ClaimStatusBadge claim={item.claim} />;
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

/** 발송된 클레임 행에 붙는 보조 표시 */
function ClaimBadge({ item }: { item: ShipmentItem }) {
  if (!item.isClaim || item.status !== "발송됨") return null;
  return item.claim ? (
    <ClaimStatusBadge claim={item.claim} />
  ) : (
    <span className={`${BADGE} border-rose-200 bg-rose-50 text-rose-700`}>클레임</span>
  );
}

/** 운영진 미리보기 전용: 출처·업체·엇갈린 두 번호 (셀러 응답에는 admin이 없어 안 보임) */
function AdminInvoiceDetail({ item }: { item: ShipmentItem }) {
  const a = item.admin;
  if (!a) return null;
  const flags = (
    <>
      {a.duplicateMakerInvoice && (
        <div className="mt-1 text-xs text-amber-700">
          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium">
            확인 필요(번호 중복) — 셀러에게는 송장 대기
          </span>
          <div>
            {a.duplicateMakerInvoice.maker}: <span className="font-mono">{a.duplicateMakerInvoice.invoiceNo}</span>
          </div>
        </div>
      )}
      {a.duplicateJonghapInvoice && (
        <div className="mt-1 text-xs text-amber-700">
          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium">
            확인 필요(종합 번호 중복) — 셀러에게는 송장 대기
          </span>
          <div>
            종합: <span className="font-mono">{a.duplicateJonghapInvoice.invoiceNo}</span>
          </div>
        </div>
      )}
      {a.malformedJonghapInvoice && (
        <div className="mt-1">
          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
            확인 필요(송장 칸 이상) — &apos;종합&apos; 송장 칸 값을 쓰지 않음
          </span>
        </div>
      )}
      {a.multipleNumbers && (
        <div className="mt-1">
          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
            확인 필요(번호 여러 개)
          </span>
        </div>
      )}
    </>
  );
  if (a.duplicateMakerInvoice || a.duplicateJonghapInvoice) return flags;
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
        {flags}
      </div>
    );
  }
  const source = a.invoiceSource === "maker_tab" ? "업체 탭" : a.invoiceSource === "jonghap" ? "종합" : "";
  return (
    <>
      <div className="mt-0.5 text-[11px] text-slate-400">
        {[a.maker ?? "업체 탭 없음", source && `송장 출처: ${source}`].filter(Boolean).join(" · ")}
      </div>
      {flags}
    </>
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
  // 번호가 여러 개면 한 줄에 하나씩, 번호마다 조회 링크
  const links = item.trackingLinks?.length
    ? item.trackingLinks
    : [{ invoiceNo: item.invoiceNo, url: item.trackingUrl }];
  return (
    <>
      <ul className="flex flex-col gap-0.5">
        {links.map((l, i) => (
          <li key={`${l.invoiceNo}-${i}`}>
            {l.url ? (
              <a
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-emerald-700 underline-offset-2 hover:underline"
              >
                {l.invoiceNo}
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            ) : (
              <span className="whitespace-nowrap font-mono text-slate-700">{l.invoiceNo}</span>
            )}
          </li>
        ))}
      </ul>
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

function describeSearch(mode: string, from: string, to: string): string {
  if (mode === "day") return `${formatDate(from)} 하루`;
  if (mode === "recent_month") return `최근 1개월 (${formatDate(from)} ~ ${formatDate(to)})`;
  if (!from && !to) return "전체 기간";
  return `${from ? formatDate(from) : "처음"} ~ ${to ? formatDate(to) : "오늘"}`;
}

export default function ShipmentList({ items, loading, error, fetchedAt, onReload, emptyMessage }: Props) {
  // draft: 입력 중인 조건 / applied: '조회'로 적용된 조건
  const [draft, setDraft] = useState<ShipmentSearch>(EMPTY_SEARCH);
  const [applied, setApplied] = useState<ShipmentSearch>(EMPTY_SEARCH);
  const [status, setStatus] = useState<ShipmentStatusFilter>("all");
  const [visible, setVisible] = useState(PAGE_SIZE);

  const today = todayKstIso();
  const latest = useMemo(() => latestOrderDate(items), [items]);
  const resolved = useMemo(() => resolveSearch(applied, items, today), [applied, items, today]);
  const searched = useMemo(() => filterShipments(items, resolved.filter), [items, resolved]);
  const filtered = useMemo(() => selectShipmentView(items, resolved, status), [items, resolved, status]);
  const shownGroups = useMemo(() => groupByOrderSheet(filtered.slice(0, visible)), [filtered, visible]);
  const allClaims = useMemo(() => selectShipmentView(items, resolved, "claim"), [items, resolved]);

  const counts = useMemo(() => {
    const c = { all: searched.length, 발송됨: 0, "송장 대기": 0, "클레임 처리 중": 0 };
    for (const i of searched) c[i.status]++;
    return c;
  }, [searched]);

  const patchDraft = (patch: Partial<ShipmentSearch>) => setDraft((d) => ({ ...d, ...patch }));

  const runSearch = (e?: FormEvent) => {
    e?.preventDefault();
    setApplied(draft);
    setVisible(PAGE_SIZE);
    onReload(); // 서버는 3분 캐시라 부담 없음, 그사이 들어온 송장 반영
  };

  const reset = () => {
    setDraft(EMPTY_SEARCH);
    setApplied(EMPTY_SEARCH);
    setStatus("all");
    setVisible(PAGE_SIZE);
  };

  const toggleRange = () => {
    patchDraft({ range: draft.range ? null : { from: addMonthsIso(today, -1), to: today } });
  };

  const nameMode = !draft.range && draft.recipient.trim() !== "";
  const isDefault =
    !applied.recipient && !applied.date && !applied.range && !applied.product && status === "all";

  const inputClass =
    "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-50 disabled:text-slate-400";

  const statusTabs: { value: ShipmentStatusFilter; label: string; count: number }[] = [
    { value: "all", label: "전체", count: counts.all },
    { value: "송장 대기", label: "송장 대기", count: counts["송장 대기"] },
    { value: "발송됨", label: "발송됨", count: counts.발송됨 },
    // 클레임 탭은 날짜 조건 없이 전체 클레임
    { value: "claim", label: "클레임 (전체 기간)", count: allClaims.length },
  ];

  return (
    <div>
      {/* 검색: '조회' 또는 Enter로만 적용 */}
      <form onSubmit={runSearch} className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <label className="flex-1 text-xs text-slate-500">
            이름
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input type="search" value={draft.recipient} placeholder="수령인 이름" enterKeyHint="search"
                onChange={(e) => patchDraft({ recipient: e.target.value })} className={`${inputClass} pl-9`} />
            </div>
          </label>
          {!draft.range && (
            <label className="text-xs text-slate-500 md:w-44">
              일자
              <input type="date" value={draft.date || latest || ""} disabled={nameMode}
                onChange={(e) => patchDraft({ date: e.target.value })} className={`${inputClass} mt-1`} />
            </label>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={loading}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-emerald-700 disabled:opacity-60 md:flex-none">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              조회
            </button>
            <button type="button" onClick={toggleRange}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm transition ${
                draft.range
                  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}>
              <CalendarRange className="h-4 w-4" />
              조회 기간 설정
            </button>
          </div>
        </div>

        {nameMode && (
          <p className="mt-2 text-xs text-slate-500">
            이름으로 찾으면 최근 1개월을 조회해요. 그 이전 건은 &apos;조회 기간 설정&apos;에서 기간을 정하세요.
          </p>
        )}

        {draft.range && (
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 md:grid-cols-3">
            <label className="text-xs text-slate-500">
              시작일
              <input type="date" value={draft.range.from} max={draft.range.to || undefined}
                onChange={(e) => patchDraft({ range: { ...draft.range!, from: e.target.value } })}
                className={`${inputClass} mt-1`} />
            </label>
            <label className="text-xs text-slate-500">
              종료일
              <input type="date" value={draft.range.to} min={draft.range.from || undefined}
                onChange={(e) => patchDraft({ range: { ...draft.range!, to: e.target.value } })}
                className={`${inputClass} mt-1`} />
            </label>
            <label className="col-span-2 text-xs text-slate-500 md:col-span-1">
              상품명 (선택)
              <input type="search" value={draft.product} placeholder="상품명"
                onChange={(e) => patchDraft({ product: e.target.value })} className={`${inputClass} mt-1`} />
            </label>
          </div>
        )}
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-2 overflow-x-auto">
          {statusTabs.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => {
                setStatus(t.value);
                setVisible(PAGE_SIZE);
              }}
              className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition ${
                status === t.value
                  ? "bg-emerald-600 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t.label} <span className="ml-0.5 opacity-80">{t.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs text-slate-500">
          <span>
            조회: {status === "claim" ? "클레임 전체 기간" : describeSearch(resolved.mode, resolved.from, resolved.to)}
            {applied.recipient.trim() && ` · '${applied.recipient.trim()}'`}
            {resolved.mode === "range" && applied.product.trim() && ` · 상품 '${applied.product.trim()}'`}
          </span>
          {fetchedAt && !loading && <span className="text-slate-400">{formatFetchedAt(fetchedAt)} 기준</span>}
          {!isDefault && (
            <button type="button" onClick={reset} className="inline-flex items-center gap-1 hover:text-slate-700">
              <X className="h-3.5 w-3.5" />
              초기화
            </button>
          )}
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
            : "조회 조건에 맞는 발주가 없어요. 일자나 기간을 바꿔 다시 조회해 보세요."}
        </div>
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-500">{filtered.length.toLocaleString()}건</p>

          {/* 폰: 발주서별 카드 */}
          <div className="space-y-4 md:hidden">
            {shownGroups.map((g, gi) => (
              <section key={`${g.key}-${gi}`}>
                <h3 className="mb-1.5 flex items-baseline gap-2 px-1 text-sm font-semibold text-slate-800">
                  {g.title}
                  <span className="text-xs font-normal text-slate-400">{g.items.length}건</span>
                </h3>
                <ul className="space-y-2">
                  {g.items.map((it, i) => (
                    <li key={i} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        <StatusBadge item={it} />
                        <ClaimBadge item={it} />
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
              </section>
            ))}
          </div>

          {/* PC: 표, 발주서마다 제목줄 */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">상품</th>
                  <th className="px-4 py-3 text-right">수량</th>
                  <th className="px-4 py-3">수령인</th>
                  <th className="px-4 py-3">상태</th>
                  <th className="px-4 py-3">택배사</th>
                  <th className="px-4 py-3">송장번호</th>
                </tr>
              </thead>
              {shownGroups.map((g, gi) => (
                <tbody key={`${g.key}-${gi}`} className="divide-y divide-slate-100 border-b border-slate-200">
                  <tr className="bg-slate-50/70">
                    <th colSpan={6} className="px-4 py-2 text-left text-sm font-semibold text-slate-800">
                      {g.title}
                      <span className="ml-2 text-xs font-normal text-slate-400">{g.items.length}건</span>
                    </th>
                  </tr>
                  {g.items.map((it, i) => (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-900">{it.productName}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{it.quantity ?? "-"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{it.recipientName || "-"}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <StatusBadge item={it} />
                          <ClaimBadge item={it} />
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{it.courierLabel || "-"}</td>
                      <td className="whitespace-nowrap px-4 py-3"><InvoiceCell item={it} /></td>
                    </tr>
                  ))}
                </tbody>
              ))}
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
