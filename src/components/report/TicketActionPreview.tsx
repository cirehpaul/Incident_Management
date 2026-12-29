import type { Incident } from '@/types/incident';

export function TicketActionPreview({ ticket, technician }: { ticket: Incident; technician: string }) {
  return (
    <div className="report-ticket-preview">
      <div className="report-ticket-preview-meta">
        <strong className="request-id-highlight">{ticket.requestId}</strong> · {technician} · {ticket.category || 'No category'}
      </div>
      {ticket.description && <p>{ticket.description}</p>}
    </div>
  );
}
