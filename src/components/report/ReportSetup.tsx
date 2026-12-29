'use client';

import { useId, type ReactNode } from 'react';
import { FileUpload } from '@/components/upload/FileUpload';
import { appPath } from '@/lib/app-path';

interface ReportSetupProps {
  children: ReactNode;
  className?: string;
  hint?: ReactNode;
  isProcessing: boolean;
  onFileSelected: (file: File) => Promise<void>;
  disabledReason?: string;
  fileLabel?: string;
  showUploadTemplate?: boolean;
}

export function ReportSetup({ children, className, hint, isProcessing, onFileSelected, disabledReason, fileLabel, showUploadTemplate }: ReportSetupProps) {
  const headingId = useId();

  return (
    <section className={className ? `report-setup ${className}` : 'report-setup'} aria-labelledby={headingId}>
      <div className="report-setup-heading">
        <h2 id={headingId}>Report setup</h2>
        {hint}
      </div>
      <div className="report-setup-fields">{children}</div>
      <FileUpload onFileSelected={onFileSelected} isProcessing={isProcessing} disabledReason={disabledReason} fileLabel={fileLabel} />
      {showUploadTemplate && (
        <a className="report-upload-template" href={appPath('/report-upload-template.csv')} download>
          Download upload template (CSV)
        </a>
      )}
    </section>
  );
}

export function ReportPeriodField({ value, onChange }: {
  value: string;
  onChange: (period: string) => void;
}) {
  const id = useId();

  return (
    <div className="report-setup-field">
      <label htmlFor={id}>Report period <span>(optional)</span></label>
      <input id={id} type="text" placeholder="e.g., September 29 - October 5, 2026"
        value={value} onChange={event => onChange(event.target.value)} />
    </div>
  );
}
