import { useEffect, useState } from "react";

type Resources = {
  scope: "host";
  cpu_percent: number | null;
  memory_total: number;
  memory_used: number;
  swap_total: number;
  swap_used: number;
  disk_total: number;
  disk_free: number;
};

const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const percent = (used: number, total: number) => total > 0 ? Math.round(used / total * 100) : 0;

function Meter({ label, value, detail }: { label: string; value: number | null; detail: string }) {
  return <div>
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <span dir="ltr" className="font-semibold tabular-nums">{value === null ? "—" : `${value}%`}</span>
    </div>
    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100" role="meter"
      aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      <div className={`h-full rounded-full transition-[width] duration-500 ${value !== null && value >= 85 ? "bg-rose-500" : "bg-blue-500"}`}
        style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }} />
    </div>
    <p dir="ltr" className="mt-1 text-xs text-slate-500 text-right">{detail}</p>
  </div>;
}

export default function SystemResources() {
  const [resources, setResources] = useState<Resources | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number;
    async function refresh() {
      if (!document.hidden) {
        try {
          const response = await fetch("/benchmark/resources", { signal: AbortSignal.timeout(3000) });
          if (!response.ok) throw new Error("Resource request failed");
          const data = await response.json() as Resources;
          if (!cancelled) { setResources(data); setError(false); }
        } catch {
          if (!cancelled) { setResources(null); setError(true); }
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void refresh(), 1000);
    }
    void refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  return <aside dir="rtl" aria-label="משאבי מערכת"
    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <h2 className="font-semibold">משאבי מערכת</h2>
    <p className="mt-1 text-xs text-slate-500">מדדי השרת כולו</p>
    {error && <p role="status" className="mt-3 text-sm text-rose-700">המדדים אינם זמינים כרגע</p>}
    {!resources && !error && <p className="mt-3 text-sm text-slate-500">טוען מדדים…</p>}
    {resources && <div className="mt-4 space-y-4">
      <Meter label="CPU" value={resources.cpu_percent === null ? null : Math.round(resources.cpu_percent)}
        detail={resources.cpu_percent === null ? "מחשב ניצולת…" : "ניצולת השרת"} />
      <Meter label="RAM" value={percent(resources.memory_used, resources.memory_total)}
        detail={`${gib(resources.memory_used)} / ${gib(resources.memory_total)}`} />
      <Meter label="Swap" value={resources.swap_total ? percent(resources.swap_used, resources.swap_total) : null}
        detail={resources.swap_total ? `${gib(resources.swap_used)} / ${gib(resources.swap_total)}` : "לא מוגדר"} />
      <Meter label="דיסק הפרויקט" value={percent(resources.disk_total - resources.disk_free, resources.disk_total)}
        detail={`${gib(resources.disk_free)} פנויים`} />
    </div>}
  </aside>;
}
