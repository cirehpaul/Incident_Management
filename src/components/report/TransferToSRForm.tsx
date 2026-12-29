'use client';

import { CircleCheckBig, MoveRight } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { findReportTicket } from '@/lib/report/ticket-edits';
import type { Incident, RequestKind } from '@/types/incident';
import type { ServiceRequestReport } from '@/lib/sr-analytics/records';
import { TicketActionPreview } from './TicketActionPreview';

export type TransferToSRHandler = (ticket: Incident) => 'monthly' | 'report' | Promise<ServiceRequestReport>;

interface TransferToSRFormProps {
  incidents: Incident[];
  getTechnician: (ticket: Incident) => string;
  reportName: string;
  busy: boolean;
  onTransfer: TransferToSRHandler;
  saveInstruction: string;
  destination?: RequestKind;
}

export function TransferToSRForm({ incidents, getTechnician, reportName, busy, onTransfer, saveInstruction, destination = 'sr' }: TransferToSRFormProps) {
  const id = useId();
  const [requestId, setRequestId] = useState('');
  const [candidateId, setCandidateId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const candidate = incidents.find(ticket => ticket.requestId === candidateId);
  const destinationName = destination === 'sr' ? 'Service Requests' : 'Incident Requests';

  function validate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setCandidateId('');
    setConfirmed(false);
    setError('');
    setMessage('');
    try {
      setCandidateId(findReportTicket(incidents, requestId).requestId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not validate the Request ID.');
    }
  }

  async function transfer() {
    if (!candidate || !confirmed || busy) return;
    setError('');
    try {
      const report = await onTransfer(candidate);
      if (report === 'monthly') {
        setMessage(`${candidate.requestId} was moved to the SR view of this monthly report. ${saveInstruction}`);
      } else if (report === 'report') {
        setMessage(`${candidate.requestId} was moved to the ${destination.toUpperCase()} view of this ${reportName}. ${saveInstruction}`);
      } else {
        const location = report.publishedAt ? 'is published in SR Analytics' : 'is saved in the Service Request archive';
        setMessage(`${candidate.requestId} ${location} and was removed from this ${reportName}. ${saveInstruction}`);
      }
      setCandidateId('');
      setRequestId('');
      setConfirmed(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not transfer the ticket to ${destinationName}.`);
    }
  }

  return (
    <section className="acceptable-fr-input" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Transfer to {destinationName}</h3>
      <p>Validate a Request ID from this {reportName} to move it to {destinationName}.</p>
      <form className="acceptable-fr-form" onSubmit={validate}>
        <label htmlFor={`${id}-request`}>Request ID</label>
        <input id={`${id}-request`} value={requestId} placeholder="Enter Request ID" autoComplete="off" required disabled={busy}
          aria-describedby={error ? `${id}-error` : undefined} onChange={event => {
            setRequestId(event.target.value);
            setCandidateId('');
            setConfirmed(false);
            setError('');
            setMessage('');
          }} />
        <button type="submit" className="btn btn-secondary" disabled={busy}><CircleCheckBig size={17} aria-hidden="true" /> Validate Request ID</button>
      </form>
      {candidate && (
        <div className="acceptable-fr-confirmation">
          <TicketActionPreview ticket={candidate} technician={getTechnician(candidate)} />
          <label>
            <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
            Move this ticket to {destinationName} and recalculate this report.
          </label>
          <button type="button" className="btn report-ticket-transfer-button" disabled={!confirmed || busy} onClick={() => void transfer()}>
            <MoveRight size={17} aria-hidden="true" /> Transfer to {destination.toUpperCase()}
          </button>
        </div>
      )}
      {error && <p id={`${id}-error`} className="admin-error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
