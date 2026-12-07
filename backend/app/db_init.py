"""First-run database setup so a non-technical deploy 'just works'.

If the `users` table does not exist yet, run the SQL files in db_init/ (schema + demo data).
Afterwards, if ADMIN_PASSWORD is set, make sure the seeded admins use it.
"""

import logging
from pathlib import Path

import asyncpg

from app.auth import get_password_hash
from app.config import settings
from app.database import DATABASE_CONNECT_ARGS, DATABASE_URL_CLEAN

logger = logging.getLogger("resilio.db_init")
SQL_DIR = Path(__file__).resolve().parents[1] / "db_init"
SQL_FILES = ["01_init_postgis.sql", "02_seed_zones_shelters.sql", "03_spatial_queries.sql"]


def _asyncpg_dsn() -> str:
    return DATABASE_URL_CLEAN.replace("postgresql+asyncpg://", "postgresql://", 1)


async def init_database() -> None:
    if not settings.AUTO_INIT_DB:
        return
    try:
        conn = await asyncpg.connect(_asyncpg_dsn(), **DATABASE_CONNECT_ARGS)
    except Exception as exc:  # database unreachable: app still starts, requests will show the error
        logger.error("Auto-init skipped, cannot connect to database: %s", exc)
        return

    try:
        exists = await conn.fetchval("SELECT to_regclass('public.users') IS NOT NULL")
        if not exists:
            logger.info("Empty database detected. Creating tables and demo data...")
            for name in SQL_FILES:
                path = SQL_DIR / name
                if not path.exists():
                    logger.warning("Missing %s, skipping", path)
                    continue
                await conn.execute(path.read_text(encoding="utf-8"))
                logger.info("Applied %s", name)
        else:
            logger.info("Database already initialised.")

        # Idempotent add-on migrations run on every start (safe to repeat).
        migration = SQL_DIR / "04_incident_reports.sql"
        if migration.exists():
            await conn.execute(migration.read_text(encoding="utf-8"))

        if settings.ADMIN_PASSWORD:
            hashed = get_password_hash(settings.ADMIN_PASSWORD)
            await conn.execute(
                "UPDATE users SET password_hash = $1 WHERE role = 'ADMIN'", hashed
            )
            logger.info("Admin password synced from ADMIN_PASSWORD.")
    except Exception as exc:
        logger.exception("Database auto-init failed: %s", exc)
    finally:
        await conn.close()
