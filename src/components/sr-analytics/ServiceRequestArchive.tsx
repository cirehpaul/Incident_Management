'use client';

import { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { serviceRequestJson } from '@/lib/sr-analytics/client';
import { SR_ADMIN_PATH, type ServiceRequestReport } from '@/lib/sr-analytics/records';

export function ServiceRequestArchive() {
  const [open, setOpen] = useState(false);
  return (
    <details className="admin-page sr-admin-page sr-archive" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Service Request archive</summary>
      {open && <SavedRequests />}
    </details>
  );
}

function SavedRequests() {
  const [reports, setReports] = useState<ServiceRequestReport[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    serviceRequestJson<{ reports: ServiceRequestReport[] }>(SR_ADMIN_PATH, { signal: controller.signal })
      .then(({ reports }) => { if (!controller.signal.aborted) setReports(reports); })
      .catch(issue => { if (!controller.signal.aborted) setError(issue.message); });
    return () => controller.abort();
  }, [reload]);

  async function publish(id: string) {
    if (busy || confirm !== id) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { report } = await serviceRequestJson<{ report: ServiceRequestReport }>(SR_ADMIN_PATH, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      });
      setReports(current => current?.map(item => item.id === report.id ? report : item) ?? [report]);
      setConfirm(null);
      setMessage(`${report.title} is published to SR Analytics.`);
      try {
        const channel = new BroadcastChannel('smac_report_updates');
        channel.postMessage({ type: 'report_saved', reportType: 'sr', id });
        channel.close();
      } catch { }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not publish the Service Request report.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="analytics-chart-card sr-report-list" aria-label="Saved Service Request reports">
      {error && <div className="sr-filter-actions" role="alert">
        <p className="admin-error">{error}</p>
        {!reports && <button type="button" className="btn btn-secondary sr-compact-button" onClick={() => setReload(value => value + 1)}>Try again</button>}
      </div>}
      {message && <p role="status">{message}</p>}
      {!reports && !error && <p role="status">Loading saved reports…</p>}
      {reports?.length === 0 && <p>No standalone Service Request reports or transfers are saved.</p>}
      {reports && reports.length > 0 && (
        <ul>{reports.map(report => (
          <li key={report.id}>
            <div><strong>{report.title}</strong><span>{report.count.toLocaleString()} requests · {report.publishedAt ? 'Published' : 'Private'}</span></div>
            {!report.publishedAt && <button type="button" className="btn btn-secondary sr-compact-button" disabled={busy}
              onClick={() => { setError(''); setConfirm(report.id); }}><Globe size={16} aria-hidden="true" /> Publish</button>}
            {confirm === report.id && (
              <div className="sr-publish-confirm">
                <p>Publish this report to the public SR Analytics dashboard?</p>
                <div className="sr-filter-actions">
                  <button type="button" className="admin-primary" disabled={busy} onClick={() => void publish(report.id)}>Publish report</button>
                  <button type="button" className="btn btn-secondary sr-compact-button" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}</ul>
      )}
    </section>
  );
}
