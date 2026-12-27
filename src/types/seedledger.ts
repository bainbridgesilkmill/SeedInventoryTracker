export type MemberRole = 'owner' | 'staff';
export type InviteStatus = 'pending' | 'accepted' | 'revoked';
export type LotStatus = 'active' | 'low' | 'expiring' | 'expired' | 'empty';
export type OrderStatus = 'planned' | 'ordered' | 'received' | 'cancelled';
export type ItemType = 'seed' | 'plug' | 'bulb' | 'corm' | 'tuber' | 'root' | 'plant';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const LIMITS = {
  workspaceName: 120,
  displayName: 120,
  email: 254,
  vendorName: 120,
  website: 300,
  varietyName: 160,
  cropType: 80,
  color: 80,
  category: 80,
  packLabel: 80,
  source: 120,
  lotCode: 80,
  date: 20,
  storageLocation: 120,
  invoiceRef: 120,
  trayLabel: 80,
  notes: 1000,
  maxTiers: 12,
  maxOrderItems: 100,
} as const;

export interface ShippingTier {
  minSubtotalCents: number;
  maxSubtotalCents: number | null; // null = no upper bound
  shippingCents: number;
}

export interface UserProfile {
  uid: string;
  workspaceId: string;
  displayName: string;
  email: string;
  updatedAt?: unknown;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  defaultSeason: number;
  defaultBufferPct: number;
  minSplitSavingsCents: number;
  overbuyRatioThreshold: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMember {
  uid: string;
  workspaceId: string;
  displayName: string;
  email: string;
  role: MemberRole;
  inviteId: string;
  joinedAt?: unknown;
  addedBy: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  workspaceName: string;
  ownerId: string;
  email: string;
  role: MemberRole;
  status: InviteStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Vendor {
  id: string;
  name: string;
  website: string;
  flatShippingCents: number;
  freeShippingMinCents: number; // 0 = no free shipping threshold
  tiers: ShippingTier[];
  leadTimeDays: number;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Variety {
  id: string;
  name: string;
  cropType?: string;
  color?: string;
  itemType?: ItemType;
  category: string;
  defaultGermPct: number;
  typicalDaysToSprout: number;
  typicalDaysToBloom: number;
  viabilityYears: number;
  targetPlants: number;
  safetyBufferPct: number;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VendorQuote {
  id: string;
  varietyId: string;
  vendorId: string;
  packLabel: string;
  seedsPerPack: number;
  priceCents: number;
  seasonYear: number;
  inStock: boolean;
  source: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SeedLot {
  id: string;
  varietyId: string;
  vendorId: string;
  orderId: string;
  lotCode: string;
  purchaseDate: string;
  seasonYear: number;
  originalSeeds: number;
  leftoverSeeds: number;
  packCostCents: number;
  allocatedShippingCents: number;
  costPerSeedCents: number;
  viabilityYear: number;
  status: LotStatus;
  storageLocation: string;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseOrderItem {
  varietyId: string;
  varietyName: string;
  quoteId: string;
  packLabel: string;
  seedsPerPack: number;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface PurchaseOrder {
  id: string;
  vendorId: string;
  vendorName: string;
  seasonYear: number;
  orderDate: string;
  status: OrderStatus;
  items: PurchaseOrderItem[];
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  invoiceRef: string;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GrowthLog {
  id: string;
  seedLotId: string;
  varietyId: string;
  trayLabel: string;
  dateSown: string;
  seedsSown: number;
  seedsSprouted: number;
  germPct: number;
  daysToSprout: number;
  daysToBloom: number;
  notes: string;
  createdBy: string;
  loggedByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AppView =
  | 'overview'
  | 'planner'
  | 'inventory'
  | 'growth'
  | 'orders'
  | 'vendors'
  | 'import'
  | 'team';

export interface WorkspaceData {
  vendors: Vendor[];
  varieties: Variety[];
  quotes: VendorQuote[];
  seedLots: SeedLot[];
  orders: PurchaseOrder[];
  growthLogs: GrowthLog[];
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
}
