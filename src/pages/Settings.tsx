import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FolderOpen,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { AppSettingsInfo, BackupFileInfo, UpdateStatusState } from '@shared/types';
import { formatBytes } from '../utils/format';

interface SettingsProps {
  settingsInfo: AppSettingsInfo | null;
  updateStatus: UpdateStatusState;
  onRefreshSettings: () => Promise<void>;
  onBackupAndRestartUpdate: () => Promise<void>;
}

export const Settings: React.FC<SettingsProps> = ({
  settingsInfo,
  updateStatus,
  onRefreshSettings,
  onBackupAndRestartUpdate,
}) => {
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [geminiModel, setGeminiModel] = useState(settingsInfo?.geminiModel || 'gemini-3.5-flash-lite');
  const [geminiBusy, setGeminiBusy] = useState(false);

  useEffect(() => {
    if (settingsInfo?.geminiModel) {
      setGeminiModel(settingsInfo.geminiModel);
    }
  }, [settingsInfo?.geminiModel]);

  const loadBackups = async () => {
    const list = await window.labApi.listBackups();
    setBackups(list);
  };

  useEffect(() => {
    void loadBackups();
  }, []);

  const handleBackupNow = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const created = await window.labApi.createManualBackup();
      setMessage({ type: 'ok', text: `Created manual backup: ${created.filename}` });
      await loadBackups();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Backup failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (backup: BackupFileInfo) => {
    const ok = confirm(
      `Restore database from "${backup.filename}"?\n\nA safety snapshot of your current data will be saved automatically before restoring.`
    );
    if (!ok) return;

    setBusy(true);
    setMessage(null);
    try {
      const res = await window.labApi.restoreBackup(backup.fullPath);
      setMessage({
        type: 'ok',
        text: `Restored "${backup.filename}". Safety snapshot saved as ${res.safetyBackup.filename}.`,
      });
      await loadBackups();
      await onRefreshSettings();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Restore failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    await window.labApi.checkForUpdates();
  };

  const handleSaveGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeminiBusy(true);
    setMessage(null);
    try {
      const res = await window.labApi.saveGeminiConfig({
        apiKey: geminiApiKey,
        model: geminiModel,
      });
      setGeminiApiKey('');
      await onRefreshSettings();
      setMessage({
        type: 'ok',
        text: res.configured
          ? `Saved Gemini Vision settings (Model: ${res.model}).`
          : 'Saved Gemini model. Enter an API key to enable Vision invoice parsing.',
      });
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save Gemini settings.' });
    } finally {
      setGeminiBusy(false);
    }
  };

  const handleClearGeminiKey = async () => {
    setGeminiBusy(true);
    setMessage(null);
    try {
      await window.labApi.saveGeminiConfig({ clearApiKey: true });
      await onRefreshSettings();
      setMessage({ type: 'ok', text: 'Cleared stored Gemini API key. App will use offline local OCR.' });
    } finally {
      setGeminiBusy(false);
    }
  };

  const handleTestGemini = async () => {
    setGeminiBusy(true);
    setMessage(null);
    try {
      const res = await window.labApi.testGeminiConnection();
      setMessage({ type: 'ok', text: res.message });
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Gemini connection test failed.' });
    } finally {
      setGeminiBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Backups, Data Safety &amp; Updates</h2>
        <p className="text-xs text-slate-500">
          Persistent user data stays safely in Documents/LabInventoryData/ outside the application binary folder
        </p>
      </div>

      {message && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{message.text}</span>
        </div>
      )}

      {/* Storage & Schema Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-teal-600" />
              <h3 className="text-sm font-semibold text-slate-900">SQLite Storage &amp; Schema</h3>
            </div>
            <button
              onClick={() => void window.labApi.openDataFolder()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open Data Folder
            </button>
          </div>

          <dl className="mt-4 space-y-2.5 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Data Folder</dt>
              <dd className="font-mono text-slate-800">{settingsInfo?.dataDir}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Database File</dt>
              <dd className="font-mono text-slate-800">{settingsInfo?.dbPath}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Schema Version (schema_meta)</dt>
              <dd className="font-mono font-semibold text-emerald-700">v{settingsInfo?.schemaVersion ?? 1}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Last Automatic Weekly Backup</dt>
              <dd className="font-mono text-slate-700">
                {settingsInfo?.lastWeeklyBackupAt
                  ? new Date(settingsInfo.lastWeeklyBackupAt).toLocaleString()
                  : 'Pending'}
              </dd>
            </div>
          </dl>
        </div>

        {/* GitHub Releases Auto-Updater */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-teal-600" />
              <h3 className="text-sm font-semibold text-slate-900">GitHub Releases Auto-Updater</h3>
            </div>
            <button
              onClick={handleCheckUpdates}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check for Updates
            </button>
          </div>

          <dl className="mt-4 space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Installed App Version</dt>
              <dd className="font-mono font-semibold text-slate-900">v{settingsInfo?.appVersion ?? '1.0.0'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">GitHub Repository</dt>
              <dd className="font-mono text-slate-800">
                {settingsInfo?.githubOwner}/{settingsInfo?.githubRepo}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Updater Status</dt>
              <dd className="font-semibold text-slate-800">{updateStatus.status}</dd>
            </div>
          </dl>

          {updateStatus.status === 'downloaded' && (
            <button
              onClick={onBackupAndRestartUpdate}
              className="mt-4 w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Version {updateStatus.version} Ready — Backup Data &amp; Restart to Update
            </button>
          )}
        </div>
      </div>

      {/* Gemini Vision Invoice Extractor */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-teal-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Gemini Vision Invoice Extractor (Phone Photos &amp; Dense Bills)
              </h3>
              <p className="text-xs text-slate-500">
                Reads 30+ row supplier photos in seconds over Ethernet; automatically falls back to offline PDF/OCR when offline
              </p>
            </div>
          </div>

          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              settingsInfo?.geminiConfigured
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {settingsInfo?.geminiConfigured ? 'Configured' : 'Not Configured'}
          </span>
        </div>

        <form onSubmit={handleSaveGemini} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Gemini API Key {settingsInfo?.geminiConfigured ? '(Saved locally — enter new key to replace)' : ''}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showGeminiKey ? 'text' : 'password'}
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder={settingsInfo?.geminiConfigured ? '••••••••••••••••••••••••' : 'AIza...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 font-mono text-xs focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((v) => !v)}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700"
                >
                  {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Gemini Model ID</label>
            <input
              type="text"
              list="gemini-model-suggestions"
              value={geminiModel}
              onChange={(e) => setGeminiModel(e.target.value)}
              placeholder="gemini-3.5-flash-lite"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-teal-600 focus:outline-none"
            />
            <datalist id="gemini-model-suggestions">
              <option value="gemini-3.5-flash-lite" />
              <option value="gemini-3.5-flash" />
              <option value="gemini-flash-latest" />
            </datalist>
          </div>

          <div className="flex flex-wrap items-center gap-2 md:col-span-3">
            <button
              type="submit"
              disabled={geminiBusy}
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {geminiBusy ? 'Saving...' : 'Save Gemini Settings'}
            </button>
            <button
              type="button"
              disabled={geminiBusy || !settingsInfo?.geminiConfigured}
              onClick={handleTestGemini}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Test Connection
            </button>
            {settingsInfo?.geminiConfigured && (
              <button
                type="button"
                disabled={geminiBusy}
                onClick={handleClearGeminiKey}
                className="rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Remove Key
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Backup & Restore Management */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-teal-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Rolling &amp; Manual Backups</h3>
              <p className="text-xs text-slate-500">
                Automatic weekly snapshots retain the latest 10 copies; pre-migration backups run before any schema upgrade
              </p>
            </div>
          </div>

          <button
            onClick={handleBackupNow}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-teal-700 disabled:opacity-50"
          >
            <HardDriveDownload className="h-4 w-4" />
            Backup Now
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2">Backup Filename</th>
                <th className="py-2">Type</th>
                <th className="py-2 text-right">Size</th>
                <th className="py-2">Created</th>
                <th className="py-2 text-right">Restore</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    No backup files found yet.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.filename} className="hover:bg-slate-50">
                    <td className="py-2.5 font-mono font-medium text-slate-800">{b.filename}</td>
                    <td className="py-2.5">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                        {b.kind.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-mono text-slate-600">{formatBytes(b.sizeBytes)}</td>
                    <td className="py-2.5 text-slate-600">{new Date(b.createdAt).toLocaleString()}</td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => handleRestore(b)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restore
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
