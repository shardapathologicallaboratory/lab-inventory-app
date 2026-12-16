import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  FileSpreadsheet,
  History,
} from 'lucide-react';
import type {
  Department,
  ItemHistoryEvent,
  MasterItem,
  MonthlyConsumptionRow,
  YearlyTrendPoint,
} from '@shared/types';
import { ItemHistoryDrawer } from '../components/ItemHistoryDrawer';
import { formatINR, formatNumber, MONTH_OPTIONS } from '../utils/format';

type ReportTab = 'monthly' | 'trends' | 'drilldown';

export const Reports: React.FC = () => {
  const now = new Date();
  const [tab, setTab] = useState<ReportTab>('monthly');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<MasterItem[]>([]);

  // Monthly Report state
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [deptFilter, setDeptFilter] = useState<number | 'ALL'>('ALL');
  const [monthlyRows, setMonthlyRows] = useState<MonthlyConsumptionRow[]>([]);
  const [loadingMonthly, setLoadingMonthly] = useState(false);

  // Yearly Trends state
  const [trendYear, setTrendYear] = useState(now.getFullYear());
  const [trendPoints, setTrendPoints] = useState<YearlyTrendPoint[]>([]);

  // Item Drill-Down state
  const [selectedItemId, setSelectedItemId] = useState<number>(0);
  const [itemHistory, setItemHistory] = useState<ItemHistoryEvent[]>([]);
  const [drawerItem, setDrawerItem] = useState<MasterItem | null>(null);

  const [exportMessage, setExportMessage] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([window.labApi.listDepartments(), window.labApi.listItems(true)]).then(([depts, itms]) => {
      setDepartments(depts);
      setItems(itms);
      if (itms.length > 0) setSelectedItemId(itms[0].id);
    });
  }, []);

  useEffect(() => {
    if (tab !== 'monthly') return;
    setLoadingMonthly(true);
    window.labApi
      .getMonthlyReport(year, month, deptFilter === 'ALL' ? undefined : deptFilter)
      .then(setMonthlyRows)
      .finally(() => setLoadingMonthly(false));
  }, [tab, year, month, deptFilter]);

  useEffect(() => {
    if (tab !== 'trends') return;
    window.labApi.getYearlyTrends(trendYear).then(setTrendPoints);
  }, [tab, trendYear]);

  useEffect(() => {
    if (tab !== 'drilldown' || !selectedItemId) return;
    window.labApi.getItemHistory(selectedItemId).then(setItemHistory);
  }, [tab, selectedItemId]);

  const itemMap = useMemo(() => {
    const m = new Map<number, MasterItem>();
    for (const i of items) m.set(i.id, i);
    return m;
  }, [items]);

  const totals = useMemo(() => {
    return monthlyRows.reduce(
      (acc, r) => {
        if (r.has_closing_count) {
          acc.consumptionCost += r.consumption_cost;
          acc.closingValue += r.closing_value;
        }
        if (r.is_negative_consumption) acc.negativeCount += 1;
        return acc;
      },
      { consumptionCost: 0, closingValue: 0, negativeCount: 0 }
    );
  }, [monthlyRows]);

  // Group yearly trends by month (1..12)
  const monthlyTrendSummary = useMemo(() => {
    const map = new Map<
      number,
      { month: number; label: string; purchased: number; consumed: number; closing: number }
    >();
    for (const pt of trendPoints) {
      if (!map.has(pt.month)) {
        map.set(pt.month, {
          month: pt.month,
          label: pt.month_label,
          purchased: 0,
          consumed: 0,
          closing: 0,
        });
      }
      const entry = map.get(pt.month)!;
      entry.purchased += pt.purchased_value;
      entry.consumed += pt.consumption_cost;
      entry.closing += pt.closing_value;
    }
    return [...map.values()].sort((a, b) => a.month - b.month);
  }, [trendPoints]);

  const maxTrendValue = useMemo(() => {
    return Math.max(1, ...monthlyTrendSummary.map((m) => Math.max(m.purchased, m.consumed)));
  }, [monthlyTrendSummary]);

  const handleExportMonthly = async () => {
    const out = await window.labApi.exportMonthly(
      year,
      month,
      deptFilter === 'ALL' ? undefined : deptFilter
    );
    if (out) setExportMessage(`Exported monthly report to ${out}`);
  };

  const handleExportFull = async () => {
    const out = await window.labApi.exportFull();
    if (out) setExportMessage(`Exported full multi-year workbook to ${out}`);
  };

  const currentYear = now.getFullYear();
  const yearOptions = [currentYear - 3, currentYear - 2, currentYear - 1, currentYear, currentYear + 1];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Reports, Trends &amp; Audit Trail</h2>
          <p className="text-xs text-slate-500">
            Indexed multi-year consumption valuation, 12-month spending trends, item history &amp; Excel exports
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleExportMonthly}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4 text-teal-600" />
            Export Filtered Month (.xlsx)
          </button>
          <button
            onClick={handleExportFull}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow hover:bg-teal-700"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Full Multi-Year Workbook (.xlsx)
          </button>
        </div>
      </div>

      {exportMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {exportMessage}
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab('monthly')}
          className={`border-b-2 px-4 py-2 text-xs font-semibold transition ${
            tab === 'monthly'
              ? 'border-teal-600 text-teal-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Monthly Consumption &amp; Valuation
        </button>
        <button
          onClick={() => setTab('trends')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2 text-xs font-semibold transition ${
            tab === 'trends'
              ? 'border-teal-600 text-teal-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          12-Month Trends
        </button>
        <button
          onClick={() => setTab('drilldown')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2 text-xs font-semibold transition ${
            tab === 'drilldown'
              ? 'border-teal-600 text-teal-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          Item History Drill-Down
        </button>
      </div>

      {/* TAB 1: Monthly Consumption & Valuation */}
      {tab === 'monthly' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-6 text-xs">
              {totals.negativeCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 font-semibold text-red-700">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {totals.negativeCount} Negative Consumption Alert(s)
                </span>
              )}
              <div>
                <span className="text-slate-500">Total Consumption Cost: </span>
                <span className="font-mono text-sm font-bold text-slate-900">
                  {formatINR(totals.consumptionCost)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Closing Value in Hand: </span>
                <span className="font-mono text-sm font-bold text-teal-700">
                  {formatINR(totals.closingValue)}
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            {loadingMonthly ? (
              <div className="p-8 text-center text-sm text-slate-500">Computing monthly report...</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-3 font-semibold">Department</th>
                      <th className="px-3 py-3 font-semibold">Item Name (NOP)</th>
                      <th className="px-2 py-3 font-semibold">Unit</th>
                      <th className="px-3 py-3 text-right font-semibold">Opening</th>
                      <th className="px-3 py-3 text-right font-semibold">Purchased / In</th>
                      <th className="px-3 py-3 text-right font-semibold">Issued Out</th>
                      <th className="px-3 py-3 text-right font-semibold">Closing</th>
                      <th className="px-3 py-3 text-right font-semibold">Consumed Qty</th>
                      <th className="px-3 py-3 text-right font-semibold">Rate (₹)</th>
                      <th className="px-3 py-3 text-right font-semibold">Consumption Cost</th>
                      <th className="px-3 py-3 text-right font-semibold">Closing Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthlyRows.map((r) => (
                      <tr
                        key={`${r.department_id}-${r.item_id}`}
                        className={
                          r.is_negative_consumption
                            ? 'bg-red-50 text-red-900'
                            : 'hover:bg-slate-50'
                        }
                      >
                        <td className="px-3 py-2.5">{r.department_name}</td>
                        <td className="px-3 py-2.5">
                          <button
                            onClick={() => setDrawerItem(itemMap.get(r.item_id) || null)}
                            className={`font-semibold hover:underline ${
                              r.is_negative_consumption ? 'text-red-800' : 'text-teal-700'
                            }`}
                          >
                            {r.item_name}
                          </button>
                        </td>
                        <td className="px-2 py-2.5">{r.unit_label}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatNumber(r.opening_stock)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-emerald-700">
                          {r.purchased_or_issued_in > 0 ? `+${formatNumber(r.purchased_or_issued_in)}` : '0'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-amber-700">
                          {r.issued_out > 0 ? `-${formatNumber(r.issued_out)}` : '0'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">
                          {r.has_closing_count ? (
                            formatNumber(r.closing_stock)
                          ) : (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Pending
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-bold ${
                            r.is_negative_consumption ? 'text-red-700' : 'text-slate-900'
                          }`}
                          title={
                            r.is_negative_consumption
                              ? 'Negative consumption! Check for missed purchase bill or over-counted stock.'
                              : ''
                          }
                        >
                          {r.has_closing_count ? formatNumber(r.consumed_qty) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatINR(r.rate)}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">
                          {r.has_closing_count ? formatINR(r.consumption_cost) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">
                          {r.has_closing_count ? formatINR(r.closing_value) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 12-Month Trends */}
      {tab === 'trends' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-700">Comparison Year:</span>
              <select
                value={trendYear}
                onChange={(e) => setTrendYear(Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-teal-600" /> Purchases (₹)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" /> Consumption Cost (₹)
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">12-Month Spending vs. Consumption ({trendYear})</h3>
            <div className="mt-5 grid grid-cols-12 items-end gap-3 h-52 border-b border-slate-200 pb-3">
              {monthlyTrendSummary.map((m) => {
                const pPct = Math.round((m.purchased / maxTrendValue) * 100);
                const cPct = Math.round((m.consumed / maxTrendValue) * 100);
                return (
                  <div key={m.month} className="flex h-full flex-col items-center justify-end gap-1">
                    <div className="flex h-full w-full items-end justify-center gap-1">
                      <div
                        className="w-3 rounded-t bg-teal-600 transition-all"
                        style={{ height: `${Math.max(pPct, m.purchased > 0 ? 4 : 0)}%` }}
                        title={`Purchased: ${formatINR(m.purchased)}`}
                      />
                      <div
                        className="w-3 rounded-t bg-indigo-500 transition-all"
                        style={{ height: `${Math.max(cPct, m.consumed > 0 ? 4 : 0)}%` }}
                        title={`Consumed: ${formatINR(m.consumed)}`}
                      />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600">{m.label}</span>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Month</th>
                    <th className="py-2 text-right">Purchased Value (₹)</th>
                    <th className="py-2 text-right">Consumption Cost (₹)</th>
                    <th className="py-2 text-right">Closing Stock Value (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyTrendSummary.map((m) => (
                    <tr key={m.month} className="hover:bg-slate-50">
                      <td className="py-2 font-medium text-slate-800">{m.label} {trendYear}</td>
                      <td className="py-2 text-right font-mono">{formatINR(m.purchased)}</td>
                      <td className="py-2 text-right font-mono">{formatINR(m.consumed)}</td>
                      <td className="py-2 text-right font-mono text-teal-700">{formatINR(m.closing)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Item History Drill-Down */}
      {tab === 'drilldown' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <label className="text-xs font-semibold text-slate-700">Inspect Item Since Day 1:</label>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(Number(e.target.value))}
              className="min-w-[260px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.department_name})
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Date</th>
                  <th className="py-2">Event</th>
                  <th className="py-2">Department</th>
                  <th className="py-2 text-right">Qty / Count</th>
                  <th className="py-2 text-right">Unit Cost</th>
                  <th className="py-2">Batch / Expiry</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {itemHistory.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 font-mono text-slate-600">{ev.event_date}</td>
                    <td className="py-2.5 font-semibold text-slate-800">{ev.event_type}</td>
                    <td className="py-2.5">{ev.department_name}</td>
                    <td className="py-2.5 text-right font-mono font-semibold">
                      {ev.event_type === 'MONTH_CLOSE'
                        ? formatNumber(ev.qty_delta)
                        : `${ev.qty_delta > 0 ? '+' : ''}${formatNumber(ev.qty_delta)}`}
                    </td>
                    <td className="py-2.5 text-right font-mono">{formatINR(ev.unit_cost)}</td>
                    <td className="py-2.5 font-mono text-slate-600">
                      {ev.batch_no ? `${ev.batch_no} ${ev.expiry_mmyy ? `(${ev.expiry_mmyy})` : ''}` : '—'}
                    </td>
                    <td className="py-2.5 text-slate-600">{ev.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ItemHistoryDrawer item={drawerItem} onClose={() => setDrawerItem(null)} />
    </div>
  );
};
