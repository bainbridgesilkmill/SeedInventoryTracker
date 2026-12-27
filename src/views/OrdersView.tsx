import { useMemo, useState } from 'react';
import { PackageCheck, Trash2 } from 'lucide-react';
import {
  MemberRole,
  OrderStatus,
  PurchaseOrder,
  Variety,
  Workspace,
} from '../types/seedledger';
import { formatCurrency, formatNumber } from '../lib/format';
import {
  receiveOrderAndCreateLots,
  removePurchaseOrder,
  updatePurchaseOrderStatus,
} from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface OrdersViewProps {
  workspace: Workspace;
  userId: string;
  role: MemberRole;
  orders: PurchaseOrder[];
  varieties: Variety[];
  onRefresh: () => Promise<void>;
  onNavigatePlanner: () => void;
}

const ORDER_STATUS_STYLE: Record<OrderStatus, { label: string; color: string }> = {
  planned: { label: 'Planned', color: 'text-[#4B5563]' },
  ordered: { label: 'Ordered', color: 'text-[#D97706]' },
  received: { label: 'Received', color: 'text-[#16A34A]' },
  cancelled: { label: 'Cancelled', color: 'text-[#6B7280]' },
};

export function OrdersView({
  workspace,
  userId,
  role,
  orders,
  varieties,
  onRefresh,
  onNavigatePlanner,
}: OrdersViewProps) {
  const isOwner = role === 'owner';
  const [seasonFilter, setSeasonFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseOrder | null>(null);
  const [busy, setBusy] = useState(false);

  const seasons = useMemo(
    () => Array.from(new Set(orders.map((o) => o.seasonYear))).sort((a, b) => b - a),
    [orders]
  );

  const filteredOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (seasonFilter !== 'all' && String(o.seasonYear) !== seasonFilter) return false;
        if (statusFilter !== 'all' && o.status !== statusFilter) return false;
        return true;
      }),
    [orders, seasonFilter, statusFilter]
  );

  const totalSpent = useMemo(
    () =>
      filteredOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((s, o) => s + o.totalCents, 0),
    [filteredOrders]
  );
  const totalShipping = useMemo(
    () =>
      filteredOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((s, o) => s + o.shippingCents, 0),
    [filteredOrders]
  );

  const handleMarkOrdered = async (order: PurchaseOrder) => {
    setBusy(true);
    try {
      await updatePurchaseOrderStatus(workspace.id, order, 'ordered');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReceive = async () => {
    if (!receiveTarget) return;
    setBusy(true);
    try {
      await receiveOrderAndCreateLots(workspace.id, userId, receiveTarget, varieties);
      setReceiveTarget(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await removePurchaseOrder(workspace.id, deleteTarget.id);
      setDeleteTarget(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">Purchase Orders</h1>
          <p className="text-sm text-[#4B5563] mt-1">
            Review historical and planned seed orders, shipping charges paid, and mark shipments
            received to populate inventory automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigatePlanner}
          className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap"
        >
          Plan next order
        </button>
      </div>

      {/* Filters & totals */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-[#E5E7EB] rounded-lg px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={seasonFilter}
            onChange={(e) => setSeasonFilter(e.target.value)}
            className="h-9 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md"
          >
            <option value="all">All seasons</option>
            {seasons.map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | OrderStatus)}
            className="h-9 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md"
          >
            <option value="all">All statuses</option>
            <option value="planned">Planned</option>
            <option value="ordered">Ordered</option>
            <option value="received">Received</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div className="text-sm font-mono tabular-nums text-[#374151]">
          Total <strong className="text-[#111827]">{formatCurrency(totalSpent)}</strong>
          <span className="mx-2 text-[#9CA3AF]">·</span>
          Shipping {formatCurrency(totalShipping)}
        </div>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#111827]">No purchase orders found</h2>
          <p className="text-sm text-[#4B5563] mt-1 max-w-md mx-auto">
            Import past Google Spreadsheets or generate orders from the Order Planner to see every
            order and shipping bill here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((order) => {
            const st = ORDER_STATUS_STYLE[order.status];
            return (
              <section
                key={order.id}
                className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#111827]">{order.vendorName}</h2>
                      <span className="text-[#9CA3AF]">·</span>
                      <span className="text-xs font-mono tabular-nums text-[#6B7280]">
                        {order.seasonYear}
                      </span>
                      <span className="text-[#9CA3AF]">·</span>
                      <span className={`text-xs font-medium ${st.color}`}>{st.label}</span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      {order.orderDate || 'No date'}
                      {order.invoiceRef ? ` · ${order.invoiceRef}` : ''}
                      {` · ${order.items.length} line item${order.items.length === 1 ? '' : 's'}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-[#111827]">
                        {formatCurrency(order.totalCents)}
                      </div>
                      <div className="text-xs text-[#6B7280]">
                        Ship {order.shippingCents === 0 ? 'Free' : formatCurrency(order.shippingCents)}
                      </div>
                    </div>

                    {order.status === 'planned' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleMarkOrdered(order)}
                        className="px-3 py-1.5 text-xs font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap"
                      >
                        Mark ordered
                      </button>
                    )}
                    {(order.status === 'planned' || order.status === 'ordered') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setReceiveTarget(order)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        Receive to inventory
                      </button>
                    )}
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(order)}
                        className="p-1.5 text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                        aria-label="Delete order"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {order.items.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <tbody className="divide-y divide-[#F3F4F6]">
                        {order.items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-5 font-medium text-[#111827]">
                              {item.varietyName}
                            </td>
                            <td className="py-2 px-4 text-[#4B5563]">
                              {item.quantity} × {item.packLabel} (
                              {formatNumber(item.seedsPerPack * item.quantity)} seeds)
                            </td>
                            <td className="py-2 px-5 text-right font-mono tabular-nums text-[#374151]">
                              {formatCurrency(item.lineTotalCents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(receiveTarget)}
        title="Mark order received & create seed lots?"
        description={`Receiving this ${receiveTarget?.vendorName || ''} order will create ${
          receiveTarget?.items.length || 0
        } active seed lot(s) in Inventory with proportional shipping allocated to each lot's cost per seed.`}
        confirmLabel="Receive order"
        busy={busy}
        onConfirm={handleConfirmReceive}
        onCancel={() => setReceiveTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete purchase order?"
        description={`Delete the ${deleteTarget?.seasonYear || ''} order from ${
          deleteTarget?.vendorName || ''
        }? Existing seed lots created from it will remain in Inventory.`}
        confirmLabel="Delete"
        destructive
        busy={busy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
