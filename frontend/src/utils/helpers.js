import jsQR from 'jsqr';

export function formatINR(num) {
  return '₹ ' + Number(num || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatWeightKg(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return '';
  return /\bkg\b/i.test(trimmed) ? trimmed : `${trimmed} kg`;
}

export function splitConversationStages(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  return {
    preToken: list.filter((m) => m?.stage !== 'post_token'),
    postToken: list.filter((m) => m?.stage === 'post_token'),
  };
}

export function parseChargeAmount(charges, weightKg = '') {
  const raw = String(charges || '').trim();
  if (!raw || /delhi\s*=|\/|\bor\b/i.test(raw)) return null;
  const cleaned = raw.replace(/,/g, '');
  const matches = cleaned.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length !== 1) return null;
  const val = Number(matches[0]);
  if (!Number.isFinite(val) || val <= 0) return null;
  if (/per\s*(?:kg|kilogram)/i.test(raw)) {
    const wMatches = String(weightKg || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    if (!wMatches) return null;
    const wVal = Number(wMatches[0]);
    return Number.isFinite(wVal) && wVal > 0 ? Number((val * wVal).toFixed(2)) : null;
  }
  if (/per\s*(?:unit|gram)/i.test(raw)) return null;
  return Number(val.toFixed(2));
}

/**
 * Combine an order's base amount with the admin's charge.
 *
 * `deduct` flips the sign. When the client is PAYING us, the charge is added
 * on top. When we are PAYING OUT to the client -- an AED sell settled as cash
 * in an Indian city -- the city charge comes out of what they receive:
 *
 *     Net Payout = Base Receivable - City Charges
 *
 * The result is deliberately not clamped at zero. A charge larger than the
 * payout is an input mistake, and showing a negative total makes that obvious
 * instead of quietly displaying nothing owed.
 */
export function getChargesTotalBreakdown(charges, baseAmount, weightKg = '', deduct = false) {
  const realAmt = Number(baseAmount || 0);
  const extraCharge = parseChargeAmount(charges, weightKg);
  if (extraCharge === null || realAmt <= 0) return null;
  return {
    chargesAmount: extraCharge,
    realAmount: realAmt,
    deducted: Boolean(deduct),
    totalAmount: Number((deduct ? realAmt - extraCharge : realAmt + extraCharge).toFixed(2)),
  };
}

export function getSlabEffectiveRate(product, slab, isSell = false) {
  const base = isSell ? Number(product.baseSellRate) : Number(product.baseBuyRate);
  return Number((base + Number(slab.offset || 0)).toFixed(2));
}

export function format7FieldTokenText(tok) {
  if (!tok) return '';
  return `1. Denomination: ${tok.denomination || '-'}\n2. Serial: ${tok.serial || '-'}\n3. Name: ${tok.name || '-'}\n4. Mobile number: ${tok.mobile || '-'}\n5. City: ${tok.city || '-'}\n6. Amount: ${tok.amount || '-'}\n7. Remark: ${tok.remark || '-'}`;
}

export function getVerticalTokenText(ord) {
  if (!ord) return '';
  if (ord.originToken && typeof ord.originToken === 'object') {
    return format7FieldTokenText(ord.originToken);
  }
  const raw = String(ord.tokenSummary || '').trim();
  if (!raw) return '';
  if (raw.includes('\n')) return raw;
  if (raw.includes('|')) {
    const parts = raw.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 4 && /^Serial:/i.test(parts[0])) {
      const serial = parts[0].replace(/^Serial:\s*/i, '').trim() || '-';
      const denomination = parts[1] || '-';
      const holderRaw = parts[2].replace(/^Holder:\s*/i, '').trim();
      const holderMatch = holderRaw.match(/^(.*?)\s*\(([^)]*)\)$/);
      const name = holderMatch ? holderMatch[1].trim() || '-' : holderRaw || '-';
      const mobile = holderMatch ? holderMatch[2].trim() || '-' : '-';
      const city = parts[3] || '-';
      return [
        `1. Denomination: ${denomination}`,
        `2. Serial: ${serial}`,
        `3. Name: ${name}`,
        `4. Mobile number: ${mobile}`,
        `5. City: ${city}`,
      ].join('\n');
    }
    return parts.join('\n');
  }
  return raw;
}

export function copyTextToClipboard(text, label = 'Details', showToast) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast && showToast(`📋 ${label} copied to clipboard!`, 'success'),
      () => fallbackCopy(text, label, showToast)
    );
  } else {
    fallbackCopy(text, label, showToast);
  }
}

function fallbackCopy(text, label, showToast) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
    showToast && showToast(`📋 ${label} copied to clipboard!`, 'success');
  } catch {
    showToast && showToast('Unable to copy automatically. Please copy manually.', 'warning');
  }
  document.body.removeChild(textarea);
}

