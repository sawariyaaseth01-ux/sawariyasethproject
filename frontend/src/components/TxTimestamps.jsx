import React from 'react';

/**
 * When a transaction moved, not just that it did.
 *
 * Four moments, in order, and only the ones that happened: an order still
 * in Pending has no completion time, and a row created before these were
 * recorded has none at all. Printing a blank or a guess in their place
 * would be worse than leaving the line out, so an empty set renders
 * nothing.
 */
export function TxTimestamps({ item, dark = false, className = '' }) {
  if (!item) return null;
  const stamps = [
    ['Requested', item.createdAtFull],
    ['Moved', item.movedAt],
    ['Token', item.tokenUploadedAt],
    ['Completed', item.completedAt],
  ].filter(([, v]) => Boolean(v));
  if (stamps.length === 0) return null;
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-snug ${
        dark ? 'text-slate-300' : 'text-slate-600'
      } ${className}`}
    >
      <span aria-hidden="true">🕐</span>
      {stamps.map(([label, value], i) => (
        <span key={label} className="whitespace-nowrap">
          {i > 0 && <span className="mr-2 opacity-50">•</span>}
          <span className="font-semibold">{label}:</span> {value}
        </span>
      ))}
    </div>
  );
}
