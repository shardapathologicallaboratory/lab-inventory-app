import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type {
  Department,
  ItemCategory,
  MasterItem,
  PurchaseUnit,
  SaveItemInput,
  TrackingMode,
} from '@shared/types';
import { formatINR } from '../utils/format';

interface ItemModalProps {
  open: boolean;
  initialItem?: MasterItem | null;
  initialName?: string;
  departments: Department[];
  onClose: () => void;
  onSaved: (item: MasterItem) => void;
}

const CATEGORIES: ItemCategory[] = ['Reagents', 'Stationery', 'Daily Use Materials'];
const UNITS: PurchaseUnit[] = ['KIT', 'PKT', 'BOX', 'PCS', 'BOTTLE'];

export const ItemModal: React.FC<ItemModalProps> = ({
  open,
  initialItem,
  initialName,
  departments,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [departmentId, setDepartmentId] = useState<number>(departments[0]?.id ?? 1);
  const [category, setCategory] = useState<ItemCategory>('Reagents');
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('TESTS');
  const [purchaseUnit, setPurchaseUnit] = useState<PurchaseUnit>('KIT');
  const [testsPerPack, setTestsPerPack] = useState<number>(100);
  const [currentRate, setCurrentRate] = useState<number>(0);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(20);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialItem) {
      setName(initialItem.name);
      setDepartmentId(initialItem.department_id);
      setCategory(initialItem.category);
      setTrackingMode(initialItem.tracking_mode);
      setPurchaseUnit(initialItem.purchase_unit);
      setTestsPerPack(initialItem.tests_per_pack);
      setCurrentRate(initialItem.current_rate);
      setLowStockThreshold(initialItem.low_stock_threshold);
    } else {
      setName(initialName || '');
      const defaultDept = departments.find((d) => d.code === 'BIOCHEM') || departments[0];
      setDepartmentId(defaultDept?.id ?? 1);
      setCategory('Reagents');
      setTrackingMode('TESTS');
      setPurchaseUnit('KIT');
      setTestsPerPack(100);
      setCurrentRate(0);
      setLowStockThreshold(50);
    }
  }, [open, initialItem, initialName, departments]);

  if (!open) return null;

  const effectiveMultiplier = trackingMode === 'TESTS' ? Math.max(1, testsPerPack || 1) : 1;
  const computedRatePerUnit = currentRate / effectiveMultiplier;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload: SaveItemInput = {
        id: initialItem?.id,
        name,
        department_id: departmentId,
        category,
        tracking_mode: trackingMode,
        purchase_unit: purchaseUnit,
        tests_per_pack: effectiveMultiplier,
        current_rate: currentRate,
        low_stock_threshold: lowStockThreshold,
      };
      const saved = await window.labApi.saveItem(payload);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h3 className="text-base font-semibold text-slate-900">
            {initialItem ? `Edit Item: ${initialItem.name}` : 'Add Master Item'}
          </h3>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 text-sm">
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Item Name (NOP) *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., T4, PROLACTIN, EDTA VIAL"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Department *</label>
              <select
                value={departmentId}
                onChange={(e) => {
                  const nextDeptId = Number(e.target.value);
                  setDepartmentId(nextDeptId);
                  const dept = departments.find((d) => d.id === nextDeptId);
                  if (dept?.is_central_store) {
                    setTrackingMode('PACK_UNIT');
                    setCategory('Daily Use Materials');
                    setPurchaseUnit('BOX');
                  }
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Tracking Mode *</label>
              <select
                value={trackingMode}
                onChange={(e) => setTrackingMode(e.target.value as TrackingMode)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              >
                <option value="TESTS">By Tests (Reagents)</option>
                <option value="PACK_UNIT">By Pack / Unit (Consumables)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Purchase Unit *</label>
              <select
                value={purchaseUnit}
                onChange={(e) => setPurchaseUnit(e.target.value as PurchaseUnit)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {trackingMode === 'TESTS' ? 'Tests per Pack *' : 'Units / Pack'}
              </label>
              <input
                type="number"
                min={1}
                step="any"
                disabled={trackingMode === 'PACK_UNIT'}
                value={trackingMode === 'PACK_UNIT' ? 1 : testsPerPack}
                onChange={(e) => setTestsPerPack(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Current Rate (₹ / {purchaseUnit})</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={currentRate}
                onChange={(e) => setCurrentRate(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Low Stock Alert ({trackingMode === 'TESTS' ? 'Tests' : purchaseUnit})
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-lg bg-teal-50 px-4 py-2.5 text-xs text-teal-900">
            Auto-calculated Cost per {trackingMode === 'TESTS' ? 'Test' : purchaseUnit}:{' '}
            <span className="font-bold">{formatINR(computedRatePerUnit)}</span>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : initialItem ? 'Save Changes' : 'Create Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
