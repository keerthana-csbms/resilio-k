"""Async database session management using SQLAlchemy 2.0 and asyncpg."""

from typing import AsyncGenerator
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import declarative_base

from app.config import settings


def _normalize_async_db_url(url: str) -> str:
    """Ensures standard postgresql:// URLs use the asyncpg driver for AsyncEngine."""
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+asyncpg://", 1)
    return url


def _prepare_engine_args(url: str):
    """Cloud databases (Neon, Supabase) hand out URLs with ?sslmode=require.
    asyncpg does not understand that parameter, so translate it."""
    from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

    url = _normalize_async_db_url(url)
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    connect_args = {}
    sslmode = query.pop("sslmode", None)
    query.pop("channel_binding", None)
    if sslmode and sslmode != "disable":
        connect_args["ssl"] = True
    if "supabase" in (parts.hostname or "") or "pooler" in (parts.hostname or ""):
        connect_args["statement_cache_size"] = 0  # needed behind pgbouncer
    clean = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return clean, connect_args


_db_url, _connect_args = _prepare_engine_args(settings.DATABASE_URL)
DATABASE_URL_CLEAN = _db_url
DATABASE_CONNECT_ARGS = _connect_args

engine = create_async_engine(
    _db_url,
    echo=settings.DEBUG,
    future=True,
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=5,
    connect_args=_connect_args,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)

Base = declarative_base()


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependency that provides an asynchronous database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            if session.in_transaction():
                await session.commit()
        except Exception:
            if session.in_transaction():
                await session.rollback()
            raise
        finally:
            await session.close()
