'use client';

import { appPath } from '@/lib/app-path';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Archive, CalendarClock, CalendarRange,
  Check, ChevronDown, Circle, ClipboardList, Clock3, House, LogOut, Menu, Ticket, TrendingUp, UserRound,
} from 'lucide-react';
import { isAdmin, type Account } from '@/lib/auth';
import type { RequestKind, TicketCounts } from '@/types/incident';
import { APP_FULL_NAME, APP_NAME } from '@/lib/branding';
import { StoredReportsList } from '@/components/report/StoredReportsList';
import { UserManagement } from './UserManagement';
import { AuditLog } from './AuditLog';
import { ServiceRequestArchive } from '@/components/sr-analytics/ServiceRequestArchive';
import { AppLogo } from './AppLogo';
import { IncidentOverviewCharts, type IncidentStatusCount } from './IncidentOverviewCharts';
import { AppearanceSwitch } from './AppearanceSwitch';
import { AppFooter } from './AppFooter';
import { useAppearancePreference } from './useAppearancePreference';
import { migrateLegacyReports, type StoredReport } from '@/lib/storage/report-storage';
import './admin.css';

export type DashboardView = 'dashboard' | 'weekly' | 'monthly' | 'aging' | 'archive' | 'users' | 'audit' | 'account';

const navigation = [
  { view: 'dashboard', label: 'Home', Icon: House },
  { view: 'weekly', label: 'Weekly Reviews', Icon: CalendarClock },
  { view: 'monthly', label: 'Monthly Review', Icon: CalendarRange },
  { view: 'aging', label: 'Aging Trends', Icon: TrendingUp },
  { view: 'archive', label: 'Archive', Icon: Archive },
  { view: 'users', label: 'User Management', Icon: UserRound },
  { view: 'audit', label: 'Audit Logs', Icon: ClipboardList },
] as const;

interface Overview {
  ticketCounts?: Record<RequestKind, TicketCounts>;
  averageDays: number | null;
  trend: { label: string; value: number }[];
  importedStatuses: IncidentStatusCount[];
  serviceRequests?: {
    trend: { label: string; value: number }[];
    statuses: IncidentStatusCount[];
  };
}

interface DashboardProps {
  account: Account;
  activeView: DashboardView;
  onSelectReport: (view: DashboardView) => void;
  onOpenStoredReport: (report: StoredReport) => void;
  onLogout: () => void;
  logoutError: string;
  children?: ReactNode;
}

export function Dashboard({
  account, activeView, onSelectReport, onOpenStoredReport, onLogout, logoutError, children,
}: DashboardProps) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileButton = useRef<HTMLButtonElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, changeTheme] = useAppearancePreference('smac_admin_theme');
  const sidebarToggleLabel = sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const initials = account.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

  function select(view: DashboardView) {
    setNavigationOpen(false);
    setProfileOpen(false);
    if (view !== activeView) onSelectReport(view);
  }

  return (
    <div className="admin-shell" data-theme={theme} data-sidebar-collapsed={sidebarCollapsed}>
      <aside className="admin-sidebar" id="admin-sidebar">
        <div className="admin-brand-row">
          <button className="admin-brand" type="button" aria-label={`${APP_NAME} home`} onClick={() => select('dashboard')}>
            <AppLogo />
            <strong className="core-wordmark core-wordmark--gradient">{APP_NAME}</strong>
          </button>
          <button
            className="admin-nav-toggle admin-nav-toggle-mobile" type="button" aria-expanded={navigationOpen}
            aria-controls="admin-navigation" aria-label={navigationOpen ? 'Close navigation' : 'Open navigation'}
            title={navigationOpen ? 'Close navigation' : 'Open navigation'}
            onClick={() => setNavigationOpen(!navigationOpen)}
          >
            <Menu size={22} strokeWidth={2.6} aria-hidden="true" />
          </button>
          <button
            className="admin-nav-toggle admin-nav-toggle-desktop"
            type="button"
            aria-controls="admin-sidebar"
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarToggleLabel}
            title={sidebarToggleLabel}
            onClick={() => {
              setProfileOpen(false);
              setSidebarCollapsed((collapsed) => !collapsed);
            }}
          >
            <Menu size={22} strokeWidth={2.6} aria-hidden="true" />
          </button>
        </div>
        <div id="admin-navigation" className="admin-navigation" data-open={navigationOpen}>
          <nav aria-label="Admin workspace">
            {navigation
              .filter(({ view }) => account.role === 'super-admin' || (view !== 'users' && view !== 'audit'))
              .map(({ view, label, Icon }) => (
                <button
                  key={view} type="button" onClick={() => select(view)}
                  aria-label={label}
                  aria-current={activeView === view ? 'page' : undefined}
                  title={sidebarCollapsed ? label : undefined}
                >
                  <Icon size={22} aria-hidden="true" />
                  <span className="admin-nav-label">{label}</span>
                </button>
              ))}
          </nav>
          <div className="admin-profile" onKeyDown={(event) => {
            if (event.key === 'Escape' && profileOpen) {
              setProfileOpen(false);
              profileButton.current?.focus();
            }
          }}>
            <button ref={profileButton} className="admin-profile-button" type="button"
              aria-label={`${account.name} account menu`} aria-expanded={profileOpen} aria-controls="admin-profile-actions"
              onClick={() => setProfileOpen((open) => !open)}>
              <span className="admin-avatar" aria-hidden="true">{initials}</span>
              <span><strong>{account.name}</strong><small>{account.role === 'super-admin' ? 'Super Administrator' : 'Administrator'}</small></span>
              <ChevronDown size={17} aria-hidden="true" />
            </button>
            <div className="admin-profile-actions" id="admin-profile-actions" hidden={!profileOpen}>
              <button type="button" onClick={() => select('account')}><UserRound size={20} aria-hidden="true" /> Account Settings</button>
              <div className="admin-profile-appearance">
                <span aria-hidden="true">Appearance</span>
                <AppearanceSwitch label="Admin appearance" value={theme} onChange={changeTheme} />
              </div>
              <button type="button" onClick={onLogout}><LogOut size={20} aria-hidden="true" /> Sign out</button>
            </div>
            {logoutError && <p className="admin-error" role="alert">{logoutError}</p>}
          </div>
        </div>
      </aside>
      <div className="admin-content">
        {activeView === 'dashboard' && <HomeOverview />}
        {activeView === 'archive' && (
          <>
            <StoredReportsList onOpenReport={onOpenStoredReport} canDelete={isAdmin(account)} />
            {isAdmin(account) && <ServiceRequestArchive />}
          </>
        )}
        {activeView === 'users' && <main className="admin-page"><UserManagement account={account} /></main>}
        {activeView === 'account' && <main className="admin-page"><UserManagement account={account} personalOnly /></main>}
        {activeView === 'audit' && account.role === 'super-admin' && <main className="admin-page admin-audit-page"><header className="users-page-header"><h1>Audit Logs</h1></header><AuditLog /></main>}
        {children}
        <AppFooter />
      </div>
    </div>
  );
}

