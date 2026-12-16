import React from 'react';
import {
  Activity,
  ArrowRightLeft,
  BarChart3,
  ClipboardCheck,
  Database,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Package,
  Receipt,
  Settings as SettingsIcon,
  WifiOff,
} from 'lucide-react';
import type { AppSettingsInfo, UpdateStatusState } from '@shared/types';

export type NavTab =
  | 'dashboard'
  | 'bills'
  | 'issues'
  | 'counts'
  | 'items'
  | 'reports'
  | 'settings';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  settingsInfo: AppSettingsInfo | null;
  updateStatus: UpdateStatusState;
  onBackupAndRestartUpdate: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'bills', label: 'Supplier Bills', icon: Receipt },
  { id: 'issues', label: 'Central Store Issue', icon: ArrowRightLeft },
  { id: 'counts', label: 'Month-End Count', icon: ClipboardCheck },
  { id: 'items', label: 'Master Items & Import', icon: Package },
  { id: 'reports', label: 'Reports & Audit Trail', icon: BarChart3 },
  { id: 'settings', label: 'Backups & Settings', icon: SettingsIcon },
];

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onSelectTab,
  settingsInfo,
  updateStatus,
  onBackupAndRestartUpdate,
  children,
}) => {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-900 text-slate-100">
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-600 text-white shadow">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-white">Lab Inventory</h1>
            <p className="text-[11px] text-slate-400">Store · Biochem · Immuno</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
          <div className="flex items-center justify-between">
            <span>Version</span>
            <span className="font-mono text-slate-200">v{settingsInfo?.appVersion ?? '1.0.0'}</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span>DB Schema</span>
            <span className="font-mono text-emerald-400">v{settingsInfo?.schemaVersion ?? 1}</span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 truncate text-[11px] text-slate-400" title={settingsInfo?.dataDir}>
            <Database className="h-3.5 w-3.5 shrink-0 text-teal-400" />
            <span className="truncate">Documents/LabInventoryData</span>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Non-intrusive Auto-Update Ready Banner */}
        {updateStatus.status === 'downloaded' && (
          <div className="flex items-center justify-between bg-emerald-700 px-6 py-2.5 text-sm text-white shadow">
            <div className="flex items-center gap-2 font-medium">
              <Download className="h-4 w-4" />
              <span>
                Version {updateStatus.version} is ready — Click to Backup Data &amp; Restart to Update.
              </span>
            </div>
            <button
              onClick={onBackupAndRestartUpdate}
              className="rounded-md bg-white px-3.5 py-1 text-xs font-semibold text-emerald-800 shadow hover:bg-emerald-50"
            >
              Backup Data &amp; Restart to Update
            </button>
          </div>
        )}

        {/* Top Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6 py-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <FileSpreadsheet className="h-4 w-4 text-teal-600" />
            <span>Offline SQLite Storage:</span>
            <code className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
              {settingsInfo?.dbPath ?? 'Documents/LabInventoryData/lab_inventory.db'}
            </code>
          </div>

          <div className="flex items-center gap-3 text-xs">
            {updateStatus.status === 'checking' && (
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">Checking updates...</span>
            )}
            {updateStatus.status === 'downloading' && (
              <span className="rounded-full bg-teal-50 px-2.5 py-1 font-medium text-teal-700">
                Downloading v{updateStatus.version} ({updateStatus.percent}%)
              </span>
            )}
            {updateStatus.status === 'offline' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-amber-700">
                <WifiOff className="h-3.5 w-3.5" />
                Offline Ready
              </span>
            )}
            {updateStatus.status === 'not-available' && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">Up to date</span>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
};
