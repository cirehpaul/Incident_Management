'use client';

import { ArrowRightLeft, UsersRound } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { findReportTicket, normalizeReportRequestId } from '@/lib/report/ticket-edits';
import { getIncidentTeam } from '@/lib/report/teams';
import type { Incident } from '@/types/incident';

interface TransferTicketFormProps {
  incidents: Incident[];
  technicians?: string[];
  getTechnician?: (incident: Incident) => string;
  reportName: string;
  busy: boolean;
  onTransfer: (requestId: string, technician: string) => void;
  saveInstruction: string;
}

export function TransferTicketForm({
  incidents, technicians, getTechnician = getIncidentTeam, reportName, busy, onTransfer, saveInstruction,
}: TransferTicketFormProps) {
  const id = useId();
  const [requestId, setRequestId] = useState('');
  const [technician, setTechnician] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const requestKey = normalizeReportRequestId(requestId);
  const currentTicket = requestKey && incidents.find((ticket) => normalizeReportRequestId(ticket.requestId) === requestKey);
  const currentTechnician = currentTicket ? getTechnician(currentTicket) : '';
  const choices = useMemo(() => {
    const names = new Map<string, string>();
    for (const name of [...(technicians ?? []), ...incidents.map(getTechnician)]) {
      const label = name.trim();
      const key = label.toLowerCase();
      if (key && !/^(?:not assigned|unassigned)$/.test(key) && !names.has(key)) names.set(key, label);
    }
    return Array.from(names.values()).sort((left, right) => left.localeCompare(right));
  }, [incidents, technicians, getTechnician]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !technician) return;
    setError('');
    setMessage('');
    try {
      const ticket = findReportTicket(incidents, requestId);
      onTransfer(ticket.requestId, technician);
      setMessage(`${ticket.requestId} transferred to ${technician} in this ${reportName}. ${saveInstruction}`);
      setRequestId('');
      setTechnician('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not transfer the ticket.');
    }
  }

  return (
    <form className="acceptable-fr-input report-ticket-transfer-form" onSubmit={submit} aria-label="Transfer ticket within report">
      <label htmlFor={`${id}-request`}>Request ID</label>
      <input id={`${id}-request`} value={requestId} placeholder="Enter Request ID" required autoComplete="off" maxLength={300}
        disabled={busy} aria-invalid={Boolean(error && !currentTicket)} aria-describedby={error ? `${id}-error` : undefined}
        onBlur={() => {
          if (requestKey && !currentTicket) setError('Request ID was not found in this report.');
        }}
        onChange={(event) => { setRequestId(event.target.value); setTechnician(''); setError(''); setMessage(''); }} />
      <div className="report-ticket-current" aria-live="polite">
        <UsersRound size={18} aria-hidden="true" />
        Current technician: <strong>{currentTechnician || '—'}</strong>
      </div>
      <label htmlFor={`${id}-technician`}>New technician</label>
      <div className="report-ticket-field-icon">
        <UsersRound size={18} aria-hidden="true" />
        <select id={`${id}-technician`} value={technician} required disabled={busy || !currentTicket}
          onChange={(event) => { setTechnician(event.target.value); setError(''); setMessage(''); }}>
          <option value="">Select technician</option>
          {choices.filter((name) => name.toLowerCase() !== currentTechnician.toLowerCase())
            .map((name) => <option key={name}>{name}</option>)}
        </select>
      </div>
      <button type="submit" className="btn report-ticket-transfer-button" disabled={busy || !currentTicket || !technician}>
        <ArrowRightLeft size={17} aria-hidden="true" /> Transfer ticket
      </button>
      {error && <p id={`${id}-error`} className="admin-error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
