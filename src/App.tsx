import React, { useCallback, useEffect, useState } from 'react';
import type { AppSettingsInfo, UpdateStatusState } from '@shared/types';
import { Layout, type NavTab } from './components/Layout';
import { CentralStoreIssues } from './pages/CentralStoreIssues';
import { Dashboard } from './pages/Dashboard';
import { MasterItems } from './pages/MasterItems';
import { MonthEndCount } from './pages/MonthEndCount';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { SupplierBillEntry } from './pages/SupplierBillEntry';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [settingsInfo, setSettingsInfo] = useState<AppSettingsInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusState>({ status: 'idle' });
  const [restoreVersion, setRestoreVersion] = useState(0);

  const loadSettings = useCallback(async () => {
    const info = await window.labApi.getSettingsInfo();
    setSettingsInfo(info);
  }, []);

  useEffect(() => {
    void loadSettings();
    window.labApi.getUpdateStatus().then(setUpdateStatus);

    const offUpdate = window.labApi.onUpdateStatus(setUpdateStatus);
    const offRestore = window.labApi.onDatabaseRestored(() => {
      setRestoreVersion((v) => v + 1);
      void loadSettings();
    });

    return () => {
      offUpdate();
      offRestore();
    };
  }, [loadSettings]);

  const handleBackupAndRestart = async () => {
    await window.labApi.backupAndRestartToUpdate();
  };

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      settingsInfo={settingsInfo}
      updateStatus={updateStatus}
      onBackupAndRestartUpdate={handleBackupAndRestart}
    >
      <div key={restoreVersion}>
        {activeTab === 'dashboard' && <Dashboard onNavigate={setActiveTab} />}
        {activeTab === 'bills' && <SupplierBillEntry />}
        {activeTab === 'issues' && <CentralStoreIssues />}
        {activeTab === 'counts' && <MonthEndCount />}
        {activeTab === 'items' && <MasterItems />}
        {activeTab === 'reports' && <Reports />}
        {activeTab === 'settings' && (
          <Settings
            settingsInfo={settingsInfo}
            updateStatus={updateStatus}
            onRefreshSettings={loadSettings}
            onBackupAndRestartUpdate={handleBackupAndRestart}
          />
        )}
      </div>
    </Layout>
  );
};

export default App;
