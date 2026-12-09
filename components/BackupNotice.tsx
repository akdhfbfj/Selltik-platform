import { AlertTriangle } from "lucide-react";

/** 백업 시트 일부를 못 읽었을 때 안내 (나머지는 정상 표시) */
export default function BackupNotice({ show }: { show?: boolean }) {
  if (!show) return null;
  return (
    <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
      <AlertTriangle className="h-4 w-4 shrink-0" />
      백업 일부 못 읽음 — 지난 발주 일부가 빠져 있을 수 있습니다.
    </div>
  );
}
