import React from 'react';

/**
 * The full history of one completed order, as a timeline.
 *
 * The old history view showed only the final token photo, which did not answer
 * the questions people actually ask of a record: which token was issued, when
 * each image was uploaded, and which token the payment was made against. Every
 * step below is drawn from the order itself, so nothing is inferred.
 */

function Step({ icon, title, when, children, tone = 'slate' }) {
  const tones = {
    slate: 'border-slate-200 bg-slate-50',
    amber: 'border-amber-200 bg-amber-50',
    emerald: 'border-emerald-200 bg-emerald-50',
    sky: 'border-sky-200 bg-sky-50',
  };
  return (
    <div className={`rounded-xl border p-2.5 space-y-1 ${tones[tone] || tones.slate}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-navy-900 text-[11px] uppercase tracking-wide">
          {icon} {title}
        </div>
        {when && <span className="text-[10px] text-slate-500 font-semibold">{when}</span>}
      </div>
      {children && <div className="text-[11px] text-slate-700 space-y-0.5 leading-relaxed">{children}</div>}
    </div>
  );
}

function TokenDetails({ token }) {
  if (!token) return null;
  const rows = [
    ['Denomination', token.denomination],
    ['Serial', token.serial],
    ['Name', token.name],
    ['Mobile', token.mobile],
    ['City', token.city],
    ['Amount', token.amount],
    ['Remark', token.remark],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
  if (rows.length === 0) return null;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 font-mono text-[11px]">
      {rows.map(([label, value]) => (
        <div key={label}>
          <span className="text-slate-500">{label}:</span> <strong className="text-navy-900">{value}</strong>
        </div>
      ))}
    </div>
  );
}

function ImageLink({ label, name, url }) {
  if (!name && !url) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      <span className="text-slate-600">
        {label}: <strong className="text-navy-900 break-all">{name || 'image'}</strong>
      </span>
      {url && (
        // Opened in a new tab rather than a modal so the image can be saved or
        // zoomed with the device's own viewer, which is what people do with a
        // receipt they need to keep.
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="px-2 py-0.5 rounded-lg bg-navy-900 text-gold-300 font-bold text-[10px] shrink-0"
        >
          View Image
        </a>
      )}
    </div>
  );
}

export function TransactionLog({ order, kind = 'buy' }) {
  if (!order) return null;
  const isBuy = kind === 'buy';
  const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const conversation = order.aedConversation || order.conversation || [];

  return (
    <div className="space-y-2">
      <Step icon="🧾" title={isBuy ? 'Purchase requested' : 'Sell requested'} when={order.createdAt} tone="sky">
        <div>
          <strong>{order.productName}</strong> — {Number(order.quantity || 0).toLocaleString('en-IN')} @{' '}
          {money(order.rate)} = <strong>{money(order.totalAmount)}</strong>
        </div>
        {order.slabLabel && <div>Slab applied: {order.slabLabel}</div>}
        {order.pickupCity && <div>Pickup city: {order.pickupCity}</div>}
        {order.indiaPaymentCity && <div>Payment city in India: {order.indiaPaymentCity}</div>}
      </Step>

      {(order.charges || order.adminNote) && (
        <Step icon="💬" title="Charges & admin note" tone="amber">
          {order.charges && <div>Service charge: <strong>{order.charges}</strong></div>}
          {order.adminNote && <div>Admin note: {order.adminNote}</div>}
          {order.clientAgreed && <div className="text-emerald-700 font-bold">✔ Accepted by you</div>}
        </Step>
      )}

      {order.originToken && (
        <Step icon="🎫" title="Token issued by Admin" when={order.originToken.issuedAt} tone="amber">
          <TokenDetails token={order.originToken} />
        </Step>
      )}

      {order.paymentReceiptUploaded && (
        <Step icon="📸" title="Payment made against the token above" when={order.paymentReceiptUploadedAt}>
          <div>You uploaded proof of payment for this order.</div>
          <ImageLink
            label="Payment token image"
            name={order.paymentReceiptFileName}
            url={order.paymentReceiptPreviewUrl}
          />
        </Step>
      )}

      {order.paymentConfirmedByAdmin && (
        <Step icon="✅" title="Payment confirmed by Admin" tone="emerald">
          <div>Admin confirmed receipt of the payment above.</div>
        </Step>
      )}

      {order.scannerUploaded && (
        <Step icon="🔗" title="Wallet details submitted">
          {order.enteredWalletAddress && (
            <div className="break-all">Address: <strong className="font-mono">{order.enteredWalletAddress}</strong></div>
          )}
          <ImageLink
            label="Wallet scanner"
            name={order.scannerFileName}
            url={order.scannerPreviewUrl}
          />
        </Step>
      )}

      {order.destinationToken && (
        <Step icon="🎟️" title="Receiving token you sent to Admin" tone="amber">
          <TokenDetails token={order.destinationToken} />
        </Step>
      )}

      {(order.adminReceivedTokenPhotoName || order.adminReceivedTokenPhotoUrl) && (
        <Step icon="🖼️" title="Token image sent by Admin" tone="emerald">
          <ImageLink
            label="Admin token image"
            name={order.adminReceivedTokenPhotoName}
            url={order.adminReceivedTokenPhotoUrl}
          />
        </Step>
      )}

      {order.deliveryScreenshotUploaded && (
        <Step icon="📦" title="Delivery confirmed by Admin" tone="emerald">
          <ImageLink
            label="Delivery screenshot"
            name={order.deliveryScreenshotFileName}
            url={order.deliveryScreenshotPreviewUrl}
          />
        </Step>
      )}

      {conversation.length > 0 && (
        <Step icon="🗂️" title={`Full chat log (${conversation.length})`}>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {conversation.map((m, idx) => (
              <div key={idx} className="px-2 py-1 rounded-lg bg-white border border-slate-200">
                <strong>{m.sender || m.from || 'Admin'}:</strong> {m.text || m.message}
                {m.at && <span className="text-[10px] text-slate-400"> • {m.at}</span>}
              </div>
            ))}
          </div>
        </Step>
      )}

      <Step icon="🏁" title="Status" tone="emerald">
        <div className="font-bold text-emerald-800">{order.status}</div>
      </Step>
    </div>
  );
}
