import React, { useMemo, useState } from 'react';
import { api } from '../api';

function RateCell({ pair, isUpdated }) {
  if (!pair || (pair.buy === null && pair.sell === null)) {
    return (
      <td className="px-4 py-3 text-slate-400 font-mono text-center border-b border-r border-slate-300 last:border-r-0">
        —
      </td>
    );
  }
  return (
    <td
      className={`px-4 py-3 font-mono border-b border-r border-slate-300 last:border-r-0 ${
        isUpdated ? 'bg-amber-50/70' : ''
      }`}
    >
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold text-slate-500 uppercase">BUY</span>
          <span className="font-extrabold text-navy-900 tabular-nums">
            ₹{Number(pair.buy ?? 0).toFixed(2)}
          </span>
          {isUpdated && (
            <span className="px-1.5 py-0.2 rounded bg-gold-300/60 text-navy-950 font-sans font-extrabold text-[9px] uppercase">
              Updated
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold text-slate-500 uppercase">SELL</span>
          <span className="font-extrabold text-emerald-700 tabular-nums">
            ₹{Number(pair.sell ?? 0).toFixed(2)}
          </span>
        </div>
      </div>
    </td>
  );
}

function HistoryRows({ rows }) {
  return (
    <table className="w-full border-collapse text-left text-xs">
      <thead className="bg-navy-950 text-gold-300 font-bold uppercase tracking-wider">
        <tr>
          <th className="px-4 py-3 border-b border-r border-navy-800">Date &amp; Time</th>
          <th className="px-4 py-3 border-b border-r border-navy-800">USDT</th>
          <th className="px-4 py-3 border-b border-r border-navy-800">AED</th>
          <th className="px-4 py-3 border-b border-r border-navy-800">POUNDS</th>
          <th className="px-4 py-3 border-b border-navy-800">THAI BAHT</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="even:bg-slate-50/50 hover:bg-slate-100/60">
            <td className="px-4 py-3 font-mono font-bold text-navy-900 whitespace-nowrap border-b border-r border-slate-300">
              {row.dateTime}
            </td>
            <RateCell pair={row.usdt} isUpdated={row.updatedProductId === 'usdt'} />
            <RateCell pair={row.aed} isUpdated={row.updatedProductId === 'aed'} />
            <RateCell pair={row.gbp} isUpdated={row.updatedProductId === 'london-thumka'} />
            <RateCell pair={row.thb} isUpdated={row.updatedProductId === 'thai-mango'} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Everything a bootstrap carries. Asking for the archive fetches up to this
// many, which at four rate updates a day is several years of history.
const FULL_ARCHIVE_LIMIT = 5000;

export function RateHistoryTable({ rateHistory = [] }) {
  // Rate history is never deleted, by design: the admin wants a year or more
  // of it to study. One flat table of that is unreadable, so each month is a
  // folder. The newest month is open and the rest are one click away.
  const [olderRows, setOlderRows] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState('');

  const rows = olderRows || rateHistory;

  const months = useMemo(() => {
    const groups = [];
    const index = new Map();
    (rows || []).forEach((row) => {
      const key = row.monthKey || 'earlier';
      if (!index.has(key)) {
        const group = { key, label: row.monthLabel || 'Earlier', rows: [] };
        index.set(key, group);
        groups.push(group);
      }
      index.get(key).rows.push(row);
    });
    return groups;
  }, [rows]);

  // Only months the reader has actually clicked are remembered here; the rest
  // follow the default, which is that the newest month is open.
  const [openMonths, setOpenMonths] = useState({});
  const isMonthOpen = (key, isNewest) =>
    Object.prototype.hasOwnProperty.call(openMonths, key) ? openMonths[key] : isNewest;
  const toggleMonth = (key, isNewest) =>
    setOpenMonths((prev) => ({ ...prev, [key]: !isMonthOpen(key, isNewest) }));

  const loadFullArchive = async () => {
    setLoadingOlder(true);
    setLoadError('');
    try {
      const res = await api.getRateHistory(FULL_ARCHIVE_LIMIT);
      setOlderRows(Array.isArray(res?.rateHistory) ? res.rateHistory : []);
    } catch (err) {
      setLoadError(err?.message || 'Could not load the older months. Please try again.');
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-navy-900 uppercase">
            📈 Rate History (Main Base Rates)
          </h2>
          <p className="text-slate-600 mt-0.5">
            Automatically recorded with Date &amp; Time whenever Admin updates main product rates (slab rates excluded).
            Filed month by month — nothing here is ever deleted.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!olderRows && (
            <button
              type="button"
              onClick={loadFullArchive}
              disabled={loadingOlder}
              className="px-3 py-1.5 rounded-xl bg-navy-800 text-gold-300 font-bold text-[11px] uppercase border border-gold-500/40 hover:bg-navy-700 disabled:opacity-50"
            >
              {loadingOlder ? 'Loading…' : '📂 Load All Past Months'}
            </button>
          )}
          <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 font-bold text-[11px]">
            {rows.length} {rows.length === 1 ? 'Update' : 'Updates'} Logged
          </span>
        </div>
      </div>

      {loadError && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-xl px-4 py-2.5 font-semibold">
          {loadError}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-300 shadow-sm px-4 py-8 text-center text-slate-400">
          No rate updates logged yet. New entries will appear here automatically whenever Admin updates main rates.
        </div>
      ) : (
        <div className="space-y-3">
          {months.map((group, groupIndex) => {
            const isNewest = groupIndex === 0;
            const open = isMonthOpen(group.key, isNewest);
            return (
              <div
                key={group.key}
                className="bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleMonth(group.key, isNewest)}
                  className="w-full flex items-center justify-between gap-2 px-4 py-3 bg-slate-50 hover:bg-slate-100 transition text-left"
                >
                  <span className="flex items-center gap-2 font-extrabold text-navy-900 uppercase text-[13px]">
                    <span>{open ? '📂' : '📁'}</span>
                    <span>{group.label}</span>
                    {isNewest && (
                      <span className="px-1.5 py-0.5 rounded bg-gold-300/70 text-navy-950 text-[9px] font-extrabold uppercase">
                        Current
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="px-2 py-0.5 rounded-full bg-navy-900 text-gold-300 text-[10px] font-bold">
                      {group.rows.length} {group.rows.length === 1 ? 'Update' : 'Updates'}
                    </span>
                    <span className="text-slate-500 font-bold">{open ? '▲' : '▼'}</span>
                  </span>
                </button>
                {open && (
                  <div className="overflow-x-auto">
                    <HistoryRows rows={group.rows} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
