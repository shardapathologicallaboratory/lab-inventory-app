import React, { useEffect, useState } from 'react';
import { History, X } from 'lucide-react';
import type { ItemHistoryEvent, MasterItem } from '@shared/types';
import { formatINR, formatNumber } from '../utils/format';

interface ItemHistoryDrawerProps {
  item: MasterItem | null;
  onClose: () => void;
}

const EVENT_BADGE: Record<ItemHistoryEvent['event_type'], string> = {
  OPENING: 'bg-slate-100 text-slate-700',
  PURCHASE: 'bg-emerald-100 text-emerald-800',
  ISSUE_IN: 'bg-sky-100 text-sky-800',
  ISSUE_OUT: 'bg-amber-100 text-amber-800',
  MONTH_CLOSE: 'bg-purple-100 text-purple-800',
};

export const ItemHistoryDrawer: React.FC<ItemHistoryDrawerProps> = ({ item, onClose }) => {
  const [events, setEvents] = useState<ItemHistoryEvent[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!item) return;
    setLoading(true);
    window.labApi
      .getItemHistory(item.id)
      .then(setEvents)
      .finally(() => setLoading(false));
  }, [item]);

  if (!item) return null;

  const unitLabel = item.tracking_mode === 'TESTS' ? 'Tests' : item.purchase_unit;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <History className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{item.name} — Full Audit Trail</h2>
              <p className="text-xs text-slate-500">
                {item.department_name} · {item.category} · Mode:{' '}
                {item.tracking_mode === 'TESTS'
                  ? `By Tests (${item.tests_per_pack} Tests / ${item.purchase_unit})`
                  : `By Pack/Unit (${item.purchase_unit})`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-4 border-b border-slate-100 bg-slate-50 px-6 py-3 text-xs">
          <div>
            <span className="text-slate-500">Current Pack/Unit Rate</span>
            <p className="font-semibold text-slate-900">{formatINR(item.current_rate)}</p>
          </div>
          <div>
            <span className="text-slate-500">Rate / {unitLabel}</span>
            <p className="font-semibold text-slate-900">{formatINR(item.rate_per_tracking_unit)}</p>
          </div>
          <div>
            <span className="text-slate-500">Estimated Current Stock</span>
            <p className="font-semibold text-teal-700">
              {formatNumber(item.current_stock ?? 0)} {unitLabel}
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <p className="text-sm text-slate-500">Loading audit history...</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-slate-500">No ledger movements recorded yet for this item.</p>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">Department</th>
                  <th className="py-2 pr-3 font-medium text-right">Qty ({unitLabel})</th>
                  <th className="py-2 pr-3 font-medium text-right">Rate</th>
                  <th className="py-2 pr-3 font-medium">Batch / Expiry</th>
                  <th className="py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-slate-700">{ev.event_date}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-medium ${EVENT_BADGE[ev.event_type]}`}>
                        {ev.event_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{ev.department_name}</td>
                    <td
                      className={`py-2.5 pr-3 text-right font-mono font-semibold ${
                        ev.event_type === 'MONTH_CLOSE'
                          ? 'text-purple-700'
                          : ev.qty_delta < 0
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {ev.event_type === 'MONTH_CLOSE'
                        ? formatNumber(ev.qty_delta)
                        : `${ev.qty_delta > 0 ? '+' : ''}${formatNumber(ev.qty_delta)}`}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-700">{formatINR(ev.unit_cost)}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">
                      {ev.batch_no ? `${ev.batch_no}${ev.expiry_mmyy ? ` (${ev.expiry_mmyy})` : ''}` : '—'}
                    </td>
                    <td className="py-2.5 text-slate-600">{ev.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
