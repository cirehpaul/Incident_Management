import { Calendar, ChevronDown } from 'lucide-react';

export function ReportPeriodPicker({ label, reports, selectedId, onSelect }: {
  label: string;
  reports: { id: string; period: string; title: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const selected = reports.find(report => report.id === selectedId);

  return (
    <div className="report-period-picker">
      <Calendar className="report-period-calendar" size={17} aria-hidden="true" />
      <select className="live-report-select" aria-label={label} value={selectedId} title={selected?.period || selected?.title}
        onChange={event => onSelect(event.target.value)}>
        {reports.map((report, index) => (
          <option key={report.id} value={report.id}>
            {report.period || report.title}{index === 0 ? ' (Latest)' : ''}
          </option>
        ))}
      </select>
      <ChevronDown className="report-period-chevron" size={16} aria-hidden="true" />
    </div>
  );
}
