import pytest
from sqlalchemy import Column, MetaData, Table, Uuid, create_engine, inspect

from pub.migrate_device_images import SchemaConflict, migrate
from pub.models.device import DeviceInst, DeviceInstImage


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
        assert [c["name"] for c in inspect(conn).get_columns(partial.name)] == ["id"]
