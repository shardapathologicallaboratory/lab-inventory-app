import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Save } from 'lucide-react';
import type { Department, MonthCountRow } from '@shared/types';
import { formatNumber, MONTH_OPTIONS } from '../utils/format';

interface EditableCount {
  shelf_qty: string;
  in_machine_qty: string;
  notes: string;
}

export const MonthEndCount: React.FC = () => {
  const now = new Date();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentId, setDepartmentId] = useState<number>(0);
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);

  const [rows, setRows] = useState<MonthCountRow[]>([]);
  const [drafts, setDrafts] = useState<Record<number, EditableCount>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    window.labApi.listDepartments().then((depts) => {
      setDepartments(depts);
      const biochem = depts.find((d) => d.code === 'BIOCHEM') || depts[0];
      if (biochem) setDepartmentId(biochem.id);
    });
  }, []);

  const loadSheet = async (y: number, m: number, deptId: number) => {
    if (!deptId) return;
    setLoading(true);
    setSavedBanner(null);
    try {
      const sheet = await window.labApi.getMonthCountSheet(y, m, deptId);
      setRows(sheet);
      const nextDrafts: Record<number, EditableCount> = {};
      for (const r of sheet) {
        nextDrafts[r.item_id] = {
          shelf_qty: r.shelf_qty !== null ? String(r.shelf_qty) : '',
          in_machine_qty: r.in_machine_qty !== null ? String(r.in_machine_qty) : '0',
          notes: r.notes || '',
        };
      }
      setDrafts(nextDrafts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSheet(year, month, departmentId);
  }, [year, month, departmentId]);

  const updateDraft = (itemId: number, patch: Partial<EditableCount>) => {
    setDrafts((prev) => ({
      ...prev,
      [itemId]: { ...prev[itemId], ...patch },
    }));
  };

  const handleSaveAll = async () => {
    if (!departmentId) return;
    const linesToSave = rows
      .filter((r) => {
        const d = drafts[r.item_id];
        return d && d.shelf_qty.trim() !== '';
      })
      .map((r) => {
        const d = drafts[r.item_id];
        return {
          item_id: r.item_id,
          shelf_qty: Math.max(0, Number(d.shelf_qty) || 0),
          in_machine_qty: r.tracking_mode === 'TESTS' ? Math.max(0, Number(d.in_machine_qty) || 0) : 0,
          notes: d.notes,
        };
      });

    if (linesToSave.length === 0) {
      alert('Enter at least one stock count before saving.');
      return;
    }

    setSaving(true);
    try {
      const res = await window.labApi.saveMonthCounts({
        year,
        month,
        department_id: departmentId,
        lines: linesToSave,
      });
      setSavedBanner(`Saved ${res.savedCount} month-end stock count(s) atomically.`);
      await loadSheet(year, month, departmentId);
    } finally {
      setSaving(false);
    }
  };

  const currentYear = now.getFullYear();
  const yearOptions = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];

  const selectedDept = departments.find((d) => d.id === departmentId);
  const isCentralStoreSelected = selectedDept?.is_central_store === 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Month-End Technician Stock Count</h2>
          <p className="text-xs text-slate-500">
            Biochem &amp; Immuno enter Refrigerator/Shelf + In Machine tests alongside Received This Month; Central Store counts remaining boxes/packets
          </p>
        </div>

        <button
          onClick={handleSaveAll}
          disabled={saving || loading || rows.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-xs font-semibold text-white shadow hover:bg-teal-700 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving Counts...' : 'Save Month-End Counts'}
        </button>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Department</label>
          <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-1">
            {departments.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDepartmentId(d.id)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
                  departmentId === d.id
                    ? 'bg-white text-teal-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Month</label>
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Year</label>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {savedBanner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{savedBanner}</span>
        </div>
      )}

      {/* Spreadsheet Entry Grid */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading stock count sheet...</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No items found for this department yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-4 py-3 font-semibold">Item Name (NOP)</th>
                  <th className="px-3 py-3 font-semibold">Unit</th>
                  <th className="px-3 py-3 text-right font-semibold">Prev Month Remaining</th>
                  <th className="px-3 py-3 text-right font-semibold">Received This Month</th>
                  {isCentralStoreSelected && (
                    <th className="px-3 py-3 text-right font-semibold">Issued Out</th>
                  )}
                  <th className="w-36 px-3 py-3 font-semibold">
                    {isCentralStoreSelected ? 'Store Remaining' : 'Fridge / Shelf'}
                  </th>
                  <th className="w-32 px-3 py-3 font-semibold">In Machine</th>
                  <th className="px-3 py-3 text-right font-semibold">Total Remaining</th>
                  <th className="px-3 py-3 text-right font-semibold">Est. Consumed</th>
                  <th className="px-3 py-3 font-semibold">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const d = drafts[row.item_id] || { shelf_qty: '', in_machine_qty: '0', notes: '' };
                  const hasEntry = d.shelf_qty.trim() !== '';
                  const shelfNum = Number(d.shelf_qty) || 0;
                  const machineNum = row.tracking_mode === 'TESTS' ? Number(d.in_machine_qty) || 0 : 0;
                  const totalRemaining = shelfNum + machineNum;
                  const expectedAvail = row.prev_closing + row.purchased_in + row.issued_in - row.issued_out;
                  const estConsumed = hasEntry ? expectedAvail - totalRemaining : null;
                  const unitLabel = row.tracking_mode === 'TESTS' ? 'Tests' : row.purchase_unit;

                  return (
                    <tr key={row.item_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        <div className="flex items-center gap-2">
                          <ClipboardCheck className="h-3.5 w-3.5 text-teal-600" />
                          <span>{row.item_name}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{unitLabel}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600">
                        {formatNumber(row.prev_closing)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-emerald-700">
                        +{formatNumber(row.purchased_in + row.issued_in)}
                      </td>
                      {isCentralStoreSelected && (
                        <td className="px-3 py-2.5 text-right font-mono text-amber-700">
                          {row.issued_out > 0 ? `-${formatNumber(row.issued_out)}` : '0'}
                        </td>
                      )}
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          placeholder="Enter count"
                          value={d.shelf_qty}
                          onChange={(e) => updateDraft(row.item_id, { shelf_qty: e.target.value })}
                          className="w-32 rounded border border-slate-300 px-2.5 py-1.5 text-right font-mono text-xs focus:border-teal-600 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2">
                        {row.tracking_mode === 'TESTS' ? (
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={d.in_machine_qty}
                            onChange={(e) => updateDraft(row.item_id, { in_machine_qty: e.target.value })}
                            className="w-28 rounded border border-slate-300 px-2.5 py-1.5 text-right font-mono text-xs focus:border-teal-600 focus:outline-none"
                          />
                        ) : (
                          <span className="block text-center text-slate-400">N/A</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900">
                        {hasEntry ? `${formatNumber(totalRemaining)} ${unitLabel}` : '—'}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-semibold ${
                          estConsumed !== null && estConsumed < 0
                            ? 'bg-red-50 text-red-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {estConsumed !== null ? formatNumber(estConsumed) : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={d.notes}
                          onChange={(e) => updateDraft(row.item_id, { notes: e.target.value })}
                          placeholder="Optional"
                          className="w-32 rounded border border-slate-200 px-2 py-1 text-xs focus:border-teal-600 focus:outline-none"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
