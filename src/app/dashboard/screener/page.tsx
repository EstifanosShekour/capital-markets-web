"use client";
import { useState } from "react";

type R = {
  symbol: string; name: string; sector: string; pctFromHigh: number; price: number;
  pe: number | null; peg: number | null; roe: number | null; de: number | null;
  opMargin: number | null; score: number;
};
const f = (x: number | null, s = "") => (x == null ? "—" : `${x}${s}`);

// The snapshot runs every weekday evening, so even a weekend gap stays under 4 days.
const STALE_DAYS = 4;
const daysOld = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

// Must stay outside Screener: defined inside, it remounts on every change and drops the drag.
function Slider({ label, value, onChange, min, max, step = 1 }: {
  label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number;
}) {
  return (
    <label className="block">
      <span className="flex justify-between text-sm"><span className="text-slate-600">{label}</span>
        <span className="font-medium">{value}</span></span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </label>
  );
}

export default function Screener() {
  const [p, setP] = useState({ drop: 20, maxPe: 40, maxPeg: 2, minRoe: 10, maxDe: 200 });
  const [rows, setRows] = useState<R[] | null>(null);
  const [meta, setMeta] = useState<{ scanned: number; dips: number; asOf: string | null } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");

  async function run() {
    setBusy(true); setErr(""); setRows(null);
    const qs = new URLSearchParams({
      drop: String(p.drop), maxPe: String(p.maxPe), maxPeg: String(p.maxPeg),
      minRoe: String(p.minRoe), maxDe: String(p.maxDe), minOpMargin: "0",
    });
    const res = await fetch(`/api/screener?${qs}`);
    setBusy(false);
    const j = await res.json();
    if (!res.ok) { setErr(j.error || "Failed"); return; }
    setRows(j.results); setMeta({ scanned: j.scanned, dips: j.dips, asOf: j.asOf });
    try { localStorage.setItem("screenerRows", JSON.stringify(j.results)); } catch {}
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Screener</h1>
      <p className="text-slate-500 mt-1">S&amp;P 500 dips that are still cheap and healthy.</p>

      <div className="grid sm:grid-cols-3 gap-4 bg-white border border-slate-200 rounded-2xl p-5 mt-5">
        <Slider label="Min % below high" value={p.drop} onChange={(v) => setP((q) => ({ ...q, drop: v }))} min={5} max={80} />
        <Slider label="Max P/E" value={p.maxPe} onChange={(v) => setP((q) => ({ ...q, maxPe: v }))} min={5} max={100} />
        <Slider label="Max PEG" value={p.maxPeg} onChange={(v) => setP((q) => ({ ...q, maxPeg: v }))} min={0.2} max={5} step={0.1} />
        <Slider label="Min ROE %" value={p.minRoe} onChange={(v) => setP((q) => ({ ...q, minRoe: v }))} min={0} max={40} />
        <Slider label="Max Debt/Equity %" value={p.maxDe} onChange={(v) => setP((q) => ({ ...q, maxDe: v }))} min={0} max={500} step={10} />
        <div className="flex items-end">
          <button onClick={run} disabled={busy}
            className="w-full rounded-lg bg-accent text-white font-semibold py-2 disabled:opacity-60">
            {busy ? "Scanning…" : "Run screener"}
          </button>
        </div>
      </div>
      {busy && <p className="text-sm text-slate-500 mt-3">Scanning the latest daily snapshot…</p>}
      {err && <p className="text-sm text-red-600 mt-3">{err}</p>}
      {meta && (
        <p className="text-sm text-slate-500 mt-3">
          Scanned {meta.scanned} tickers · {meta.dips} below your dip threshold · showing {rows?.length ?? 0} that passed all cutoffs.
          {meta.asOf && ` As of ${new Date(meta.asOf).toLocaleString()}.`}
        </p>
      )}

      {meta?.asOf && daysOld(meta.asOf) >= STALE_DAYS && (
        <p role="alert" className="text-sm rounded-lg bg-amber-100 text-amber-800 px-4 py-3 mt-3">
          This market data is {daysOld(meta.asOf)} days old. The daily snapshot job may have stopped, so
          prices and ratios below could be out of date.
        </p>
      )}

      {rows && rows.length > 0 && (
        <div className="mt-4 bg-white border border-slate-200 rounded-2xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500"><tr>
              {["Symbol","Name","% from high","P/E","PEG","ROE","D/E","Op mgn","Score"].map((h) =>
                <th key={h} className="text-left p-3 whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol} className="border-t border-slate-100">
                  <td className="p-3 font-medium">{r.symbol}</td>
                  <td className="p-3 text-slate-600 whitespace-nowrap">{r.name}</td>
                  <td className="p-3 text-neg">{r.pctFromHigh}%</td>
                  <td className="p-3">{f(r.pe)}</td>
                  <td className="p-3">{f(r.peg)}</td>
                  <td className="p-3">{f(r.roe, "%")}</td>
                  <td className="p-3">{f(r.de)}</td>
                  <td className="p-3">{f(r.opMargin, "%")}</td>
                  <td className="p-3 font-semibold">{r.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length > 0 && (
        <a href="/dashboard/analyze" className="inline-block mt-4 text-accent font-medium">Analyze these with Claude →</a>
      )}
      {rows && rows.length === 0 && <p className="text-slate-400 mt-4">Nothing passed — loosen the cutoffs.</p>}
      <p className="text-xs text-slate-400 mt-8">Not financial advice. Data refreshes once daily.</p>
    </div>
  );
}
