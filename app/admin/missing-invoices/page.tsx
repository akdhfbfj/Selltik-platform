"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Check, Copy, History, Loader2, PackageX, RefreshCw, Search } from "lucide-react";
import AdminNav from "@/components/AdminNav";
import BackupNotice from "@/components/BackupNotice";
import { getMissingInvoices, type MissingInvoicesResponse } from "@/lib/api/admin-sheets";
import {
  buildDateRequestText,
  buildMakerRequestText,
  buildRangeView,
  CHECK_LABELS,
  missingBadge,
  resolveMissingQuery,
  splitMissingViews,
  summarizeDays,
  type MakerDateGroup,
  type MakerMissingGroup,
  type MissingQuery,
  type RangeView,
  type RecentDateRow,
} from "@/lib/missing-invoices";

/**
 * 운영진 송장 누락: 클레임 제외, '종합' U도 업체 탭도 송장이 없는 행.
 * 기본 보기: 최근 7일(어제까지, 오늘 발주분 제외) 날짜 중심 — 한 줄 = 발주일 + 업체, 최신 날짜가 위.
 *   그날 그 업체 전부 누락이면 '파일 누락', 일부면 '일부 누락'. 펼치면 셀러 발주서별.
 * '날짜 선택'(하루)·'기간 설정'(시작~종료): 조회 버튼·Enter를 눌러야 반영, 같은 날짜 중심 형식.
 *   오늘을 포함하면 '오늘 발주분은 아직 회신 전일 수 있음' 안내만.
 * '지난 미처리 N건': 7일보다 오래된 건을 업체별로 (이전 화면).
 * 요청 복사: 파일 누락 날짜는 한 줄, 일부 누락은 발주일·상품명·수량·수령인 이름만
 *   (발주서명·쇼핑몰명·주소·전화 없음, 수령인은 원래 이름 그대로).
 */

const RECENT_DAYS = 7;

const MIN_DAYS_OPTIONS = [
  { value: 0, label: "전체" },
  { value: 8, label: "8일 이상" },
  { value: 15, label: "15일 이상" },
  { value: 30, label: "30일 이상" },
];

function shortDate(v: string) {
  const m = v.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : v;
}

function periodLabel(from: string, to: string) {
  return from === to ? shortDate(from) : `${shortDate(from)}~${shortDate(to)}`;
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
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 ${
        small ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-sm"
      }`}
    >
      {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
      {copied ? "복사됨" : label}
    </button>
  );
}

function MissingBadge({ day }: { day: MakerDateGroup }) {
  const label = missingBadge(day);
  return (
    <span
      className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${
        label === "파일 누락" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"
      }`}
    >
      {label}
    </span>
  );
}

/** 펼친 내용: 셀러 발주서별 상품·수량·수령인 (화면에는 발주서명·셀러명 그대로) */
function DayDetail({ day }: { day: MakerDateGroup }) {
  return (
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
  );
}

/** 기본 보기 한 줄 = 발주일 + 업체 */
function RecentRow({ row }: { row: RecentDateRow }) {
  const { day } = row;
  return (
    <li className="px-4 py-2.5">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm marker:text-slate-400">
          <span className="w-12 font-medium text-slate-800">{shortDate(day.orderDate)}</span>
          <span className="min-w-24 font-medium text-slate-900">{row.maker}</span>
          <MissingBadge day={day} />
          <span className="tabular-nums text-slate-700">
            누락 <b>{day.missingCount}</b> / 전체 {day.totalCount}
          </span>
          {row.pendingFixCount > 0 && (
            <span className="whitespace-nowrap rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs text-blue-700">
              보정 대기 {row.pendingFixCount}
            </span>
          )}
          <span className="ml-auto" onClick={(e) => e.preventDefault()}>
            <CopyButton small label="요청 복사" text={() => buildDateRequestText(day)} />
          </span>
        </summary>
        <DayDetail day={day} />
      </details>
    </li>
  );
}

