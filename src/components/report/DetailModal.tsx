'use client';

import React from 'react';
import { RequestIdLink } from './RequestIdLink';

interface DetailModalProps {
  isOpen: boolean;
  title: string;
  incidentIds: string[];
  onClose: () => void;
}

export function DetailModal({ isOpen, title, incidentIds, onClose }: DetailModalProps) {
  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button className="modal-close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <p className="modal-count">
            Total Tickets: <strong>{incidentIds.length}</strong>
          </p>
          <div className="modal-list">
            {incidentIds.map((id) => (
              <div key={id} className="modal-incident-row">
                <RequestIdLink requestId={id} />
              </div>
            ))}
          </div>
          {incidentIds.length === 0 && (
            <p className="modal-empty">No tickets in this category.</p>
          )}
        </div>
      </div>
    </div>
  );
}
