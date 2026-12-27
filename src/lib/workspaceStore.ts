import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  GrowthLog,
  ItemType,
  LIMITS,
  MemberRole,
  OrderStatus,
  PurchaseOrder,
  PurchaseOrderItem,
  SeedLot,
  ShippingTier,
  UserProfile,
  Variety,
  Vendor,
  VendorQuote,
  Workspace,
  WorkspaceData,
  WorkspaceInvite,
  WorkspaceMember,
} from '../types/seedledger';
import {
  clamp,
  clampString,
  computeLotStatus,
  createDocId,
  formatVarietyLabel,
  getItemType,
  getItemTypeMeta,
  todayIsoDate,
  varietyDedupeKey,
} from './format';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface WorkspaceResolution {
  workspace: Workspace | null;
  member: WorkspaceMember | null;
  profile: UserProfile | null;
  pendingInvites: WorkspaceInvite[];
}

export async function resolveUserWorkspace(user: User): Promise<WorkspaceResolution> {
  const email = (user.email || '').toLowerCase();
  let pendingInvites: WorkspaceInvite[] = [];

  if (email) {
    try {
      const invQ = query(
        collection(db, 'invites'),
        where('email', '==', email),
        limit(10)
      );
      const invSnap = await getDocs(invQ);
      pendingInvites = invSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceInvite, 'id'>) }))
        .filter((inv) => inv.status === 'pending');
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'invites');
    }
  }

  let profile: UserProfile | null = null;
  try {
    const userRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      profile = userSnap.data() as UserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  if (profile?.workspaceId) {
    try {
      const [wsSnap, memSnap] = await Promise.all([
        getDoc(doc(db, 'workspaces', profile.workspaceId)),
        getDoc(doc(db, 'workspaces', profile.workspaceId, 'members', user.uid)),
      ]);
      if (wsSnap.exists() && memSnap.exists()) {
        return {
          workspace: { id: wsSnap.id, ...(wsSnap.data() as Omit<Workspace, 'id'>) },
          member: memSnap.data() as WorkspaceMember,
          profile,
          pendingInvites,
        };
      }
    } catch (error) {
      // If membership was revoked, clear workspace and fall through to onboarding.
      console.warn('Workspace membership unavailable:', error);
    }
  }

  return {
    workspace: null,
    member: null,
    profile,
    pendingInvites,
  };
}

export async function createWorkspaceForOwner(
  user: User,
  rawName: string,
  defaultSeason: number
): Promise<{ workspace: Workspace; member: WorkspaceMember }> {
  const email = (user.email || '').toLowerCase();
  const displayName = clampString(user.displayName || email.split('@')[0] || 'Owner', LIMITS.displayName);
  const name = clampString(rawName, LIMITS.workspaceName) || 'My Nursery';
  const workspaceId = createDocId('ws');
  const season = clamp(Math.round(defaultSeason), 2020, 2100);

  const batch = writeBatch(db);
  const wsData = {
    name,
    ownerId: user.uid,
    defaultSeason: season,
    defaultBufferPct: 15,
    minSplitSavingsCents: 500,
    overbuyRatioThreshold: 1.5,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const memData = {
    uid: user.uid,
    workspaceId,
    displayName,
    email,
    role: 'owner' as MemberRole,
    inviteId: '',
    joinedAt: serverTimestamp(),
    addedBy: user.uid,
  };
  const profileData = {
    uid: user.uid,
    workspaceId,
    displayName,
    email,
    updatedAt: serverTimestamp(),
  };

  batch.set(doc(db, 'workspaces', workspaceId), wsData);
  batch.set(doc(db, 'workspaces', workspaceId, 'members', user.uid), memData);
  batch.set(doc(db, 'users', user.uid), profileData);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}`);
  }

  return {
    workspace: {
      id: workspaceId,
      name,
      ownerId: user.uid,
      defaultSeason: season,
      defaultBufferPct: 15,
      minSplitSavingsCents: 500,
      overbuyRatioThreshold: 1.5,
    },
    member: {
      uid: user.uid,
      workspaceId,
      displayName,
      email,
      role: 'owner',
      inviteId: '',
      addedBy: user.uid,
    },
  };
}

export async function acceptWorkspaceInvite(
  user: User,
  invite: WorkspaceInvite
): Promise<{ workspace: Workspace; member: WorkspaceMember }> {
  const email = (user.email || '').toLowerCase();
  const displayName = clampString(user.displayName || email.split('@')[0] || 'Staff', LIMITS.displayName);

  const batch = writeBatch(db);
  batch.update(doc(db, 'invites', invite.id), {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', invite.workspaceId, 'members', user.uid), {
    uid: user.uid,
    workspaceId: invite.workspaceId,
    displayName,
    email,
    role: invite.role,
    inviteId: invite.id,
    joinedAt: serverTimestamp(),
    addedBy: user.uid,
  });
  batch.set(doc(db, 'users', user.uid), {
    uid: user.uid,
    workspaceId: invite.workspaceId,
    displayName,
    email,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    const wsSnap = await getDoc(doc(db, 'workspaces', invite.workspaceId));
    const wsData = wsSnap.data() as Omit<Workspace, 'id'>;
    return {
      workspace: { id: wsSnap.id, ...wsData },
      member: {
        uid: user.uid,
        workspaceId: invite.workspaceId,
        displayName,
        email,
        role: invite.role,
        inviteId: invite.id,
        addedBy: user.uid,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${invite.workspaceId}/members/${user.uid}`);
  }
}

