"""Owned records and ordered durable events; all changes use database transactions."""

from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from .contracts import Principal, digest
from .stage_timing import measure


class TimedConnection(AsyncConnection):
    async def execute(self, *args, **kwargs):
        with measure("db_query_ms"):
            return await super().execute(*args, **kwargs)


class Store:
    def __init__(self, dsn: str):
        self.pool = AsyncConnectionPool(
            dsn, open=False, min_size=1, max_size=12, connection_class=TimedConnection,
            kwargs={"autocommit": True, "row_factory": dict_row}
        )

    async def migrate(self):
        async with self.pool.connection() as conn, conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock(1847091010)")
            await conn.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))

    @asynccontextmanager
    async def connection(self):
        async with AsyncExitStack() as stack:
            with measure("db_pool_ms"):
                conn = await stack.enter_async_context(self.pool.connection())
            yield conn

    @asynccontextmanager
    async def transaction(self, principal: Principal, key: str):
        async with self.connection() as conn, conn.transaction():
            # Serialize short mutations for an owner, even when operations use different
            # idempotency/run keys. No remote work is performed while holding this lock.
            with measure("db_lock_ms"):
                await conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtextextended(%s,16))", (":".join(principal.key),)
                )
                await conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtextextended(%s,17))", (":".join((*principal.key, key)),)
                )
            yield conn

    async def get(self, principal: Principal, kind: str, rid: str, conn=None):
        if conn is None:
            async with self.connection() as conn:
                return await self.get(principal, kind, rid, conn)
        with measure("db_read_ms"):
            row = await (
                await conn.execute(
                    "SELECT id,revision,payload,created_at,updated_at FROM agent_runtime.harness_records "
                    "WHERE kind=%s AND id=%s AND organization_id=%s AND actor_id=%s",
                    (kind, rid, *principal.key),
                )
            ).fetchone()
        if not row:
            raise HTTPException(404, "Resource not found")
        return {
            **row["payload"],
            "id": str(row["id"]),
            "revision": row["revision"],
            "created_at": row["created_at"].isoformat(),
            "updated_at": row["updated_at"].isoformat(),
        }

    async def citation_evidence(self, principal: Principal, evidence_id: str):
        async with self.connection() as conn:
            row = await (await conn.execute(
                """SELECT payload->'evidence'->%s::text AS candidate FROM agent_runtime.harness_records
                   WHERE kind='run' AND organization_id=%s AND actor_id=%s
                   AND coalesce(payload->>'session_deleted','false') <> 'true'
                   AND payload->'evidence' ? %s ORDER BY updated_at DESC LIMIT 1""",
                (evidence_id, *principal.key, evidence_id),
            )).fetchone()
        return row["candidate"] if row else None

    async def list(self, principal: Principal, kind: str, limit: int = 100):
        async with self.pool.connection() as conn:
            rows = await (
                await conn.execute(
                    "SELECT id FROM agent_runtime.harness_records WHERE kind=%s AND organization_id=%s "
                    "AND actor_id=%s AND coalesce(payload->>'session_deleted','false') <> 'true' ORDER BY updated_at DESC LIMIT %s",
                    (kind, *principal.key, min(limit, 200)),
                )
            ).fetchall()
            return [await self.get(principal, kind, str(row["id"]), conn) for row in rows]

    async def page(self, principal: Principal, kind: str, *, cursor=None, limit=50):
        """Owner-bound keyset pagination; callers can walk the entire collection."""
        import base64
        import json

        if type(limit) is not int or not 1 <= limit <= 100:
            raise HTTPException(422, "INVALID_PAGE_LIMIT")
        after = None
        if cursor:
            try:
                value = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
                if value["owner"] != list(principal.key) or value["kind"] != kind:
                    raise ValueError()
                from uuid import UUID
                after = str(UUID(value["id"]))
            except (ValueError, KeyError, TypeError, AttributeError):
                raise HTTPException(400, "INVALID_RECORD_CURSOR") from None
        async with self.connection() as conn:
            rows = await (await conn.execute(
                "SELECT id FROM agent_runtime.harness_records WHERE kind=%s AND organization_id=%s "
                "AND actor_id=%s AND (%s::uuid IS NULL OR id>%s::uuid) ORDER BY id LIMIT %s",
                (kind, *principal.key, after, after, limit + 1),
            )).fetchall()
            items = [await self.get(principal, kind, str(row["id"]), conn) for row in rows[:limit]]
        next_cursor = None
        if len(rows) > limit:
            value = {"owner": list(principal.key), "kind": kind, "id": items[-1]["id"]}
            next_cursor = base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
        return {"items": items, "next_cursor": next_cursor}

    async def create(self, principal: Principal, kind: str, payload: dict, conn, rid=None):
        rid = rid or str(uuid4())
        await conn.execute(
            "INSERT INTO agent_runtime.harness_records(kind,id,organization_id,actor_id,payload) "
            "VALUES(%s,%s,%s,%s,%s)",
            (kind, rid, *principal.key, Jsonb(payload)),
        )
        return await self.get(principal, kind, rid, conn)

    async def update(self, principal: Principal, kind: str, record: dict, conn):
        payload = {k: v for k, v in record.items() if k not in {"id", "revision", "created_at", "updated_at"}}
        with measure("db_write_ms"):
            result = await conn.execute(
                "UPDATE agent_runtime.harness_records SET payload=%s,revision=revision+1,updated_at=now() "
                "WHERE kind=%s AND id=%s AND organization_id=%s AND actor_id=%s AND revision=%s",
                (Jsonb(payload), kind, record["id"], *principal.key, record["revision"]),
            )
        if result.rowcount != 1:
            raise HTTPException(409, "Resource revision changed")
        return await self.get(principal, kind, record["id"], conn)

    async def once(self, principal, operation, key, request, callback):
        if not key or len(key) > 200:
            raise HTTPException(400, "Idempotency-Key is required")
        async with self.transaction(principal, f"{operation}:{key}") as conn:
            row = await (
                await conn.execute(
                    "SELECT request_hash,response FROM agent_runtime.harness_idempotency "
                    "WHERE organization_id=%s AND actor_id=%s AND operation=%s AND key=%s",
                    (*principal.key, operation, key),
                )
            ).fetchone()
            if row:
                if row["request_hash"] != digest(request):
                    raise HTTPException(409, "Idempotency key was used with different input")
                return row["response"]
            response = await callback(conn)
            await conn.execute(
                "INSERT INTO agent_runtime.harness_idempotency VALUES(%s,%s,%s,%s,%s,%s,now())",
                (*principal.key, operation, key, digest(request), Jsonb(response)),
            )
            return response

    async def event(self, principal, run_id, kind, payload, conn, key=None):
        await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,18))", (str(run_id),))
        await conn.execute(
            "INSERT INTO agent_runtime.harness_events(run_id,organization_id,actor_id,event_key,kind,payload) "
            "VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(run_id,event_key) DO NOTHING",
            (run_id, *principal.key, key or str(uuid4()), kind, Jsonb(payload)),
        )
        await conn.execute("SELECT pg_notify('aird_harness_events', %s)", (str(run_id),))

    async def events(self, principal, run_id, after=0):
        await self.get(principal, "run", run_id)
        async with self.pool.connection() as conn:
            if after:
                cursor = await (
                    await conn.execute(
                        "SELECT run_id FROM agent_runtime.harness_events WHERE seq=%s", (after,)
                    )
                ).fetchone()
                if not cursor or str(cursor["run_id"]) != str(run_id):
                    raise HTTPException(409, "Event cursor belongs to a different run")
            rows = await (
                await conn.execute(
                    "SELECT * FROM agent_runtime.harness_events WHERE run_id=%s "
                    "AND organization_id=%s AND actor_id=%s AND seq>%s ORDER BY seq LIMIT 200",
                    (run_id, *principal.key, after),
                )
            ).fetchall()
        return [
            {
                "schemaVersion": 1,
                "seq": row["seq"],
                "runId": str(row["run_id"]),
                "type": row["kind"],
                "timestamp": row["created_at"].isoformat(),
                "payload": row["payload"],
            }
            for row in rows
        ]
