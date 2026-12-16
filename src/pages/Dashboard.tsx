import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  ClipboardCheck,
  Package,
  Receipt,
  TrendingUp,
} from 'lucide-react';
import type { DashboardSummary } from '@shared/types';
import type { NavTab } from '../components/Layout';
import { formatINR, formatNumber } from '../utils/format';

interface DashboardProps {
  onNavigate: (tab: NavTab) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    window.labApi
      .getDashboardSummary()
      .then(setSummary)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !summary) {
    return <div className="text-sm text-slate-500">Loading lab overview...</div>;
  }

  const totalMonthSpend = summary.monthlySpendByDept.reduce((acc, d) => acc + d.total_spend, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Laboratory Inventory Overview</h2>
          <p className="text-xs text-slate-500">
            Real-time stock alerts, batch expiry watch, and current-month department purchases
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onNavigate('bills')}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-700"
          >
            <Receipt className="h-4 w-4" />
            New Supplier Bill
          </button>
          <button
            onClick={() => onNavigate('issues')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowRightLeft className="h-4 w-4" />
            Issue from Store
          </button>
          <button
            onClick={() => onNavigate('counts')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ClipboardCheck className="h-4 w-4" />
            Month-End Count
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Master Items</span>
            <Package className="h-4 w-4 text-teal-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{summary.totalItems}</p>
          <p className="mt-1 text-[11px] text-slate-500">Across Central Store, Biochem &amp; Immuno</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Current Month Purchases</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{formatINR(totalMonthSpend)}</p>
          <p className="mt-1 text-[11px] text-slate-500">Incl. GST across all departments</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Low Stock Alerts</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-600">{summary.lowStockItems.length}</p>
          <p className="mt-1 text-[11px] text-slate-500">Items at or below minimum threshold</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Expiring Batches (90d)</span>
            <CalendarClock className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-600">{summary.expiringBatches.length}</p>
          <p className="mt-1 text-[11px] text-slate-500">Reagent &amp; vial batches nearing expiry</p>
        </div>
      </div>

      {/* Spend Breakdown + Low Stock + Expiring Batches */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">This Month Spend by Department</h3>
          <div className="mt-4 space-y-3">
            {summary.monthlySpendByDept.map((d) => {
              const pct = totalMonthSpend > 0 ? Math.round((d.total_spend / totalMonthSpend) * 100) : 0;
              return (
                <div key={d.department_id}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700">{d.department_name}</span>
                    <span className="font-mono font-semibold text-slate-900">{formatINR(d.total_spend)}</span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-teal-600" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Low Stock Watchlist</h3>
          {summary.lowStockItems.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">All items are currently above threshold.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {summary.lowStockItems.slice(0, 6).map((item) => (
                <div
                  key={item.item_id}
                  className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{item.name}</p>
                    <p className="text-[11px] text-slate-500">{item.department_name}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-bold text-amber-700">
                      {formatNumber(item.current_stock)} {item.unit_label}
                    </p>
                    <p className="text-[10px] text-slate-500">Min: {item.low_stock_threshold}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Expiring Batches (Next 90 Days)</h3>
          {summary.expiringBatches.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">No batches expiring within the next 90 days.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {summary.expiringBatches.map((b, idx) => (
                <div
                  key={`${b.item_id}-${b.batch_no}-${idx}`}
                  className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{b.item_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {b.department_name} · Batch {b.batch_no || 'N/A'}
                    </p>
                  </div>
                  <span className="rounded bg-rose-100 px-2 py-0.5 font-mono font-semibold text-rose-800">
                    Exp {b.expiry_mmyy}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Recent Supplier Bills</h3>
            <button onClick={() => onNavigate('bills')} className="text-xs font-medium text-teal-700 hover:underline">
              Enter Bill →
            </button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Date</th>
                  <th className="py-2">Supplier</th>
                  <th className="py-2">Invoice #</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.recentInvoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 font-mono text-slate-600">{inv.invoice_date}</td>
                    <td className="py-2 font-medium text-slate-800">{inv.supplier_name}</td>
                    <td className="py-2 font-mono text-slate-600">{inv.invoice_number}</td>
                    <td className="py-2 text-right font-mono font-semibold text-slate-900">
                      {formatINR(inv.total_amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Recent Central Store Issues</h3>
            <button onClick={() => onNavigate('issues')} className="text-xs font-medium text-teal-700 hover:underline">
              Issue Stock →
            </button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Date</th>
                  <th className="py-2">Item</th>
                  <th className="py-2">To Dept</th>
                  <th className="py-2 text-right">Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.recentIssues.map((iss) => (
                  <tr key={iss.id}>
                    <td className="py-2 font-mono text-slate-600">{iss.issue_date}</td>
                    <td className="py-2 font-medium text-slate-800">{iss.item_name}</td>
                    <td className="py-2 text-slate-700">{iss.to_department_name}</td>
                    <td className="py-2 text-right font-mono font-semibold text-slate-900">
                      {formatNumber(iss.qty)} {iss.purchase_unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
