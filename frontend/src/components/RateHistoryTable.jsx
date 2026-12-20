import React from 'react';

function RateCell({ pair, isUpdated }) {
  if (!pair || (pair.buy === null && pair.sell === null)) {
    return <td className="px-4 py-3 text-slate-400 font-mono">—</td>;
  }
  return (
    <td className={`px-4 py-3 font-mono ${isUpdated ? 'bg-amber-50/70' : ''}`}>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold text-slate-500 uppercase">BUY</span>
          <span className="font-extrabold text-navy-900">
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
          <span className="font-extrabold text-emerald-700">
            ₹{Number(pair.sell ?? 0).toFixed(2)}
          </span>
        </div>
      </div>
    </td>
  );
}

export function RateHistoryTable({ rateHistory = [] }) {
  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-navy-900 uppercase">
            📈 Rate History (Main Base Rates)
          </h2>
          <p className="text-slate-600 mt-0.5">
            Automatically recorded with Date &amp; Time whenever Admin updates main product rates (slab rates excluded).
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 font-bold text-[11px]">
          {rateHistory.length} {rateHistory.length === 1 ? 'Update' : 'Updates'} Logged
        </span>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-navy-950 text-gold-300 font-bold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Date &amp; Time</th>
                <th className="px-4 py-3">USDT</th>
                <th className="px-4 py-3">AED</th>
                <th className="px-4 py-3">POUNDS</th>
                <th className="px-4 py-3">THAI BAHT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rateHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No rate updates logged yet. New entries will appear here automatically whenever Admin updates main rates.
                  </td>
                </tr>
              ) : (
                rateHistory.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-navy-900 whitespace-nowrap">
                      {row.dateTime}
                    </td>
                    <RateCell pair={row.usdt} isUpdated={row.updatedProductId === 'usdt'} />
                    <RateCell pair={row.aed} isUpdated={row.updatedProductId === 'aed'} />
                    <RateCell pair={row.gbp} isUpdated={row.updatedProductId === 'london-thumka'} />
                    <RateCell pair={row.thb} isUpdated={row.updatedProductId === 'thai-mango'} />
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
