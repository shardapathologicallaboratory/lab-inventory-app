import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  FileSpreadsheet,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { Day1ImportRow, Department, MasterItem } from '@shared/types';
import { ItemHistoryDrawer } from '../components/ItemHistoryDrawer';
import { ItemModal } from '../components/ItemModal';
import { formatINR, formatNumber, MONTH_OPTIONS } from '../utils/format';

function getPreviousMonthDefaults() {
  const now = new Date();
  if (now.getMonth() === 0) {
    return { year: now.getFullYear() - 1, month: 12 };
  }
  return { year: now.getFullYear(), month: now.getMonth() };
}

export const MasterItems: React.FC = () => {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<MasterItem[]>([]);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState<number | 'ALL'>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MasterItem | null>(null);
  const [historyItem, setHistoryItem] = useState<MasterItem | null>(null);

  // Day-1 Excel/CSV Importer modal
  const [importerOpen, setImporterOpen] = useState(false);
  const [importRows, setImportRows] = useState<Day1ImportRow[]>([]);
  const prevDefaults = getPreviousMonthDefaults();
  const [openingYear, setOpeningYear] = useState(prevDefaults.year);
  const [openingMonth, setOpeningMonth] = useState(prevDefaults.month);
  const [importing, setImporting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const loadData = async () => {
    const [depts, list] = await Promise.all([
      window.labApi.listDepartments(),
      window.labApi.listItems(false),
    ]);
    setDepartments(depts);
    setItems(list);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (deptFilter !== 'ALL' && item.department_id !== deptFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, search, deptFilter]);

  const handlePickSpreadsheet = async () => {
    const parsed = await window.labApi.pickAndParseOpening();
    if (!parsed) return;
    setImportRows(parsed.suggestedRows);
    setImporterOpen(true);
  };

  const handleConfirmImport = async () => {
    if (importRows.length === 0) return;
    setImporting(true);
    try {
      const res = await window.labApi.importDay1(importRows, openingYear, openingMonth);
      setStatusBanner(
        `Day-1 Import complete: ${res.itemsCreated} created, ${res.itemsUpdated} updated, ${res.countsRecorded} opening stock balances saved.`
      );
      setImporterOpen(false);
      setImportRows([]);
      await loadData();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Master Item List &amp; Day-1 Importer</h2>
          <p className="text-xs text-slate-500">
            Manage reagents (tracked in Tests) and consumables (tracked in BOX / PKT / PCS), or import Day-1 stock
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={handlePickSpreadsheet}
            className="inline-flex items-center gap-2 rounded-lg border border-teal-600 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            <Upload className="h-4 w-4" />
            Import Day-1 Excel / CSV
          </button>
          <button
            onClick={() => {
              setEditingItem(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            Add Master Item
          </button>
        </div>
      </div>

      {statusBanner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{statusBanner}</span>
        </div>
      )}

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Item Name (NOP) or Category..."
            className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-teal-600 focus:outline-none"
        >
          <option value="ALL">All Departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      {/* Master Items Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-4 py-3 font-semibold">Item Name (NOP)</th>
                <th className="px-3 py-3 font-semibold">Department</th>
                <th className="px-3 py-3 font-semibold">Category</th>
                <th className="px-3 py-3 font-semibold">Tracking</th>
                <th className="px-3 py-3 font-semibold">Purchase Unit</th>
                <th className="px-3 py-3 text-right font-semibold">Tests / Pack</th>
                <th className="px-3 py-3 text-right font-semibold">Pack Rate</th>
                <th className="px-3 py-3 text-right font-semibold">Rate / Unit</th>
                <th className="px-3 py-3 text-right font-semibold">Current Stock</th>
                <th className="px-3 py-3 text-center font-semibold">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map((item) => {
                const unitLabel = item.tracking_mode === 'TESTS' ? 'Tests' : item.purchase_unit;
                const isLow =
                  item.low_stock_threshold > 0 && (item.current_stock ?? 0) <= item.low_stock_threshold;

                return (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <button
                        onClick={() => setHistoryItem(item)}
                        className="font-semibold text-teal-700 hover:underline"
                        title="Click to inspect full audit trail"
                      >
                        {item.name}
                      </button>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{item.department_name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{item.category}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          item.tracking_mode === 'TESTS'
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {item.tracking_mode === 'TESTS' ? 'By Tests' : 'By Pack/Unit'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">{item.purchase_unit}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{item.tests_per_pack}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatINR(item.current_rate)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium">
                      {formatINR(item.rate_per_tracking_unit)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono font-semibold ${
                        isLow ? 'text-amber-600' : 'text-slate-900'
                      }`}
                    >
                      {formatNumber(item.current_stock ?? 0)} {unitLabel}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        onClick={() => {
                          setEditingItem(item);
                          setModalOpen(true);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Item Modal */}
      <ItemModal
        open={modalOpen}
        initialItem={editingItem}
        departments={departments}
        onClose={() => setModalOpen(false)}
        onSaved={() => void loadData()}
      />

      {/* Day-1 Importer Review Modal */}
      {importerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="h-5 w-5 text-teal-600" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Day-1 Opening Stock Importer ({importRows.length} rows detected)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Verify mapped NOP, Department, Tracking Mode, Opening Stock, In Machine, and Rate before importing
                  </p>
                </div>
              </div>
              <button
                onClick={() => setImporterOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 bg-slate-50 px-6 py-3 text-xs">
              <span className="font-medium text-slate-700">
                Save as Closing / Opening Seed for Month:
              </span>
              <select
                value={openingMonth}
                onChange={(e) => setOpeningMonth(Number(e.target.value))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={openingYear}
                onChange={(e) => setOpeningYear(Number(e.target.value))}
                className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1"
              />
            </div>

            <div className="flex-1 overflow-auto p-6">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">NOP (Item)</th>
                    <th className="py-2">Department</th>
                    <th className="py-2">Mode</th>
                    <th className="py-2">Unit</th>
                    <th className="py-2 text-right">Tests/Pack</th>
                    <th className="py-2 text-right">Opening Stock</th>
                    <th className="py-2 text-right">In Machine</th>
                    <th className="py-2 text-right">Rate (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importRows.map((r, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 pr-2 font-medium">{r.nop}</td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="text"
                          value={r.department}
                          onChange={(e) =>
                            setImportRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, department: e.target.value } : row))
                            )
                          }
                          className="w-28 rounded border border-slate-200 px-2 py-1"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <select
                          value={r.tracking_mode}
                          onChange={(e) =>
                            setImportRows((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, tracking_mode: e.target.value as Day1ImportRow['tracking_mode'] }
                                  : row
                              )
                            )
                          }
                          className="rounded border border-slate-200 px-1.5 py-1"
                        >
                          <option value="TESTS">TESTS</option>
                          <option value="PACK_UNIT">PACK_UNIT</option>
                        </select>
                      </td>
                      <td className="py-1.5 pr-2 font-mono">{r.purchase_unit}</td>
                      <td className="py-1.5 pr-2 text-right">
                        <input
                          type="number"
                          value={r.tests_per_pack}
                          onChange={(e) =>
                            setImportRows((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, tests_per_pack: Number(e.target.value) } : row
                              )
                            )
                          }
                          className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right font-mono"
                        />
                      </td>
                      <td className="py-1.5 pr-2 text-right font-mono">{r.opening_stock}</td>
                      <td className="py-1.5 pr-2 text-right font-mono">{r.in_machine}</td>
                      <td className="py-1.5 text-right font-mono">{formatINR(r.rate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-3 border-t border-slate-200 px-6 py-4">
              <button
                onClick={() => setImporterOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmImport}
                disabled={importing}
                className="rounded-lg bg-teal-600 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {importing ? 'Importing...' : `Import ${importRows.length} Items`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Item History Drill-Down */}
      <ItemHistoryDrawer item={historyItem} onClose={() => setHistoryItem(null)} />
    </div>
  );
};
