# Firestore Security Specification (Phase 0 & Red Team Audit)

## 1. Data Invariants
- Every record in `station_records`, `fallen_cane_records`, `station_config`, and `app_meta` MUST belong to a verified authenticated Google user (`request.auth.token.email_verified == true`) and carry an immutable `ownerUid == request.auth.uid`.
- No record ID may exceed 128 chars or contain path-traversal characters (`^[a-zA-Z0-9_-]+$`).
- All image fields (`scaleImageUrl`, `craneImageUrl`, `imageUrl`) are strictly bounded to `<= 260000` chars so every Firestore document remains safely under the 1 MiB limit.
- Server timestamps (`serverCreatedAt`, `serverUpdatedAt`) must strictly equal `request.time` on writes; `serverCreatedAt` and `ownerUid` are immutable after creation.
- List queries NEVER allow blanket reads (`isSignedIn()`). Every `allow list` rule explicitly evaluates `isAdminEmail()` (`rscsurvey345@gmail.com` with `email_verified == true`) or `resource.data.ownerUid == request.auth.uid` or verified email membership in `resource.data.authorizedEmails`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/list** on `/station_records` (`auth == null`).
2. **Unverified email write** (`auth.token.email_verified == false`, even if email matches admin).
3. **Spoofed `ownerUid`** on create (`incoming().ownerUid != request.auth.uid`).
4. **Shadow/Ghost Field injection** (`isAdmin: true` or `extraField: "hack"` rejected by `keys().hasOnly(...)`).
5. **Client timestamp forgery** on create (`incoming().serverCreatedAt != request.time`).
6. **Mutating immutable `ownerUid` or `serverCreatedAt`** on update.
7. **ID Poisoning** (`/station_records/invalid$id` or 200-char ID rejected by `isValidId`).
8. **Image payload overflow / Denial of Wallet** (`scaleImageUrl` > 260000 chars).
9. **Malformed `dateStr`** (`"2026/12/03"` or `"today"` rejected by regex `^\d{4}-\d{2}-\d{2}$`).
10. **Unbounded array injection** (`statuses` with 0 items or 15 items, or `authorizedEmails` > 20 items).
11. **Non-owner unauthorized read/update/delete** by unrelated `@gmail.com` account not in `authorizedEmails`.
12. **Blanket `list` on `/station_config` or `/app_meta`** (explicitly `allow list: if false`).
