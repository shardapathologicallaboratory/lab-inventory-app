import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Trash2 } from 'lucide-react';
import type { Department, MasterItem, StoreIssueRecord } from '@shared/types';
import { formatINR, formatNumber, todayYmd } from '../utils/format';

export const CentralStoreIssues: React.FC = () => {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<MasterItem[]>([]);
  const [issues, setIssues] = useState<StoreIssueRecord[]>([]);

  const [issueDate, setIssueDate] = useState(todayYmd());
  const [itemId, setItemId] = useState<number>(0);
  const [toDeptId, setToDeptId] = useState<number>(0);
  const [qty, setQty] = useState<number>(1);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = async () => {
    const [depts, allItems, recentIssues] = await Promise.all([
      window.labApi.listDepartments(),
      window.labApi.listItems(false),
      window.labApi.listStoreIssues(100),
    ]);
    setDepartments(depts);
    setItems(allItems);
    setIssues(recentIssues);

    const centralDept = depts.find((d) => d.is_central_store === 1);
    const centralItems = allItems.filter((i) => i.department_id === centralDept?.id);
    if (centralItems.length > 0 && !itemId) {
      setItemId(centralItems[0].id);
    }
    const targetDepts = depts.filter((d) => !d.is_central_store);
    if (targetDepts.length > 0 && !toDeptId) {
      setToDeptId(targetDepts[0].id);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Only items held in Central Store (stationery, markers, tissue rolls, sanitizer, vials, syringes) can be issued
  const centralStoreItems = useMemo(() => {
    const centralDept = departments.find((d) => d.is_central_store === 1);
    return items.filter((i) => i.department_id === centralDept?.id);
  }, [items, departments]);

  const targetDepartments = useMemo(
    () => departments.filter((d) => d.is_central_store === 0),
    [departments]
  );

  const selectedItem = centralStoreItems.find((i) => i.id === itemId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setSaving(true);
    try {
      const rec = await window.labApi.createStoreIssue({
        issue_date: issueDate,
        item_id: itemId,
        to_department_id: toDeptId,
        qty,
        notes,
      });
      setStatusMsg({
        type: 'ok',
        text: `Issued ${rec.qty} ${rec.purchase_unit} of ${rec.item_name} to ${rec.to_department_name}.`,
      });
      setQty(1);
      setNotes('');
      await loadData();
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to issue item.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (issue: StoreIssueRecord) => {
    if (!confirm(`Reverse issue of ${issue.qty} ${issue.purchase_unit} ${issue.item_name} to ${issue.to_department_name}?`)) {
      return;
    }
    await window.labApi.deleteStoreIssue(issue.id);
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Central Store Issue Log</h2>
        <p className="text-xs text-slate-500">
          Fast 4-field transfer of syringes, vials, stationery &amp; daily consumables from Central Store to departments
        </p>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Fast 4-field Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">1. Date *</label>
            <input
              type="date"
              required
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">2. Item from Central Store *</label>
              {selectedItem && (
                <span className="rounded bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                  In Store: {formatNumber(selectedItem.current_stock ?? 0)} {selectedItem.purchase_unit}
                </span>
              )}
            </div>
            <select
              value={itemId}
              onChange={(e) => setItemId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            >
              {centralStoreItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.purchase_unit} · {formatINR(i.rate_per_tracking_unit)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">3. Issued To Dept *</label>
            <select
              value={toDeptId}
              onChange={(e) => setToDeptId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            >
              {targetDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              4. Qty ({selectedItem?.purchase_unit ?? 'Unit'}) *
            </label>
            <input
              type="number"
              required
              min={0.01}
              step="any"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional remarks (e.g., Received by technician)"
            className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
          />

          <button
            type="submit"
            disabled={saving || !itemId || !toDeptId}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-xs font-semibold text-white shadow hover:bg-teal-700 disabled:opacity-50"
          >
            <ArrowRightLeft className="h-4 w-4" />
            {saving ? 'Recording...' : 'Issue to Department'}
          </button>
        </div>
      </form>

      {/* Recent Transfers Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-900">Transfer History (Central Store → Departments)</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2">Date</th>
                <th className="py-2">Item Name</th>
                <th className="py-2">Issued To</th>
                <th className="py-2 text-right">Qty</th>
                <th className="py-2 text-right">Value (₹)</th>
                <th className="py-2">Notes</th>
                <th className="py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {issues.map((iss) => (
                <tr key={iss.id} className="hover:bg-slate-50">
                  <td className="py-2.5 font-mono text-slate-600">{iss.issue_date}</td>
                  <td className="py-2.5 font-semibold text-slate-800">{iss.item_name}</td>
                  <td className="py-2.5">
                    <span className="rounded bg-sky-50 px-2 py-0.5 font-medium text-sky-800">
                      {iss.to_department_name}
                    </span>
                  </td>
                  <td className="py-2.5 text-right font-mono font-semibold text-slate-900">
                    {formatNumber(iss.qty)} {iss.purchase_unit}
                  </td>
                  <td className="py-2.5 text-right font-mono text-slate-700">{formatINR(iss.total_value)}</td>
                  <td className="py-2.5 text-slate-500">{iss.notes || '—'}</td>
                  <td className="py-2.5 text-center">
                    <button
                      onClick={() => handleDelete(iss)}
                      title="Reverse issue"
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
