import React from 'react';
import ssttLogo from '../assets/sstt-logo.jpg';

export function BrandLogo({ compact = false }) {
  return (
    <img
      src={ssttLogo}
      alt="S$TT — Sanwariya Seth Trade Trust"
      className={
        compact
          ? 'h-9 w-auto rounded-xl border border-gold-500/40 object-contain'
          : 'h-14 w-auto rounded-xl border border-gold-500/40 object-contain'
      }
    />
  );
}