/** 지난 미처리: 업체 안 한 줄 = 발주일 */
function DateRow({ day }: { day: MakerDateGroup }) {
  return (
    <li className="px-4 py-2.5">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm marker:text-slate-400">
          <span className="w-12 font-medium text-slate-800">{shortDate(day.orderDate)}</span>
          <MissingBadge day={day} />
          <span className="tabular-nums text-slate-700">
            누락 <b>{day.missingCount}</b> / 전체 {day.totalCount}
          </span>
          <span className="text-xs text-slate-400">셀러 발주서 {day.sheets.length}개</span>
          <span className={`tabular-nums ${daysTone(day.elapsedDays)}`}>
            {day.elapsedDays === null ? "" : `${day.elapsedDays}일 경과`}
          </span>
          <span className="ml-auto" onClick={(e) => e.preventDefault()}>
            <CopyButton small label="이 날짜 요청 복사" text={() => buildDateRequestText(day)} />
          </span>
        </summary>
        <DayDetail day={day} />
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
          누락 <b className="tabular-nums">{count}</b>건 · 파일 누락 {summary.allMissingDays}일 · 일부 누락{" "}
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

function SummaryCards({ cards }: { cards: { label: string; value: number; tone: string }[] }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
      {cards.map((c) => (
        <div key={c.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs text-slate-500">{c.label}</p>
          <p className={`mt-1 text-2xl font-bold tabular-nums ${c.tone}`}>{c.value.toLocaleString()}</p>
        </div>
      ))}
    </div>
  );
}

export default function MissingInvoicesPage() {
  const [data, setData] = useState<MissingInvoicesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** false: 기본 보기(최근 7일) / true: 지난 미처리 */
  const [showOlder, setShowOlder] = useState(false);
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

  const views = useMemo(() => (data ? splitMissingViews(data, data.today, RECENT_DAYS) : null), [data]);

  // 조회 조건: 고르는 값(draft)과 조회 버튼·Enter로 반영된 값(applied)을 나눈다 (자동 조회 없음)
  const [draftMode, setDraftMode] = useState<"day" | "range">("day");
  const [draftDate, setDraftDate] = useState("");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [applied, setApplied] = useState<MissingQuery>({ mode: "recent" });
  const [queryError, setQueryError] = useState("");

  const resolved = useMemo(
    () => (data ? resolveMissingQuery(applied, data.today, RECENT_DAYS) : null),
    [data, applied]
  );
  /** 화면에 보여 줄 기간 보기: 최근 7일이면 기본 보기, 아니면 조회한 기간 */
  const rangeView: RangeView | null = useMemo(() => {
    if (!data || !views) return null;
    if (applied.mode === "recent" || !resolved?.ok) return views;
    return buildRangeView(data, resolved.from, resolved.to);
  }, [data, views, applied, resolved]);
  const isRecent = applied.mode === "recent";

  const submitQuery = (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const q: MissingQuery =
      draftMode === "day" ? { mode: "day", date: draftDate } : { mode: "range", from: draftFrom, to: draftTo };
    const r = resolveMissingQuery(q, data.today, RECENT_DAYS);
    if (!r.ok) {
      setQueryError(r.error);
      return;
    }
    setQueryError("");
    setApplied(q);
  };

  const backToRecent = () => {
    setApplied({ mode: "recent" });
    setQueryError("");
  };

  const keep = useCallback(
    (s: { elapsedDays: number | null }) => (s.elapsedDays ?? Infinity) >= minDays,
    [minDays]
  );
  const olderMakers = useMemo(
    () =>
      (views?.older ?? [])
        .map((g) => ({ group: g, days: g.days.filter(keep) }))
        .filter((m) => m.days.length > 0 || (minDays === 0 && m.group.pendingFixCount > 0)),
    [views, keep, minDays]
  );
  const olderVisible = olderMakers.reduce((n, m) => n + m.days.reduce((k, d) => k + d.missingCount, 0), 0);
  const olderSummary = useMemo(
    () => summarizeDays((views?.older ?? []).flatMap((g) => g.days)),
    [views]
  );

  const checkCards = data
    ? [
        { label: CHECK_LABELS.duplicate, value: data.totals.checkDuplicate, tone: "text-amber-700" },
        { label: CHECK_LABELS.duplicate_jonghap, value: data.totals.checkDuplicateJonghap, tone: "text-amber-700" },
        { label: CHECK_LABELS.multiple, value: data.totals.checkMultiple, tone: "text-amber-700" },
        { label: CHECK_LABELS.malformed, value: data.totals.checkMalformed, tone: "text-amber-700" },
      ]
    : [];

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/30 to-slate-100">
      <AdminNav />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
              <PackageX className="h-6 w-6 text-blue-600" />
              {showOlder ? "지난 미처리 송장 누락" : "송장 누락"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              클레임 제외. &apos;종합&apos; 송장번호(U)에도 업체 탭에도 송장이 없는 행.{" "}
              {views &&
                rangeView &&
                (showOlder
                  ? `${shortDate(views.window.from)} 이전 발주분을 업체별로 모았습니다.`
                  : isRecent
                    ? `최근 ${RECENT_DAYS}일(${shortDate(views.window.from)}~${shortDate(views.window.to)}) 발주분, 오늘 발주분은 제외합니다.`
                    : `조회 기간 ${periodLabel(rangeView.window.from, rangeView.window.to)} 발주분.`)}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {showOlder ? (
              <>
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
                  onClick={() => setShowOlder(false)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                >
                  <ArrowLeft className="h-4 w-4" />
                  최근 {RECENT_DAYS}일 보기
                </button>
              </>
            ) : (
              views && (
                <button
                  type="button"
                  onClick={() => setShowOlder(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                >
                  <History className="h-4 w-4" />
                  지난 미처리 {views.olderMissing.toLocaleString()}건
                </button>
              )
            )}
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              새로고침
            </button>
          </div>
        </div>

        <BackupNotice show={!!data?.backupIncomplete && !loading} />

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
        ) : data && views ? (
          <>
            {showOlder ? (
              <>
                <SummaryCards
                  cards={[
                    { label: "지난 미처리 누락", value: views.olderMissing, tone: "text-red-600" },
                    { label: "파일 누락 (업체·날짜)", value: olderSummary.allMissingDays, tone: "text-red-600" },
                    { label: "일부 누락 (업체·날짜)", value: olderSummary.partialMissingDays, tone: "text-amber-700" },
                    {
                      label: "보정 대기 (업체 탭에만 있음)",
                      value: views.older.reduce((n, g) => n + g.pendingFixCount, 0),
                      tone: "text-blue-700",
                    },
                    ...checkCards,
                  ]}
                />
                <p className="mb-2 text-sm text-slate-500">
                  {minDays > 0 ? `경과 ${minDays}일 이상 ` : ""}누락 {olderVisible.toLocaleString()}건
                </p>
                <div className="space-y-4">
                  {olderMakers.map(({ group, days }) => (
                    <MakerSection key={group.maker} group={group} days={days} />
                  ))}
                  {olderMakers.length === 0 && (
                    <p className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                      조건에 맞는 지난 미처리 누락이 없습니다.
                    </p>
                  )}
                </div>
              </>
            ) : rangeView ? (
              <>
                <form
                  onSubmit={submitQuery}
                  className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"
                >
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label="조회 방식">
                    {(
                      [
                        { value: "day", label: "날짜 선택" },
                        { value: "range", label: "기간 설정" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => setDraftMode(m.value)}
                        aria-pressed={draftMode === m.value}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${
                          draftMode === m.value ? "bg-blue-600 font-medium text-white" : "text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  {draftMode === "day" ? (
                    <input
                      type="date"
                      aria-label="발주일"
                      value={draftDate}
                      onChange={(e) => setDraftDate(e.target.value)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                    />
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <input
                        type="date"
                        aria-label="시작일"
                        value={draftFrom}
                        onChange={(e) => setDraftFrom(e.target.value)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                      />
                      <span className="text-slate-400">~</span>
                      <input
                        type="date"
                        aria-label="종료일"
                        value={draftTo}
                        onChange={(e) => setDraftTo(e.target.value)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                      />
                    </span>
                  )}
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                  >
                    <Search className="h-4 w-4" />
                    조회
                  </button>
                  {!isRecent && (
                    <button
                      type="button"
                      onClick={backToRecent}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      최근 {RECENT_DAYS}일로 돌아가기
                    </button>
                  )}
                  {queryError && <span className="text-sm text-red-600">{queryError}</span>}
                </form>

                {resolved?.ok && resolved.includesToday && (
                  <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                    오늘 발주분은 아직 회신 전일 수 있음
                  </div>
                )}

                <SummaryCards
                  cards={[
                    {
                      label: isRecent ? `누락 (최근 ${RECENT_DAYS}일)` : "누락 (조회 기간)",
                      value: rangeView.recentTotals.missing,
                      tone: "text-red-600",
                    },
                    { label: "파일 누락 (업체·날짜)", value: rangeView.recentTotals.fileMissingRows, tone: "text-red-600" },
                    { label: "일부 누락 (업체·날짜)", value: rangeView.recentTotals.partialMissingRows, tone: "text-amber-700" },
                    {
                      label: isRecent ? `보정 대기 (최근 ${RECENT_DAYS}일)` : "보정 대기 (조회 기간)",
                      value: rangeView.recentTotals.pendingFix,
                      tone: "text-blue-700",
                    },
                    ...checkCards,
                  ]}
                />

                {rangeView.recentByMaker.length > 0 && (
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-500">업체별 요청 복사</span>
                    {rangeView.recentByMaker.map((m) => (
                      <CopyButton
                        key={m.maker}
                        small
                        label={`${m.maker} (${m.missingCount})`}
                        text={() => buildMakerRequestText(m.maker, [...m.days])}
                      />
                    ))}
                  </div>
                )}

                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  {rangeView.recent.length > 0 ? (
                    <ul className="divide-y divide-slate-100">
                      {rangeView.recent.map((r) => (
                        <RecentRow key={r.key} row={r} />
                      ))}
                    </ul>
                  ) : (
                    <p className="p-8 text-center text-sm text-slate-500">
                      {isRecent ? `최근 ${RECENT_DAYS}일` : "조회 기간"} 발주분 중 송장 누락이 없습니다.
                    </p>
                  )}
                </div>
              </>
            ) : null}

            <h3 className="mb-2 mt-8 text-lg font-semibold text-slate-900">확인 필요</h3>
            <p className="mb-2 text-sm text-slate-500">
              번호 중복·종합 번호 중복: 같은 송장번호가 다른 셀러 주문, 또는 같은 셀러의 다른 수령인 주문에도 걸려 있어
              셀러 화면에는 &apos;송장 대기&apos;로 보입니다 (같은 수령인 합포장은 허용).
              번호 여러 개: 송장 칸 하나에 번호가 둘 이상입니다(번호마다 조회 링크).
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
                  {data.checks.map((c) => (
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
              {data.checks.length === 0 && <p className="p-6 text-center text-sm text-slate-500">확인 필요 건 없음</p>}
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
