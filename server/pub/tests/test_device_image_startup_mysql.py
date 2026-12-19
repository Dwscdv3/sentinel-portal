"""Opt in with SENTINEL_IMAGE_TEST_URL pointing to an empty disposable MySQL database."""

import asyncio
import os

import pytest
from sqlalchemy import create_engine, inspect, make_url

from pub.manager.mysql_manager import DatabaseManager
from pub.migrate_device_images import SchemaConflict, migrate
from pub.models.device import DeviceInst, DeviceInstImage


@pytest.mark.asyncio
async def test_concurrent_startup_and_conflict():
    raw = os.getenv("SENTINEL_IMAGE_TEST_URL")
    if not raw:
        pytest.skip("requires an isolated MySQL instance")
    url = make_url(raw)
    if (
        url.get_backend_name() != "mysql"
        or url.host != "127.0.0.1"
        or url.database != "sentinel_image_test"
        or url.query
    ):
        pytest.fail("test requires the disposable local sentinel_image_test database")

    engine = create_engine(url.set(drivername="mysql+pymysql"), hide_parameters=True)
    async_url = url.set(drivername="mysql+aiomysql").render_as_string(hide_password=False)

    async def start():
        manager = DatabaseManager()
        try:
            await manager.init(async_url)
            await manager.ensure_schema()
        finally:
            await manager.close()

    try:
        with engine.begin() as conn:
            if (
                conn.exec_driver_sql("SELECT DATABASE()").scalar_one() != url.database
                or inspect(conn).get_table_names()
            ):
                pytest.fail("test requires an empty database")
            DeviceInst.__table__.create(conn)
            assert migrate(conn)

        await asyncio.gather(*(start() for _ in range(4)))
        with engine.begin() as conn:
            assert not migrate(conn)
            assert inspect(conn).has_table("notification_delivery")
            conn.exec_driver_sql("ALTER TABLE device_inst_image ADD branch_note VARCHAR(40)")
            conn.exec_driver_sql("CREATE INDEX branch_idx ON device_inst_image (branch_note)")

        await start()
        with engine.begin() as conn:
            assert not migrate(conn)
            indexes = inspect(conn).get_indexes(DeviceInstImage.__tablename__)
            assert any(i["name"] == "branch_idx" for i in indexes)
            conn.exec_driver_sql("ALTER TABLE device_inst_image RENAME COLUMN sort_order TO branch_order")

        with pytest.raises(SchemaConflict, match="sort_order"):
            await start()
        with engine.connect() as conn:
            names = {c["name"] for c in inspect(conn).get_columns(DeviceInstImage.__tablename__)}
            assert "branch_order" in names
            assert "sort_order" not in names
    finally:
        engine.dispose()
