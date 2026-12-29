'use client';

import { useEffect, useRef, useState } from 'react';
import type { Incident } from '@/types/incident';
import { serviceRequestJson } from '@/lib/sr-analytics/client';
import { incidentToServiceRequest } from '@/lib/sr-analytics/incident-transfer';
import { SR_ADMIN_PATH, type ServiceRequestReport } from '@/lib/sr-analytics/records';

export function useReportTicketSRTransfer(onComplete: (requestId: string) => void) {
  const latest = useRef<typeof onComplete | null>(onComplete);
  const pending = useRef(false);
  const [transferring, setTransferring] = useState(false);

  useEffect(() => {
    latest.current = onComplete;
    return () => { latest.current = null; };
  }, [onComplete]);

  async function transfer(ticket: Incident) {
    if (pending.current) throw new Error('Wait for the current transfer to finish.');
    pending.current = true;
    setTransferring(true);
    try {
      const { report } = await serviceRequestJson<{ report: ServiceRequestReport }>(SR_ADMIN_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Transferred from IR · ${ticket.requestId}`.slice(0, 200),
          records: [incidentToServiceRequest(ticket)],
          transfer: true,
        }),
      });
      latest.current?.(ticket.requestId);
      return report;
    } finally {
      pending.current = false;
      if (latest.current) setTransferring(false);
    }
  }
  return { transfer, transferring };
}