export function createProofCanvasBlob(title, subtitle, fileName) {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#060E1A';
    ctx.fillRect(0, 0, 720, 420);
    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = 6;
    ctx.strokeRect(18, 18, 684, 384);
    ctx.fillStyle = '#F8E39B';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('S$TT — SANWARIYA SETH TRUST TRADE', 40, 76);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(title, 40, 150);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '17px sans-serif';
    ctx.fillText(subtitle, 40, 195);
    ctx.fillStyle = '#34D399';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`FILE: ${fileName} • VERIFIED BY S$TT`, 40, 345);
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function downloadTokenOrProofImage(fileName, previewUrl, title = 'S$TT Token Proof', subtitle = 'Verified Document', showToast) {
  const link = document.createElement('a');
  link.download = fileName || 'SSTT_Token.png';
  if (previewUrl) {
    try {
      const res = await fetch(previewUrl);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      link.href = objUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      showToast && showToast(`⬇️ Downloading ${link.download}`, 'success');
      return;
    } catch {
      link.href = previewUrl;
      link.target = '_blank';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }
  }
  const blob = await createProofCanvasBlob(title, subtitle, link.download);
  if (blob) {
    const url = URL.createObjectURL(blob);
    link.href = url;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast && showToast(`⬇️ Downloaded ${link.download}`, 'success');
  }
}

export function shareTokenTextViaWhatsApp(text, label = 'Token Details', showToast) {
  const msg = `S$TT — ${label}\n${text}`;
  copyTextToClipboard(msg, label, showToast);
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

export async function shareTokenOrProofViaWhatsApp(title, subtitle, fileName, previewUrl, showToast, location = '') {
  const lines = [`S$TT — ${title}`, subtitle];
  if (location && String(location).trim()) {
    lines.push(`Location: ${String(location).trim()}`);
  }
  lines.push(`File: ${fileName}`);
  const shareText = lines.join('\n');
  try {
    let blob = null;
    if (previewUrl) {
      const res = await fetch(previewUrl);
      blob = await res.blob();
    } else {
      blob = await createProofCanvasBlob(title, subtitle, fileName || 'SSTT_Token.png');
    }
    if (blob && navigator.canShare && navigator.share) {
      const file = new File([blob], fileName || 'SSTT_Token.png', { type: blob.type || 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ title, text: shareText, files: [file] });
        showToast && showToast('📲 Shared image via WhatsApp!', 'success');
        return;
      }
    }
  } catch {
    // Fallback below
  }
  copyTextToClipboard(shareText, title, showToast);
  window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, '_blank', 'noopener,noreferrer');
}

export async function shareScannerAndWalletViaWhatsApp({
  fileName = 'usdt_qr_scanner.png',
  previewUrl = '',
  walletAddress = '',
  showToast,
}) {
  const cleanAddr = String(walletAddress || '').trim();
  if (cleanAddr && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(cleanAddr).catch(() => {});
  }

  let blob = null;
  try {
    if (previewUrl) {
      const res = await fetch(previewUrl);
      blob = await res.blob();
    }
    if (blob && navigator.canShare && navigator.share) {
      const file = new File([blob], fileName || 'usdt_qr_scanner.png', {
        type: blob.type || 'image/png',
      });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          ...(cleanAddr ? { text: cleanAddr } : {}),
        });
        showToast && showToast('📲 Shared scanner image & raw wallet address!', 'success');
        return;
      }
    }
  } catch {
    // Fallback below for browsers without file Web Share support
  }

  if (previewUrl) {
    await downloadTokenOrProofImage(fileName || 'usdt_qr_scanner.png', previewUrl, 'USDT QR Scanner', cleanAddr, null);
  }
  if (cleanAddr) {
    copyTextToClipboard(cleanAddr, 'Wallet Address', showToast);
    window.open(`https://wa.me/?text=${encodeURIComponent(cleanAddr)}`, '_blank', 'noopener,noreferrer');
  } else {
    showToast && showToast('⬇️ Scanner image downloaded for WhatsApp.', 'info');
  }
}

export function decodeQrFromFile(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let decoded = '';
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code && code.data) {
            decoded = code.data.trim();
          }
        } catch {
          decoded = '';
        }
        const normalized = decoded.includes(':') ? decoded.split(':').pop().split('?')[0].trim() : decoded;
        resolve(normalized);
      };
      img.onerror = () => resolve('');
      img.src = ev.target.result;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

/**
 * Shrink a photo before it is uploaded.
 *
 * A token or receipt photographed on a phone arrives at 3-8 MB, and every
 * one of those megabytes is time the admin spends watching a spinner. A
 * token image only has to be legible, so it is capped on the long edge and
 * re-encoded as JPEG, which typically leaves a tenth of the bytes.
 *
 * Nothing here is allowed to lose the upload: if the browser cannot decode
 * the file, or the result is not actually smaller, the original is returned
 * unchanged.
 */
export async function shrinkImageForUpload(file, maxEdge = 1600, quality = 0.82) {
  if (!file || !file.type?.startsWith('image/')) return file;
  // A small file is already cheap to send, and re-encoding it could make it
  // bigger as well as softer.
  if (file.size <= 400 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    const base = (file.name || 'image').replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    // Decoding failed (an exotic format, or a browser without
    // createImageBitmap). Send what the admin chose.
    return file;
  }
}
