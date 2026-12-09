"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Loader2, PackageX, RefreshCw } from "lucide-react";
import AdminNav from "@/components/AdminNav";
import { getMissingInvoices, type MissingInvoicesResponse } from "@/lib/api/admin-sheets";
import {
  buildDateRequestText,
  buildMakerRequestText,
  CHECK_LABELS,
  summarizeDays,
  type MakerDateGroup,
  type MakerMissingGroup,
} from "@/lib/missing-invoices";

/**
 * 운영진 송장 누락 발주서: 클레임 제외, '종합' U도 업체 탭도 송장이 없는 행.
 * 업체별 → 발주일별 '누락 / 그날 그 업체 전체' (전체·일부 누락), 펼치면 셀러 발주서별.
 * 업체 탭에만 송장이 있는 행은 '보정 대기'로 따로 센다.
 * 요청 복사(날짜별·업체 전체): 전체 누락 날짜는 한 줄, 일부 누락은 발주일·상품명·수량·수령인 이름만 (발주서명·쇼핑몰명·주소·전화 없음, 수령인은 원래 이름 그대로).
 */

const MIN_DAYS_OPTIONS = [
  { value: 0, label: "전체" },
  { value: 2, label: "2일 이상" },
  { value: 3, label: "3일 이상" },
  { value: 8, label: "8일 이상" },
];

function shortDate(v: string) {
  const m = v.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : v;
}

function daysTone(days: number | null) {
  if (days === null) return "text-slate-500";
  if (days >= 8) return "font-medium text-red-600";
  if (days >= 3) return "text-amber-700";
  return "text-slate-600";
}

