# SeedLedger Security Specification

## 1. Data Invariants

1. **Workspace Isolation**: Every vendor, variety, quote, seed lot, purchase order, and growth log lives under `/workspaces/{workspaceId}` and is readable/writable only by current verified members listed in `/workspaces/{workspaceId}/members/{request.auth.uid}`.
2. **RBAC Role Integrity**: Only workspace `owner`s may update workspace settings, manage staff invites, delete records, or promote/remove members. Self-joining via `/workspaces/{workspaceId}/members/{uid}` is strictly restricted to either (a) bootstrapping a brand-new workspace where `getAfter(workspace).ownerId == request.auth.uid`, or (b) claiming a pending `/invites/{inviteId}` whose lowercase `email` matches `request.auth.token.email` (`email_verified == true`) and adopting its exact `role`.
3. **PII Isolation**: `/users/{userId}` is accessible exclusively by `request.auth.uid == userId`. `/invites/{inviteId}` is readable/listable exclusively by the invited verified email owner or the workspace `ownerId`.
4. **Immutable Ownership & Timestamps**: `ownerId`, `createdBy`, `createdAt`, and `workspaceId` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Strict Schemas & Bounded Sizes**: Every document validates required/allowed keys (`hasAll` + `hasOnly`), string `.size()` limits, numeric bounds, valid document ID regex `^[a-zA-Z0-9_\-]+$`, and bounded arrays (`tiers <= 12`, `items <= 100`).
6. **Terminal Order Locking**: `purchaseOrders` with `status == 'received'` or `'cancelled'` cannot be mutated by `staff` (only `owner` can make administrative corrections).

## 2. The "Dirty Dozen" Attack Payloads

1. Unauthenticated read of `/workspaces/ws1/seedLots/lot1`.
2. Unverified email user (`email_verified: false`) attempting to create a workspace or claim an invite matching an owner's email.
3. Staff user attempting to delete a `seedLot` or `purchaseOrder`.
4. Staff user attempting to update `/workspaces/ws1/members/{uid}` to escalate `role` from `'staff'` to `'owner'`.
5. Outsider (non-member) listing `/workspaces/ws1/vendors`.
6. Outsider reading another user's `/users/{otherUid}` profile.
7. Shadow field injection: creating a `vendor` containing extra field `isVerified: true`.
8. Identity spoofing: creating a `growthLog` with `createdBy` set to another user's UID.
9. Value poisoning: updating `seedLot.leftoverSeeds` to a negative number or a string.
10. ID poisoning: creating a document with a 300-character ID containing invalid symbols.
11. Timestamp spoofing: setting `createdAt` or `updatedAt` to a past client timestamp.
12. Terminal state bypass: staff modifying a `purchaseOrder` after `status` becomes `'received'`.
