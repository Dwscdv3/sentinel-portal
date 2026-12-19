"""Check or create the device image table independently of other feature branches."""

import argparse
import os
import sys

from sqlalchemy import create_engine, make_url
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError

from pub.manager.device_image_schema import check_device_images
from pub.manager.schema import SchemaConflict, check_database, schema_lock
from pub.models import Base
from pub.models.device import DeviceInstImage


def migrate(conn: Connection, *, apply: bool = False) -> bool:
    """The standalone command must not create tables belonging to other features."""
    missing = check_device_images(conn)
    if apply and missing:
        Base.metadata.create_all(conn, tables=[DeviceInstImage.__table__])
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
        engine = create_engine(url.set(drivername="mysql+pymysql"), hide_parameters=True)
        try:
            with engine.begin() as conn:
                if apply:
                    with schema_lock(conn):
                        missing = migrate(conn, apply=True)
                else:
                    check_database(conn)
                    missing = migrate(conn)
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