/** 클립보드 복사 버튼 (복사됨 표시 2초) */
function CopyButton({ text, label, small = false }: { text: () => string; label: string; small?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 ${
        small ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-sm"
      }`}
    >
      {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
      {copied ? "복사됨" : label}
    </button>
  );
}

/** 한 줄 = 업체 + 발주일. 펼치면 셀러 발주서별 상품·수량·수령인 */
function DateRow({ day }: { day: MakerDateGroup }) {
  return (
    <li className="px-4 py-2.5">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm marker:text-slate-400">
          <span className="w-12 font-medium text-slate-800">{shortDate(day.orderDate)}</span>
          {day.allMissing ? (
            <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
              전체 누락
            </span>
          ) : (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
              일부 누락
            </span>
          )}
          <span className="tabular-nums text-slate-700">
            누락 <b>{day.missingCount}</b> / 전체 {day.totalCount}건
          </span>
          <span className="text-xs text-slate-400">셀러 발주서 {day.sheets.length}개</span>
          <span className={`tabular-nums ${daysTone(day.elapsedDays)}`}>
            {day.elapsedDays === null ? "" : `${day.elapsedDays}일 경과`}
          </span>
          <span className="ml-auto" onClick={(e) => e.preventDefault()}>
            <CopyButton small label="이 날짜 요청 복사" text={() => buildDateRequestText(day)} />
          </span>
        </summary>
        <div className="mt-2 space-y-2 border-l-2 border-slate-100 pl-4">
          {day.sheets.map((s) => (
            <div key={s.key}>
              <p className="text-xs font-medium text-slate-700">
                {s.sheetTitle} <span className="font-normal text-slate-400">· {s.seller} · {s.count}건</span>
              </p>
              <ul className="mt-0.5 space-y-0.5 text-xs text-slate-500">
                {s.rows.map((r) => (
                  <li key={r.sourceRow}>
                    {r.productName}
                    {r.quantity !== null && ` × ${r.quantity}`} · {r.recipientName || "-"}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </li>
  );
}

function MakerSection({ group, days }: { group: MakerMissingGroup; days: MakerDateGroup[] }) {
  const count = days.reduce((n, d) => n + d.missingCount, 0);
  const summary = summarizeDays(days);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
        <h3 className="text-base font-semibold text-slate-900">{group.maker}</h3>
        <span className="text-sm text-slate-600">
          누락 <b className="tabular-nums">{count}</b>건 · 전체 누락 {summary.allMissingDays}일 · 일부 누락{" "}
          {summary.partialMissingDays}일
        </span>
        {group.pendingFixCount > 0 && (
          <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs text-blue-700">
            보정 대기 {group.pendingFixCount}건
          </span>
        )}
        {count > 0 && (
          <span className="ml-auto">
            <CopyButton label="업체 전체 요청 복사" text={() => buildMakerRequestText(group.maker, days)} />
          </span>
        )}
      </div>
      {days.length > 0 ? (
        <ul className="divide-y divide-slate-100">
          {days.map((d) => (
            <DateRow key={d.key} day={d} />
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-slate-500">조건에 맞는 누락 없음</p>
      )}
    </section>
  );
}

export default function MissingInvoicesPage() {
  const [data, setData] = useState<MissingInvoicesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [minDays, setMinDays] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getMissingInvoices());
    } catch (e) {
      setError(e instanceof Error ? e.message : "송장 누락 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const keep = useCallback(
    (s: { elapsedDays: number | null }) => (s.elapsedDays ?? Infinity) >= minDays,
    [minDays]
  );
  const makers = useMemo(
    () =>
      (data?.makers ?? [])
        .map((g) => ({ group: g, days: g.days.filter(keep) }))
        .filter((m) => m.days.length > 0 || (minDays === 0 && m.group.pendingFixCount > 0)),
    [data, keep, minDays]
  );
  const visibleMissing = makers.reduce((n, m) => n + m.days.reduce((k, d) => k + d.missingCount, 0), 0);
  const checks = useMemo(() => (data?.checks ?? []).filter(keep), [data, keep]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/30 to-slate-100">
      <AdminNav />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
              <PackageX className="h-6 w-6 text-blue-600" />
              송장 누락 발주서
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              클레임 제외. &apos;종합&apos; 송장번호(U)에도 업체 탭에도 송장이 없는 행을 업체·발주서별로 모았습니다.
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <select
              value={minDays}
              onChange={(e) => setMinDays(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              {MIN_DAYS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>경과 {o.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              새로고침
            </button>
          </div>
        </div>

        {data && !data.makerTabsUsed && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            업체 탭을 읽지 못해 &apos;종합&apos;만으로 셌습니다. 보정 대기 건이 누락으로 잡히고 업체가 &apos;업체 탭 없음&apos;으로 보입니다.
          </div>
        )}

        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            불러오는 중…
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{error}</div>
        ) : data ? (
          <>
            <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              {[
                { label: "누락 (업체 탭에도 없음)", value: data.totals.missing, tone: "text-red-600" },
                { label: "보정 대기 (업체 탭에만 있음)", value: data.totals.pendingFix, tone: "text-blue-700" },
                { label: CHECK_LABELS.duplicate, value: data.totals.checkDuplicate, tone: "text-amber-700" },
                { label: CHECK_LABELS.duplicate_jonghap, value: data.totals.checkDuplicateJonghap, tone: "text-amber-700" },
                { label: CHECK_LABELS.multiple, value: data.totals.checkMultiple, tone: "text-amber-700" },
                { label: CHECK_LABELS.malformed, value: data.totals.checkMalformed, tone: "text-amber-700" },
              ].map((c) => (
                <div key={c.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs text-slate-500">{c.label}</p>
                  <p className={`mt-1 text-2xl font-bold tabular-nums ${c.tone}`}>{c.value.toLocaleString()}</p>
                </div>
              ))}
            </div>

            <p className="mb-2 text-sm text-slate-500">
              {minDays > 0 ? `경과 ${minDays}일 이상 ` : ""}누락 {visibleMissing.toLocaleString()}건
            </p>
            <div className="space-y-4">
              {makers.map(({ group, days }) => (
                <MakerSection key={group.maker} group={group} days={days} />
              ))}
              {makers.length === 0 && (
                <p className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  조건에 맞는 누락 발주서가 없습니다.
                </p>
              )}
            </div>

            <h3 className="mb-2 mt-8 text-lg font-semibold text-slate-900">확인 필요</h3>
            <p className="mb-2 text-sm text-slate-500">
              번호 중복·종합 번호 중복: 같은 송장번호가 다른 셀러 주문, 또는 같은 셀러의 다른 수령인 주문에도 걸려 있어
              셀러 화면에는 &apos;송장 대기&apos;로 보입니다 (같은 수령인 합포장은 허용).
              번호 여러 개: 송장 칸 하나에 번호가 둘 이상입니다(조회 링크는 첫 번호).
              송장 칸 이상: &apos;종합&apos; 송장 칸 값이 송장번호 모양이 아니라(칸 밀림 등) 쓰지 않았습니다.
            </p>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2">구분</th>
                    <th className="px-4 py-2">업체</th>
                    <th className="px-4 py-2">발주일</th>
                    <th className="px-4 py-2">발주서</th>
                    <th className="px-4 py-2">셀러</th>
                    <th className="px-4 py-2 text-right">건수</th>
                    <th className="px-4 py-2 text-right">경과</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {checks.map((c) => (
                    <tr key={`${c.kind}-${c.maker}-${c.key}`}>
                      <td className="whitespace-nowrap px-4 py-2">
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
                          {CHECK_LABELS[c.kind]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-700">{c.maker}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-600">{shortDate(c.orderDate)}</td>
                      <td className="px-4 py-2 text-slate-800">{c.sheetTitle}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-600">{c.seller}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{c.count}</td>
                      <td className={`whitespace-nowrap px-4 py-2 text-right tabular-nums ${daysTone(c.elapsedDays)}`}>
                        {c.elapsedDays === null ? "-" : `${c.elapsedDays}일`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {checks.length === 0 && <p className="p-6 text-center text-sm text-slate-500">확인 필요 건 없음</p>}
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
