"""Coordinate schema changes across service processes and maintenance commands."""

from contextlib import contextmanager

from sqlalchemy import text
from sqlalchemy.engine import Connection

PROTECTED_DATABASES = {
    "mysql", "sys", "information_schema", "performance_schema", "sentinel_snapshot",
}


class SchemaConflict(RuntimeError):
    """The schema or migration target requires manual review."""


def check_database(conn: Connection) -> str:
    database = conn.exec_driver_sql("SELECT DATABASE()").scalar_one()
    if not database or database != conn.engine.url.database:
        raise SchemaConflict("实际连接库名与目标不一致")
    return database


@contextmanager
def schema_lock(conn: Connection):
    """Keep the MySQL session lock across DDL commits on this connection."""
    if conn.dialect.name != "mysql":
        yield
        return
    if check_database(conn).lower() in PROTECTED_DATABASES:
        raise SchemaConflict("禁止修改该数据库")

    name = conn.scalar(text("SELECT CONCAT('sentinel:', LEFT(SHA2(DATABASE(), 256), 48))"))
    if conn.scalar(text("SELECT GET_LOCK(:name, 30)"), {"name": name}) != 1:
        raise SchemaConflict("获取数据库结构锁超时或失败，请稍后重试")
    try:
        yield
    finally:
        # Returning a connection to the pool does not release MySQL named locks.
        try:
            conn.execute(text("SELECT RELEASE_LOCK(:name)"), {"name": name})
        except BaseException:
            conn.invalidate()
            raise
