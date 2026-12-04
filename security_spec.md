# Firestore Security Specification (Direct No-Login Operational Mode)

## 1. Data Invariants
- Per explicit user request, field operators access and save station reports directly without Google Sign-In.
- No PII fields (`email`, `uid`, `phone`, `address`) are stored or exposed in any Firestore collection.
- Every document ID must pass `isValidId()` (`^[a-zA-Z0-9_-]+$`, length `1..128`).
- Every write must pass strict schema validation (`keys().hasAll(...) && keys().hasOnly(...)`), field size limits (`scaleImageUrl`, `craneImageUrl`, `imageUrl <= 260000` chars), date regex (`^\d{4}-\d{2}-\d{2}$`), and server timestamp verification (`serverCreatedAt == request.time`, `serverUpdatedAt == request.time`).
- `station_config` and `app_meta` disallow `list` (`allow list: if false`) and `delete` (`allow delete: if false`), permitting only targeted document IDs (`default` and `migration_v1`).

## 2. Attack Payloads (Expected: PERMISSION_DENIED)
1. **Shadow/Ghost Field injection** (`isAdmin: true` or `extra: "hack"` rejected by `keys().hasOnly(...)`).
2. **Client timestamp forgery** on create (`incoming().serverCreatedAt != request.time`).
3. **Mutating immutable `id` or `serverCreatedAt`** on update.
4. **ID Poisoning** (`/station_records/invalid$id` or >128-char ID rejected by `isValidId`).
5. **Image payload overflow / Denial of Wallet** (`scaleImageUrl` > 260000 chars).
6. **Malformed `dateStr`** (`"2026/12/03"` rejected by regex `^\d{4}-\d{2}-\d{2}$`).
7. **Out-of-bounds `buddhistYear`** (`1999` or `3000` rejected by `2500..2700`).
8. **Unbounded array injection** (`statuses` with 0 items or >10 items).
9. **Wrong document ID in `station_config`** (`station_config/other` rejected).
10. **Blanket `list` on `/station_config` or `/app_meta`** (explicitly `allow list: if false`).
11. **Delete on `/station_config` or `/app_meta`** (explicitly `allow delete: if false`).
12. **Arbitrary unknown collection read/write** (rejected by global `/{document=**}` default-deny).
