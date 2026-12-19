"""Check or create the device image table independently of other feature branches."""

import argparse
import os
import sys

from sqlalchemy import create_engine, inspect, make_url
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError

from pub.models.device import DeviceInst, DeviceInstImage


class SchemaConflict(Exception):
    """Existing structures must be reviewed before continuing."""


def migrate(conn: Connection, *, apply: bool = False) -> bool:
    """Return whether the image table needs creation. Never rewrite an existing table."""
    inspector = inspect(conn)
    parent = DeviceInst.__tablename__
    table = DeviceInstImage.__table__
    if not inspector.has_table(parent):
        raise SchemaConflict("缺少设备表，请先初始化业务库")
    pk = inspector.get_pk_constraint(parent)["constrained_columns"]
    columns = {c["name"]: c for c in inspector.get_columns(parent)}
    if pk != ["id"] or getattr(columns["id"]["type"], "length", None) != 32:
        raise SchemaConflict("设备表主键与图片表的设备引用不兼容")

    missing = not inspector.has_table(table.name)
    if missing:
        if not apply:
            return True
        table.create(conn, checkfirst=True)
        inspector = inspect(conn)

    if inspector.get_pk_constraint(table.name)["constrained_columns"] != ["id"]:
        raise SchemaConflict("图片表主键不兼容")
    columns = {c["name"]: c for c in inspector.get_columns(table.name)}
    for field in table.columns:
        actual = columns.get(field.name)
        expected = field.type.compile(dialect=conn.dialect)
        if (not actual or actual["nullable"] != field.nullable
                or actual["type"].compile(dialect=conn.dialect) != expected):
            raise SchemaConflict(f"图片表字段缺失或不兼容 {field.name}")

    unique = inspector.get_unique_constraints(table.name)
    indexes = inspector.get_indexes(table.name)
    unique.extend(i for i in indexes if i["unique"])
    if not any(i["column_names"] == ["object_name"] for i in unique):
        raise SchemaConflict("图片对象名缺少唯一约束")
    for field in ("tenant_id", "device_inst_id"):
        if not any(i["column_names"][:1] == [field] for i in indexes):
            raise SchemaConflict(f"图片表缺少索引 {field}")
    if not any(
        fk["constrained_columns"] == ["device_inst_id"]
        and fk["referred_table"] == parent
        and fk["referred_columns"] == ["id"]
        and fk["options"].get("ondelete") == "CASCADE"
        for fk in inspector.get_foreign_keys(table.name)
    ):
        raise SchemaConflict("图片表的设备引用缺少级联删除外键")
    return missing


def main() -> int:
    parser = argparse.ArgumentParser(description="检查或创建本次发布的设备图片表")
    parser.add_argument("action", choices=("check", "apply"))
    parser.add_argument("--database", required=True, help="必须与 MYSQL_URL 指定的库名一致")
    args = parser.parse_args()
    apply = args.action == "apply"
    try:
        url = make_url(os.environ.get("MYSQL_URL", ""))
        if url.get_backend_name() != "mysql" or not url.database or url.database != args.database:
            parser.error("请显式设置指向目标库的 MYSQL_URL，并核对 --database")
        if apply and url.database.lower() in {
            "mysql", "sys", "information_schema", "performance_schema", "sentinel_snapshot"
        }:
            parser.error("禁止修改该数据库")
        engine = create_engine(url.set(drivername="mysql+pymysql"), hide_parameters=True)
        try:
            with engine.begin() as conn:
                if conn.exec_driver_sql("SELECT DATABASE()").scalar_one() != args.database:
                    raise SchemaConflict("实际连接库名与目标不一致")
                missing = migrate(conn, apply=apply)
        finally:
            engine.dispose()
    except SchemaConflict as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except (SQLAlchemyError, ValueError) as exc:
        print(f"迁移失败，请核对 MYSQL_URL 和数据库结构 ({type(exc).__name__})", file=sys.stderr)
        return 2
    if missing and not apply:
        print("待创建 device_inst_image")
        return 1
    print("已创建 device_inst_image" if missing else "device_inst_image 已就绪")
    return 0


if __name__ == "__main__":
    sys.exit(main())
