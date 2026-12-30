"""
Concurrency-safe shared idempotency helper for manual, voice, receipt, and import.

Uses PostgreSQL `INSERT ... ON CONFLICT DO NOTHING RETURNING id` inside the
SAME transaction as domain inserts:
- Winner inserts domain rows, updates resource_ids, commits atomically.
- Failure rolls back BOTH domain rows AND the idempotency claim (zero orphans).
- Losing concurrent request/retry never creates resources and reads the
  winning request's committed resource_ids.
"""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models.entities import IdempotencyKey

IdempotencySource = Literal["manual", "voice", "receipt", "import"]
ResourceType = Literal["expense", "expense_batch", "receipt"]


@dataclass(frozen=True)
class IdempotencyClaim:
    won: bool
    record_id: UUID
    existing_status: str | None = None
    existing_resource_ids: list[str] | None = None


def claim_idempotency_key(
    db: Session,
    *,
    user_id: UUID,
    entry_source: IdempotencySource,
    idempotency_key: str,
    resource_type: ResourceType,
    status: Literal["completed", "cancelled"] = "completed",
) -> IdempotencyClaim:
    """
    Atomically claim (user_id, entry_source, idempotency_key) inside the caller's
    open transaction. Caller MUST commit after inserting domain rows (or rollback
    on error so zero orphaned claims remain).
    """
    key = idempotency_key.strip()
    dialect = db.bind.dialect.name if db.bind is not None else "postgresql"

    if dialect == "postgresql":
        stmt = (
            pg_insert(IdempotencyKey)
            .values(
                user_id=user_id,
                entry_source=entry_source,
                idempotency_key=key,
                resource_type=resource_type,
                resource_ids=[],
                status=status,
            )
            .on_conflict_do_nothing(
                index_elements=["user_id", "entry_source", "idempotency_key"]
            )
            .returning(IdempotencyKey.id)
        )
        claimed_id = db.scalar(stmt)
        if claimed_id is not None:
            return IdempotencyClaim(won=True, record_id=claimed_id)
    else:
        stmt = (
            sqlite_insert(IdempotencyKey)
            .values(
                user_id=user_id,
                entry_source=entry_source,
                idempotency_key=key,
                resource_type=resource_type,
                resource_ids=[],
                status=status,
            )
            .on_conflict_do_nothing(
                index_elements=["user_id", "entry_source", "idempotency_key"]
            )
            .returning(IdempotencyKey.id)
        )
        claimed_id = db.scalar(stmt)
        if claimed_id is not None:
            return IdempotencyClaim(won=True, record_id=claimed_id)

    existing = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.user_id == user_id,
            IdempotencyKey.entry_source == entry_source,
            IdempotencyKey.idempotency_key == key,
        )
    )
    assert existing is not None
    return IdempotencyClaim(
        won=False,
        record_id=existing.id,
        existing_status=existing.status,
        existing_resource_ids=list(existing.resource_ids or []),
    )


def finalize_idempotency_claim(
    db: Session,
    claim_id: UUID,
    resource_ids: list[UUID],
) -> None:
    """Attach created resource UUIDs to the winning claim before commit."""
    rec = db.get(IdempotencyKey, claim_id)
    if rec is not None:
        rec.resource_ids = [str(rid) for rid in resource_ids]
        db.flush()