const ticketMetrics = [
  ['total', 'Total Tickets', Ticket],
  ['open', 'Open Tickets', Circle],
  ['closed', 'Closed Tickets', Check],
] as const;

function HomeOverview() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      await migrateLegacyReports();
      const response = await fetch(appPath('/api/admin/overview'), { signal: controller.signal });
      if (!response.ok) throw new Error('Unable to load overview');
      setOverview(await response.json());
    }
    load().catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, []);

  const irCounts = overview?.ticketCounts?.ir;
  const srCounts = overview?.ticketCounts?.sr;
  const resolutionTime = overview?.averageDays == null ? '—' : `${overview.averageDays.toFixed(1)} days`;

  return (
    <main className="admin-page admin-home">
      <header className="admin-home-header">
        <h1>
          <span className="admin-home-greeting">Welcome to</span>{' '}
          <span className="core-wordmark core-wordmark--gradient">{APP_NAME}</span>
        </h1>
        <p className="admin-home-description">{APP_FULL_NAME}</p>
      </header>
      {loadError && <p className="admin-error" role="alert">Could not load the ticket overview.</p>}
      {overview && (!irCounts || !srCounts) && (
        <p className="admin-error" role="alert">The server did not return the IR and SR counts.</p>
      )}
      <dl className="admin-metrics">
        {ticketMetrics.map(([kind, label, Icon]) => {
          const ir = irCounts?.[kind];
          const sr = srCounts?.[kind];
          const total = ir !== undefined && sr !== undefined ? ir + sr : undefined;
          return (
            <div key={kind} data-metric={kind}>
              <dt>{label}</dt>
              <dd>
                <span className="admin-metric-value">{total?.toLocaleString() ?? '—'}</span>
                <span className="admin-metric-icon" aria-hidden="true"><Icon size={27} /></span>
              </dd>
              <dd className="admin-ticket-breakdown">
                <span><abbr title="Incident Reports">IR</abbr>: <strong>{ir?.toLocaleString() ?? '—'}</strong></span>
                <span><abbr title="Service Requests">SR</abbr>: <strong>{sr?.toLocaleString() ?? '—'}</strong></span>
              </dd>
            </div>
          );
        })}
        <div data-metric="resolution">
          <dt>Avg. resolution time</dt>
          <dd>
            <span className="admin-metric-value">{resolutionTime}</span>
            <span className="admin-metric-icon" aria-hidden="true"><Clock3 size={27} /></span>
          </dd>
        </div>
      </dl>
      <IncidentOverviewCharts trend={overview?.trend} statuses={overview?.importedStatuses} unavailable={loadError} />
      <IncidentOverviewCharts serviceRequests trend={overview?.serviceRequests?.trend} statuses={overview?.serviceRequests?.statuses}
        unavailable={loadError || Boolean(overview && !overview.serviceRequests)} />
    </main>
  );
}
