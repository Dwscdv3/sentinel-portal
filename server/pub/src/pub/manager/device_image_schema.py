"""Read-only compatibility checks for device tables shared across branches."""

from sqlalchemy import inspect
from sqlalchemy.engine import Connection

from pub.manager.schema import SchemaConflict
from pub.models.device import DeviceInst, DeviceInstImage


def check_device_images(conn: Connection, *, allow_empty: bool = False) -> bool:
    """Validate without DDL. Return True if the ORM still needs to create the table."""
    inspector = inspect(conn)
    parent = DeviceInst.__table__
    table = DeviceInstImage.__table__
    missing = not inspector.has_table(table.name)
    if not inspector.has_table(parent.name):
        if allow_empty and missing:
            return True
        raise SchemaConflict("缺少设备表，请先初始化业务库")
    pk = inspector.get_pk_constraint(parent.name)["constrained_columns"]
    columns = {c["name"]: c for c in inspector.get_columns(parent.name)}
    if pk != parent.primary_key.columns.keys() or getattr(columns["id"]["type"], "length", None) != 32:
        raise SchemaConflict("设备表主键与图片表的设备引用不兼容")
    if missing:
        return True

    if inspector.get_pk_constraint(table.name)["constrained_columns"] != table.primary_key.columns.keys():
        raise SchemaConflict("图片表主键不兼容")
    columns = {c["name"]: c for c in inspector.get_columns(table.name)}
    indexes = inspector.get_indexes(table.name)
    unique = inspector.get_unique_constraints(table.name) + [idx for idx in indexes if idx["unique"]]
    for field in table.columns:
        actual = columns.get(field.name)
        if (
            not actual or actual["nullable"] != field.nullable
            or actual["type"].compile(dialect=conn.dialect) != field.type.compile(dialect=conn.dialect)
        ):
            raise SchemaConflict(f"图片表字段缺失或不兼容 {field.name}")
        if field.unique and not any(idx["column_names"] == [field.name] for idx in unique):
            raise SchemaConflict(f"图片表缺少唯一约束 {field.name}")
        if field.index and not field.primary_key and not any(
            idx["column_names"][:1] == [field.name] for idx in indexes
        ):
            raise SchemaConflict(f"图片表缺少索引 {field.name}")

    foreign_keys = inspector.get_foreign_keys(table.name)
    for fk in table.foreign_keys:
        if not any(
            item["constrained_columns"] == [fk.parent.name]
            and item["referred_table"] == fk.column.table.name
            and item["referred_columns"] == [fk.column.name]
            and item["options"].get("ondelete") == fk.ondelete
            for item in foreign_keys
        ):
            raise SchemaConflict(f"图片表外键缺失或不兼容 {fk.parent.name}")
    return False
