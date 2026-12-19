from unittest.mock import Mock

import pytest
from sqlalchemy import Column, MetaData, Table, Uuid, create_engine, inspect

from pub.manager.mysql_manager import bootstrap
from pub.manager.schema import schema_lock
from pub.migrate_device_images import SchemaConflict, migrate
from pub.models import Base
from pub.models.device import DeviceInst, DeviceInstImage


def test_startup_defers_creation_to_orm(monkeypatch):
    with create_engine("sqlite://").begin() as conn:
        DeviceInst.__table__.create(conn)
        create_all = Mock()
        monkeypatch.setattr(Base.metadata, "create_all", create_all)
        bootstrap(conn)
        create_all.assert_called_once_with(conn)
        assert not inspect(conn).has_table(DeviceInstImage.__tablename__)


def test_check_create_and_repeat_without_other_branches():
    with create_engine("sqlite://").begin() as conn:
        with pytest.raises(SchemaConflict, match="缺少设备表"):
            migrate(conn, apply=True)
        DeviceInst.__table__.create(conn)
        assert migrate(conn)
        assert not inspect(conn).has_table("device_inst_image")
        assert migrate(conn, apply=True)
        assert not migrate(conn, apply=True)
        assert not migrate(conn)
        assert set(inspect(conn).get_table_names()) == {"device_inst", "device_inst_image"}


def test_incompatible_table_is_not_overwritten():
    with create_engine("sqlite://").begin() as conn:
        DeviceInst.__table__.create(conn)
        partial = Table(
            DeviceInstImage.__tablename__, MetaData(), Column("id", Uuid, primary_key=True)
        )
        partial.create(conn)
        with pytest.raises(SchemaConflict, match="device_inst_id"):
            migrate(conn, apply=True)
        with pytest.raises(SchemaConflict, match="device_inst_id"):
            bootstrap(conn)
        assert [c["name"] for c in inspect(conn).get_columns(partial.name)] == ["id"]
        assert set(inspect(conn).get_table_names()) == {"device_inst", "device_inst_image"}


def test_startup_rejects_orphan_image_table_before_creating_parent():
    with create_engine("sqlite://").begin() as conn:
        DeviceInstImage.__table__.create(conn)
        with pytest.raises(SchemaConflict, match="缺少设备表"):
            bootstrap(conn)
        assert inspect(conn).get_table_names() == ["device_inst_image"]


def mysql_connection(database="test_db"):
    conn = Mock()
    conn.dialect.name = "mysql"
    conn.engine.url.database = database
    conn.exec_driver_sql.return_value.scalar_one.return_value = database
    return conn


@pytest.mark.parametrize("database", ["performance_schema", "mysql", "SYS", "information_schema"])
def test_startup_rejects_protected_database_before_ddl(database):
    conn = mysql_connection(database)
    with pytest.raises(SchemaConflict, match="禁止修改"):
        bootstrap(conn)
    conn.execute.assert_not_called()


def test_startup_rejects_unexpected_database():
    conn = mysql_connection()
    conn.exec_driver_sql.return_value.scalar_one.return_value = "other_db"
    with pytest.raises(SchemaConflict, match="目标不一致"):
        bootstrap(conn)
    conn.execute.assert_not_called()


def test_startup_stops_on_lock_timeout():
    conn = mysql_connection()
    conn.scalar.side_effect = ["lock_name", 0]
    with pytest.raises(SchemaConflict, match="结构锁"):
        bootstrap(conn)
    conn.execute.assert_not_called()


def test_lock_released_after_conflict():
    conn = mysql_connection()
    conn.scalar.side_effect = ["lock_name", 1]
    with pytest.raises(SchemaConflict, match="冲突"):
        with schema_lock(conn):
            raise SchemaConflict("冲突")
    assert "RELEASE_LOCK" in str(conn.execute.call_args.args[0])
    assert conn.execute.call_args.args[1] == {"name": "lock_name"}
