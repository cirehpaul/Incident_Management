'use client';

import { ArrowRightLeft } from 'lucide-react';
import type { Ref } from 'react';
import type { RequestKind } from '@/types/incident';

export function RequestKindSwitch({ kind, onSwitch, buttonRef, disabled }: {
  kind: RequestKind;
  onSwitch: (kind: RequestKind) => void;
  buttonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
}) {
  const next = kind === 'ir' ? 'sr' : 'ir';
  return (
    <button ref={buttonRef} type="button" className="analytics-filter-toggle analytics-dashboard-switch"
      disabled={disabled} onClick={() => onSwitch(next)}>
      <ArrowRightLeft size={15} aria-hidden="true" />
      {next === 'sr' ? 'Switch to SR' : 'Switch to IR'}
    </button>
  );
}