export async function loadWorkspaceData(
  workspaceId: string,
  role: MemberRole,
  uid: string
): Promise<WorkspaceData> {
  const base = `workspaces/${workspaceId}`;
  try {
    const [vendorsSnap, varietiesSnap, quotesSnap, lotsSnap, ordersSnap, logsSnap, membersSnap] =
      await Promise.all([
        getDocs(query(collection(db, `${base}/vendors`), limit(200))),
        getDocs(query(collection(db, `${base}/varieties`), limit(500))),
        getDocs(query(collection(db, `${base}/vendorQuotes`), limit(800))),
        getDocs(query(collection(db, `${base}/seedLots`), limit(800))),
        getDocs(query(collection(db, `${base}/purchaseOrders`), limit(400))),
        getDocs(query(collection(db, `${base}/growthLogs`), limit(800))),
        getDocs(query(collection(db, `${base}/members`), limit(100))),
      ]);

    let invites: WorkspaceInvite[] = [];
    if (role === 'owner') {
      const invSnap = await getDocs(
        query(collection(db, 'invites'), where('ownerId', '==', uid), limit(100))
      );
      invites = invSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceInvite, 'id'>) }))
        .filter((i) => i.workspaceId === workspaceId);
    }

    return {
      vendors: vendorsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Vendor, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      varieties: varietiesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Variety, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      quotes: quotesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VendorQuote, 'id'>) })),
      seedLots: lotsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SeedLot, 'id'>) }))
        .sort((a, b) => b.seasonYear - a.seasonYear || b.purchaseDate.localeCompare(a.purchaseDate)),
      orders: ordersSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseOrder, 'id'>) }))
        .sort((a, b) => b.orderDate.localeCompare(a.orderDate)),
      growthLogs: logsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<GrowthLog, 'id'>) }))
        .sort((a, b) => b.dateSown.localeCompare(a.dateSown)),
      members: membersSnap.docs
        .map((d) => d.data() as WorkspaceMember)
        .sort((a, b) => (a.role === b.role ? a.displayName.localeCompare(b.displayName) : a.role === 'owner' ? -1 : 1)),
      invites,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, base);
  }
}

