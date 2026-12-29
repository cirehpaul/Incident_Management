'use client';

import React from 'react';
import { ArrowRightLeft, ChevronDown, Clock3, MoveRight } from 'lucide-react';
import { AcceptableFRInput } from '@/components/monthly/AcceptableFRInput';
import { findAcceptableFRCandidate } from '@/lib/report/ticket-edits';
import type { Incident, RequestKind } from '@/types/incident';
import { getIncidentTeam } from '@/lib/report/teams';
import { RequestIdLink } from './RequestIdLink';
import { TransferTicketForm } from './TransferTicketForm';
import { TransferToSRForm, type TransferToSRHandler } from './TransferToSRForm';

interface ReportTicketActionsProps {
  incidents: Incident[];
  failedIds?: string[];
  reportName: string;
  busy: boolean;
  onApprove?: (requestId: string) => void;
  onTransferToSR?: TransferToSRHandler;
  onConvert?: (requestId: string, destination: RequestKind) => void;
  requestKind?: RequestKind;
  onTransfer?: (requestId: string, technician: string) => void;
  getTechnician?: (incident: Incident) => string;
  technicians?: string[];
}

export function ReportTicketActions({
  incidents, failedIds, reportName, busy, onApprove, onTransferToSR, onConvert, requestKind, onTransfer, getTechnician = getIncidentTeam, technicians,
}: ReportTicketActionsProps) {
  const approved = incidents.filter((incident) => incident.acceptableFirstResponseApproval);
  const failed = failedIds && new Set(failedIds);
  const saveInstruction = 'Archive the report to save this change.';
  const destination = requestKind === 'sr' ? 'ir' : 'sr';
  const transferRequest = onConvert ? (ticket: Incident) => {
    if (busy) throw new Error('Wait for the report to finish saving, then try again.');
    onConvert(ticket.requestId, destination);
    return 'report' as const;
  } : onTransferToSR;
  const editTicket = (edit: (requestId: string) => void, requestId: string) => {
    if (busy) throw new Error('Wait for the report to finish saving, then try again.');
    edit(requestId);
  };

  return (
    <div className="report-ticket-actions no-export" role="group" aria-label="Ticket actions">
      {onApprove && <details open>
        <summary>
          <ChevronDown size={16} className="report-ticket-chevron" aria-hidden="true" />
          <Clock3 size={19} aria-hidden="true" />
          Acceptable First Response
        </summary>
        <AcceptableFRInput
          incidents={incidents}
          onAdd={(id) => editTicket(onApprove, id)}
          getTechnician={getTechnician}
          validateCandidate={failed && ((tickets, id) => findAcceptableFRCandidate(tickets, id, (ticket) => failed.has(ticket.requestId)))}
          saveInstruction={saveInstruction}
        />
        {approved.length > 0 && (
          <ul aria-label="Approved first-response exceptions" className="report-ticket-approvals">
            {approved.map((ticket, index) => (
              <li key={`${ticket.requestId}-${index}`}>
                <RequestIdLink requestId={ticket.requestId} /> · Approved by {ticket.acceptableFirstResponseApproval?.approvedBy}
              </li>
            ))}
          </ul>
        )}
      </details>}
      {onTransfer && <details open>
        <summary>
          <ChevronDown size={16} className="report-ticket-chevron" aria-hidden="true" />
          <ArrowRightLeft size={19} aria-hidden="true" />
          Transfer ticket
        </summary>
        <TransferTicketForm incidents={incidents} technicians={technicians} getTechnician={getTechnician}
          reportName={reportName} busy={busy} onTransfer={onTransfer} saveInstruction={saveInstruction} />
      </details>}
      {transferRequest && <details open>
        <summary>
          <ChevronDown size={16} className="report-ticket-chevron" aria-hidden="true" />
          <MoveRight size={19} aria-hidden="true" />
          Transfer to {destination.toUpperCase()}
        </summary>
        <TransferToSRForm key={destination} incidents={incidents} getTechnician={getTechnician} reportName={reportName} busy={busy}
          destination={destination} onTransfer={transferRequest} saveInstruction={saveInstruction} />
      </details>}
    </div>
  );
}