export async function updateWorkspaceSettings(
  workspaceId: string,
  updates: Pick<
    Workspace,
    'name' | 'defaultSeason' | 'defaultBufferPct' | 'minSplitSavingsCents' | 'overbuyRatioThreshold'
  >
) {
  const path = `workspaces/${workspaceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      name: clampString(updates.name, LIMITS.workspaceName) || 'My Nursery',
      defaultSeason: clamp(Math.round(updates.defaultSeason), 2020, 2100),
      defaultBufferPct: clamp(Math.round(updates.defaultBufferPct), 0, 100),
      minSplitSavingsCents: clamp(Math.round(updates.minSplitSavingsCents), 0, 100000),
      overbuyRatioThreshold: clamp(Number(updates.overbuyRatioThreshold) || 1.5, 1, 20),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// -----------------------------------------------------------------------------
// Vendors
// -----------------------------------------------------------------------------
export async function saveVendor(
  workspaceId: string,
  uid: string,
  input: {
    id?: string;
    name: string;
    website: string;
    flatShippingCents: number;
    freeShippingMinCents: number;
    tiers: ShippingTier[];
    leadTimeDays: number;
    notes: string;
  },
  isUpdate: boolean,
  isOwner: boolean
): Promise<string> {
  const id = input.id || createDocId('vnd');
  const path = `workspaces/${workspaceId}/vendors/${id}`;
  const cleanTiers = (input.tiers || []).slice(0, LIMITS.maxTiers).map((t) => ({
    minSubtotalCents: clamp(Math.round(t.minSubtotalCents), 0, 50000000),
    maxSubtotalCents:
      t.maxSubtotalCents === null ? null : clamp(Math.round(t.maxSubtotalCents), 0, 50000000),
    shippingCents: clamp(Math.round(t.shippingCents), 0, 500000),
  }));

  try {
    if (isUpdate) {
      const payload = isOwner
        ? {
            name: clampString(input.name, LIMITS.vendorName) || 'Unnamed Vendor',
            website: clampString(input.website, LIMITS.website),
            flatShippingCents: clamp(Math.round(input.flatShippingCents), 0, 500000),
            freeShippingMinCents: clamp(Math.round(input.freeShippingMinCents), 0, 5000000),
            tiers: cleanTiers,
            leadTimeDays: clamp(Math.round(input.leadTimeDays), 0, 365),
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          }
        : {
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          };
      await updateDoc(doc(db, path), payload);
    } else {
      await setDoc(doc(db, path), {
        name: clampString(input.name, LIMITS.vendorName) || 'Unnamed Vendor',
        website: clampString(input.website, LIMITS.website),
        flatShippingCents: clamp(Math.round(input.flatShippingCents), 0, 500000),
        freeShippingMinCents: clamp(Math.round(input.freeShippingMinCents), 0, 5000000),
        tiers: cleanTiers,
        leadTimeDays: clamp(Math.round(input.leadTimeDays), 0, 365),
        notes: clampString(input.notes, LIMITS.notes),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function removeVendor(workspaceId: string, vendorId: string) {
  const path = `workspaces/${workspaceId}/vendors/${vendorId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Varieties
// -----------------------------------------------------------------------------
export async function saveVariety(
  workspaceId: string,
  uid: string,
  input: {
    id?: string;
    cropType?: string;
    name: string;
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
  },
  isUpdate: boolean,
  isOwner: boolean
): Promise<string> {
  const id = input.id || createDocId('var');
  const path = `workspaces/${workspaceId}/varieties/${id}`;
  const cropType = clampString(input.cropType || '', LIMITS.cropType);
  const color = clampString(input.color || '', LIMITS.color);
  const itemType = getItemType({ itemType: input.itemType });
  try {
    if (isUpdate) {
      const payload = isOwner
        ? {
            cropType,
            name: clampString(input.name, LIMITS.varietyName) || 'Unnamed Variety',
            color,
            itemType,
            category: clampString(input.category, LIMITS.category) || 'Other',
            defaultGermPct: clamp(Math.round(input.defaultGermPct), 1, 100),
            typicalDaysToSprout: clamp(Math.round(input.typicalDaysToSprout), 0, 365),
            typicalDaysToBloom: clamp(Math.round(input.typicalDaysToBloom), 0, 730),
            viabilityYears: clamp(Math.round(input.viabilityYears), 1, 15),
            targetPlants: clamp(Math.round(input.targetPlants), 0, 1000000),
            safetyBufferPct: clamp(Math.round(input.safetyBufferPct), 0, 100),
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          }
        : {
            targetPlants: clamp(Math.round(input.targetPlants), 0, 1000000),
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          };
      await updateDoc(doc(db, path), payload);
    } else {
      await setDoc(doc(db, path), {
        cropType,
        name: clampString(input.name, LIMITS.varietyName) || 'Unnamed Variety',
        color,
        itemType,
        category: clampString(input.category, LIMITS.category) || 'Other',
        defaultGermPct: clamp(Math.round(input.defaultGermPct), 1, 100),
        typicalDaysToSprout: clamp(Math.round(input.typicalDaysToSprout), 0, 365),
        typicalDaysToBloom: clamp(Math.round(input.typicalDaysToBloom), 0, 730),
        viabilityYears: clamp(Math.round(input.viabilityYears), 1, 15),
        targetPlants: clamp(Math.round(input.targetPlants), 0, 1000000),
        safetyBufferPct: clamp(Math.round(input.safetyBufferPct), 0, 100),
        notes: clampString(input.notes, LIMITS.notes),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateVarietyTarget(
  workspaceId: string,
  varietyId: string,
  targetPlants: number
) {
  const path = `workspaces/${workspaceId}/varieties/${varietyId}`;
  try {
    await updateDoc(doc(db, path), {
      targetPlants: clamp(Math.round(targetPlants), 0, 1000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeVariety(workspaceId: string, varietyId: string) {
  const path = `workspaces/${workspaceId}/varieties/${varietyId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Vendor Quotes
// -----------------------------------------------------------------------------
export async function saveVendorQuote(
  workspaceId: string,
  uid: string,
  input: {
    id?: string;
    varietyId: string;
    vendorId: string;
    packLabel: string;
    seedsPerPack: number;
    priceCents: number;
    seasonYear: number;
    inStock: boolean;
    source: string;
  },
  isUpdate: boolean
): Promise<string> {
  const id = input.id || createDocId('qte');
  const path = `workspaces/${workspaceId}/vendorQuotes/${id}`;
  const payload = {
    varietyId: input.varietyId,
    vendorId: input.vendorId,
    packLabel: clampString(input.packLabel, LIMITS.packLabel) || 'Packet',
    seedsPerPack: clamp(Math.round(input.seedsPerPack), 1, 10000000),
    priceCents: clamp(Math.round(input.priceCents), 0, 10000000),
    seasonYear: clamp(Math.round(input.seasonYear), 2000, 2100),
    inStock: Boolean(input.inStock),
    source: clampString(input.source, LIMITS.source),
    updatedAt: serverTimestamp(),
  };
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), payload);
    } else {
      await setDoc(doc(db, path), {
        ...payload,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function removeVendorQuote(workspaceId: string, quoteId: string) {
  const path = `workspaces/${workspaceId}/vendorQuotes/${quoteId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Seed Lots
// -----------------------------------------------------------------------------
export async function saveSeedLot(
  workspaceId: string,
  uid: string,
  input: {
    id?: string;
    varietyId: string;
    vendorId: string;
    orderId?: string;
    lotCode: string;
    purchaseDate: string;
    seasonYear: number;
    originalSeeds: number;
    leftoverSeeds: number;
    packCostCents: number;
    allocatedShippingCents: number;
    viabilityYear: number;
    storageLocation: string;
    notes: string;
  },
  isUpdate: boolean,
  isOwner: boolean
): Promise<string> {
  const id = input.id || createDocId('lot');
  const path = `workspaces/${workspaceId}/seedLots/${id}`;
  const currentYear = new Date().getFullYear();
  const originalSeeds = clamp(Math.round(input.originalSeeds), 0, 10000000);
  const leftoverSeeds = clamp(Math.round(input.leftoverSeeds), 0, 10000000);
  const packCostCents = clamp(Math.round(input.packCostCents), 0, 10000000);
  const allocatedShippingCents = clamp(Math.round(input.allocatedShippingCents), 0, 5000000);
  const viabilityYear = clamp(Math.round(input.viabilityYear), 2000, 2120);
  const costPerSeedCents =
    originalSeeds > 0 ? Math.round(((packCostCents + allocatedShippingCents) / originalSeeds) * 1000) / 1000 : 0;
  const status = computeLotStatus(leftoverSeeds, originalSeeds, viabilityYear, currentYear);

  try {
    if (isUpdate) {
      const payload = isOwner
        ? {
            varietyId: input.varietyId,
            vendorId: input.vendorId,
            orderId: clampString(input.orderId || '', 128),
            lotCode: clampString(input.lotCode, LIMITS.lotCode),
            purchaseDate: clampString(input.purchaseDate, LIMITS.date),
            seasonYear: clamp(Math.round(input.seasonYear), 2000, 2100),
            originalSeeds,
            leftoverSeeds,
            packCostCents,
            allocatedShippingCents,
            costPerSeedCents: clamp(costPerSeedCents, 0, 1000000),
            viabilityYear,
            status,
            storageLocation: clampString(input.storageLocation, LIMITS.storageLocation),
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          }
        : {
            leftoverSeeds,
            status,
            storageLocation: clampString(input.storageLocation, LIMITS.storageLocation),
            notes: clampString(input.notes, LIMITS.notes),
            updatedAt: serverTimestamp(),
          };
      await updateDoc(doc(db, path), payload);
    } else {
      await setDoc(doc(db, path), {
        varietyId: input.varietyId,
        vendorId: input.vendorId,
        orderId: clampString(input.orderId || '', 128),
        lotCode: clampString(input.lotCode, LIMITS.lotCode),
        purchaseDate: clampString(input.purchaseDate || todayIsoDate(), LIMITS.date),
        seasonYear: clamp(Math.round(input.seasonYear), 2000, 2100),
        originalSeeds,
        leftoverSeeds,
        packCostCents,
        allocatedShippingCents,
        costPerSeedCents: clamp(costPerSeedCents, 0, 1000000),
        viabilityYear,
        status,
        storageLocation: clampString(input.storageLocation, LIMITS.storageLocation),
        notes: clampString(input.notes, LIMITS.notes),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function removeSeedLot(workspaceId: string, lotId: string) {
  const path = `workspaces/${workspaceId}/seedLots/${lotId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Purchase Orders
// -----------------------------------------------------------------------------
export async function createPurchaseOrder(
  workspaceId: string,
  uid: string,
  input: {
    vendorId: string;
    vendorName: string;
    seasonYear: number;
    orderDate: string;
    status: OrderStatus;
    items: PurchaseOrderItem[];
    shippingCents: number;
    taxCents: number;
    invoiceRef: string;
    notes: string;
  }
): Promise<string> {
  const id = createDocId('ord');
  const path = `workspaces/${workspaceId}/purchaseOrders/${id}`;
  const cleanItems = input.items.slice(0, LIMITS.maxOrderItems);
  const subtotalCents = cleanItems.reduce((s, item) => s + Math.max(0, Math.round(item.lineTotalCents)), 0);
  const shippingCents = clamp(Math.round(input.shippingCents), 0, 5000000);
  const taxCents = clamp(Math.round(input.taxCents), 0, 10000000);
  const totalCents = subtotalCents + shippingCents + taxCents;

  try {
    await setDoc(doc(db, path), {
      vendorId: input.vendorId,
      vendorName: clampString(input.vendorName, LIMITS.vendorName) || 'Unknown Vendor',
      seasonYear: clamp(Math.round(input.seasonYear), 2000, 2100),
      orderDate: clampString(input.orderDate || todayIsoDate(), LIMITS.date),
      status: input.status,
      items: cleanItems,
      subtotalCents,
      shippingCents,
      taxCents,
      totalCents,
      invoiceRef: clampString(input.invoiceRef, LIMITS.invoiceRef),
      notes: clampString(input.notes, LIMITS.notes),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePurchaseOrderStatus(
  workspaceId: string,
  order: PurchaseOrder,
  status: OrderStatus,
  invoiceRef?: string,
  notes?: string
) {
  const path = `workspaces/${workspaceId}/purchaseOrders/${order.id}`;
  try {
    await updateDoc(doc(db, path), {
      status,
      invoiceRef: clampString(invoiceRef ?? order.invoiceRef, LIMITS.invoiceRef),
      notes: clampString(notes ?? order.notes, LIMITS.notes),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function receiveOrderAndCreateLots(
  workspaceId: string,
  uid: string,
  order: PurchaseOrder,
  varieties: Variety[]
) {
  const currentYear = new Date().getFullYear();
  const varMap = new Map(varieties.map((v) => [v.id, v]));
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'purchaseOrders', order.id), {
    status: 'received',
    updatedAt: serverTimestamp(),
  });

  const subtotal = Math.max(1, order.subtotalCents);
  order.items.forEach((item, idx) => {
    const totalSeeds = Math.max(1, item.seedsPerPack * item.quantity);
    const allocatedShipping =
      order.shippingCents > 0
        ? Math.round((item.lineTotalCents / subtotal) * order.shippingCents)
        : 0;
    const costPerSeedCents =
      Math.round(((item.lineTotalCents + allocatedShipping) / totalSeeds) * 1000) / 1000;
    const variety = varMap.get(item.varietyId);
    const viabilityYear = order.seasonYear + (variety?.viabilityYears || 3);
    const lotId = createDocId('lot');
    batch.set(doc(db, 'workspaces', workspaceId, 'seedLots', lotId), {
      varietyId: item.varietyId,
      vendorId: order.vendorId,
      orderId: order.id,
      lotCode: `${order.seasonYear}-${String(idx + 1).padStart(2, '0')}`,
      purchaseDate: order.orderDate || todayIsoDate(),
      seasonYear: order.seasonYear,
      originalSeeds: totalSeeds,
      leftoverSeeds: totalSeeds,
      packCostCents: Math.max(0, Math.round(item.lineTotalCents)),
      allocatedShippingCents: Math.max(0, allocatedShipping),
      costPerSeedCents: clamp(costPerSeedCents, 0, 1000000),
      viabilityYear: clamp(viabilityYear, 2000, 2120),
      status: computeLotStatus(totalSeeds, totalSeeds, viabilityYear, currentYear),
      storageLocation: 'Seed Cooler',
      notes: `Received from ${order.vendorName} (${item.quantity} × ${item.packLabel})`,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/purchaseOrders/${order.id}`);
  }
}

export async function removePurchaseOrder(workspaceId: string, orderId: string) {
  const path = `workspaces/${workspaceId}/purchaseOrders/${orderId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Growth Logs (atomically subtracts sown seeds from leftoverSeeds when creating!)
// -----------------------------------------------------------------------------
export async function createGrowthLog(
  workspaceId: string,
  user: User,
  memberName: string,
  lot: SeedLot,
  input: {
    trayLabel: string;
    dateSown: string;
    seedsSown: number;
    seedsSprouted: number;
    daysToSprout: number;
    daysToBloom: number;
    notes: string;
  },
  decrementInventory: boolean
): Promise<string> {
  const id = createDocId('log');
  const seedsSown = clamp(Math.round(input.seedsSown), 1, 1000000);
  const seedsSprouted = clamp(Math.round(input.seedsSprouted), 0, seedsSown);
  const germPct = Math.round((seedsSprouted / seedsSown) * 1000) / 10;

  const batch = writeBatch(db);
  batch.set(doc(db, 'workspaces', workspaceId, 'growthLogs', id), {
    seedLotId: lot.id,
    varietyId: lot.varietyId,
    trayLabel: clampString(input.trayLabel, LIMITS.trayLabel),
    dateSown: clampString(input.dateSown || todayIsoDate(), LIMITS.date),
    seedsSown,
    seedsSprouted,
    germPct: clamp(germPct, 0, 100),
    daysToSprout: clamp(Math.round(input.daysToSprout), 0, 365),
    daysToBloom: clamp(Math.round(input.daysToBloom), 0, 730),
    notes: clampString(input.notes, LIMITS.notes),
    createdBy: user.uid,
    loggedByName: clampString(memberName, LIMITS.displayName) || 'Grower',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (decrementInventory) {
    const newLeftover = Math.max(0, lot.leftoverSeeds - seedsSown);
    const status = computeLotStatus(
      newLeftover,
      lot.originalSeeds,
      lot.viabilityYear,
      new Date().getFullYear()
    );
    batch.update(doc(db, 'workspaces', workspaceId, 'seedLots', lot.id), {
      leftoverSeeds: newLeftover,
      status,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/growthLogs/${id}`);
  }
}

export async function updateGrowthLog(
  workspaceId: string,
  logId: string,
  input: {
    trayLabel: string;
    dateSown: string;
    seedsSown: number;
    seedsSprouted: number;
    daysToSprout: number;
    daysToBloom: number;
    notes: string;
  }
) {
  const path = `workspaces/${workspaceId}/growthLogs/${logId}`;
  const seedsSown = clamp(Math.round(input.seedsSown), 1, 1000000);
  const seedsSprouted = clamp(Math.round(input.seedsSprouted), 0, seedsSown);
  const germPct = Math.round((seedsSprouted / seedsSown) * 1000) / 10;

  try {
    await updateDoc(doc(db, path), {
      trayLabel: clampString(input.trayLabel, LIMITS.trayLabel),
      dateSown: clampString(input.dateSown, LIMITS.date),
      seedsSown,
      seedsSprouted,
      germPct: clamp(germPct, 0, 100),
      daysToSprout: clamp(Math.round(input.daysToSprout), 0, 365),
      daysToBloom: clamp(Math.round(input.daysToBloom), 0, 730),
      notes: clampString(input.notes, LIMITS.notes),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeGrowthLog(workspaceId: string, logId: string) {
  const path = `workspaces/${workspaceId}/growthLogs/${logId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Team Invites & Roles
// -----------------------------------------------------------------------------
export async function inviteTeamMember(
  workspace: Workspace,
  ownerUid: string,
  rawEmail: string,
  role: MemberRole
): Promise<string> {
  const email = rawEmail.trim().toLowerCase().slice(0, LIMITS.email);
  const inviteId = createDocId('inv');
  const path = `invites/${inviteId}`;
  try {
    await setDoc(doc(db, path), {
      workspaceId: workspace.id,
      workspaceName: clampString(workspace.name, LIMITS.workspaceName),
      ownerId: ownerUid,
      email,
      role,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeInvite(inviteId: string) {
  const path = `invites/${inviteId}`;
  try {
    await updateDoc(doc(db, path), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateMemberRole(
  workspaceId: string,
  memberUid: string,
  role: MemberRole,
  displayName: string
) {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, path), {
      role,
      displayName: clampString(displayName, LIMITS.displayName),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeMember(workspaceId: string, memberUid: string) {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Batch Google Sheet Historical Import
// -----------------------------------------------------------------------------
export interface SheetImportRow {
  cropType: string;
  varietyName: string;
  color: string;
  itemType: ItemType;
  category: string;
  vendorName: string;
  packLabel: string;
  seedsPerPack: number;
  quantity: number;
  priceCents: number;
  shippingCents: number;
  seasonYear: number;
  orderDate: string;
  germPct: number | null;
  daysToSprout: number | null;
  daysToBloom: number | null;
  notes: string;
}

export async function commitSheetImport(params: {
  workspaceId: string;
  uid: string;
  existingVendors: Vendor[];
  existingVarieties: Variety[];
  rows: SheetImportRow[];
  sourceName: string;
  createInventoryLots: boolean;
}): Promise<{ vendorsAdded: number; varietiesAdded: number; quotesAdded: number; ordersAdded: number; lotsAdded: number }> {
  const { workspaceId, uid, existingVendors, existingVarieties, rows, sourceName, createInventoryLots } = params;
  const vendorByName = new Map(existingVendors.map((v) => [v.name.trim().toLowerCase(), v.id]));
  const varietyByKey = new Map(
    existingVarieties.map((v) => [varietyDedupeKey(v.cropType, v.name, v.color, v.itemType), v.id])
  );

  const ops: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
  let vendorsAdded = 0;
  let varietiesAdded = 0;
  let quotesAdded = 0;
  let ordersAdded = 0;
  let lotsAdded = 0;

  const currentYear = new Date().getFullYear();
  const orderGroups = new Map<
    string,
    { vendorId: string; vendorName: string; seasonYear: number; orderDate: string; shippingCents: number; items: PurchaseOrderItem[] }
  >();

  for (const row of rows) {
    const vKey = row.vendorName.trim().toLowerCase();
    let vendorId = vendorByName.get(vKey);
    if (!vendorId) {
      vendorId = createDocId('vnd');
      vendorByName.set(vKey, vendorId);
      vendorsAdded++;
      ops.push({
        ref: doc(db, 'workspaces', workspaceId, 'vendors', vendorId),
        data: {
          name: clampString(row.vendorName, LIMITS.vendorName) || 'Unknown Vendor',
          website: '',
          flatShippingCents: clamp(Math.round(row.shippingCents), 0, 500000),
          freeShippingMinCents: 0,
          tiers: [],
          leadTimeDays: 7,
          notes: `Imported from ${clampString(sourceName, 120)}`,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    const itemType = getItemType({ itemType: row.itemType });
    const itemMeta = getItemTypeMeta(itemType);
    const varKey = varietyDedupeKey(row.cropType, row.varietyName, row.color, itemType);
    let varietyId = varietyByKey.get(varKey);
    if (!varietyId) {
      varietyId = createDocId('var');
      varietyByKey.set(varKey, varietyId);
      varietiesAdded++;
      ops.push({
        ref: doc(db, 'workspaces', workspaceId, 'varieties', varietyId),
        data: {
          cropType: clampString(row.cropType, LIMITS.cropType),
          name: clampString(row.varietyName, LIMITS.varietyName) || 'Unnamed Variety',
          color: clampString(row.color, LIMITS.color),
          itemType,
          category: clampString(row.category || 'Cut Flower — Annual', LIMITS.category),
          defaultGermPct: itemMeta.isSeed
            ? row.germPct !== null
              ? clamp(Math.round(row.germPct), 1, 100)
              : 80
            : 100,
          typicalDaysToSprout: row.daysToSprout !== null ? clamp(Math.round(row.daysToSprout), 0, 365) : 0,
          typicalDaysToBloom: row.daysToBloom !== null ? clamp(Math.round(row.daysToBloom), 0, 730) : 0,
          viabilityYears: itemMeta.isSeed ? 3 : 1,
          targetPlants: 0,
          safetyBufferPct: itemMeta.isSeed ? 15 : 10,
          notes: clampString(row.notes, LIMITS.notes),
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    const defaultPackText = `${row.seedsPerPack} ${
      row.seedsPerPack === 1 ? itemMeta.unit : itemMeta.unitPlural
    }`;
    const quoteId = createDocId('qte');
    quotesAdded++;
    ops.push({
      ref: doc(db, 'workspaces', workspaceId, 'vendorQuotes', quoteId),
      data: {
        varietyId,
        vendorId,
        packLabel: clampString(row.packLabel || defaultPackText, LIMITS.packLabel),
        seedsPerPack: clamp(Math.round(row.seedsPerPack), 1, 10000000),
        priceCents: clamp(Math.round(row.priceCents), 0, 10000000),
        seasonYear: clamp(Math.round(row.seasonYear), 2000, 2100),
        inStock: true,
        source: clampString(`Sheet: ${sourceName}`, LIMITS.source),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });

    const gKey = `${vendorId}|${row.seasonYear}|${row.orderDate || row.seasonYear}`;
    let group = orderGroups.get(gKey);
    if (!group) {
      group = {
        vendorId,
        vendorName: row.vendorName,
        seasonYear: row.seasonYear,
        orderDate: row.orderDate || `${row.seasonYear}-01-15`,
        shippingCents: 0,
        items: [],
      };
      orderGroups.set(gKey, group);
    }
    if (row.shippingCents > group.shippingCents) {
      group.shippingCents = row.shippingCents;
    }
    const lineTotalCents = row.priceCents * row.quantity;
    if (group.items.length < LIMITS.maxOrderItems) {
      group.items.push({
        varietyId,
        varietyName: clampString(
          formatVarietyLabel({ cropType: row.cropType, name: row.varietyName, color: row.color }),
          LIMITS.varietyName
        ),
        quoteId,
        packLabel: row.packLabel || `${row.seedsPerPack} seeds`,
        seedsPerPack: row.seedsPerPack,
        quantity: row.quantity,
        unitPriceCents: row.priceCents,
        lineTotalCents,
      });
    }

    if (createInventoryLots) {
      const totalSeeds = Math.max(1, row.seedsPerPack * row.quantity);
      const viabilityYear = row.seasonYear + 3;
      const leftover = row.seasonYear < currentYear - 1 ? 0 : totalSeeds;
      const costPerSeedCents = Math.round((lineTotalCents / totalSeeds) * 1000) / 1000;
      const lotId = createDocId('lot');
      lotsAdded++;
      ops.push({
        ref: doc(db, 'workspaces', workspaceId, 'seedLots', lotId),
        data: {
          varietyId,
          vendorId,
          orderId: '',
          lotCode: `IMP-${row.seasonYear}`,
          purchaseDate: clampString(row.orderDate || `${row.seasonYear}-01-15`, LIMITS.date),
          seasonYear: clamp(Math.round(row.seasonYear), 2000, 2100),
          originalSeeds: totalSeeds,
          leftoverSeeds: leftover,
          packCostCents: clamp(Math.round(lineTotalCents), 0, 10000000),
          allocatedShippingCents: 0,
          costPerSeedCents: clamp(costPerSeedCents, 0, 1000000),
          viabilityYear: clamp(viabilityYear, 2000, 2120),
          status: computeLotStatus(leftover, totalSeeds, viabilityYear, currentYear),
          storageLocation: 'Imported',
          notes: clampString(row.notes || `Imported from ${sourceName}`, LIMITS.notes),
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (const group of orderGroups.values()) {
    const orderId = createDocId('ord');
    const subtotalCents = group.items.reduce((s, i) => s + i.lineTotalCents, 0);
    ordersAdded++;
    ops.push({
      ref: doc(db, 'workspaces', workspaceId, 'purchaseOrders', orderId),
      data: {
        vendorId: group.vendorId,
        vendorName: clampString(group.vendorName, LIMITS.vendorName) || 'Vendor',
        seasonYear: clamp(Math.round(group.seasonYear), 2000, 2100),
        orderDate: clampString(group.orderDate, LIMITS.date),
        status: 'received',
        items: group.items,
        subtotalCents,
        shippingCents: clamp(Math.round(group.shippingCents), 0, 5000000),
        taxCents: 0,
        totalCents: subtotalCents + clamp(Math.round(group.shippingCents), 0, 5000000),
        invoiceRef: clampString(`Imported: ${sourceName}`, LIMITS.invoiceRef),
        notes: `Historical order imported from Google Sheet "${clampString(sourceName, 120)}"`,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  // Commit in chunks of 400 writes (well below Firestore's 500-op batch limit).
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      batch.set(op.ref, op.data);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/import`);
    }
  }

  return { vendorsAdded, varietiesAdded, quotesAdded, ordersAdded, lotsAdded };
}
