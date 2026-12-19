from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import pytest
from httpx import AsyncClient
from minio.error import S3Error
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import minio_manager
from app.main import app
from app.routers.devices import get_current_account, get_session
from pub.models import Base, import_all_models
from pub.models.customer import HealthCheckFreq, Location, Supplier, Tenant
from pub.models.device import (
    DeviceCategory,
    DeviceInst,
    DeviceInstImage,
    DeviceOperationSchedule,
    DeviceSpec,
)
from pub.models.sensor import Sensor, SensorBatch, SensorMonitoring, SimCard
from pub.services.device import device_image_service
from pub.utils.jwt_token import create_access_token


SAMPLE_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
SAMPLE_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00"
SAMPLE_WEBP = b"RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00\x00\x00\x00\x00"


class FakeMinioResponse:
    def __init__(self, payload: bytes):
        self._payload = payload
        self.closed = False
        self.released = False

    def read(self) -> bytes:
        return self._payload

    def close(self) -> None:
        self.closed = True

    def release_conn(self) -> None:
        self.released = True


class FakeMinioClient:
    def __init__(self):
        self.buckets: set[str] = set()
        self.objects: dict[tuple[str, str], tuple[bytes, str]] = {}

    def bucket_exists(self, bucket_name: str) -> bool:
        return bucket_name in self.buckets

    def make_bucket(self, bucket_name: str) -> None:
        self.buckets.add(bucket_name)

    def put_object(self, bucket_name: str, object_name: str, data, length: int, content_type: str = ""):
        if bucket_name not in self.buckets:
            raise S3Error("NoSuchBucket", "No such bucket", bucket_name, "", "", None)
        raw = data.read()
        assert len(raw) == length
        self.objects[(bucket_name, object_name)] = (raw, content_type)

    def get_object(self, bucket_name: str, object_name: str) -> FakeMinioResponse:
        entry = self.objects.get((bucket_name, object_name))
        if entry is None:
            raise S3Error("NoSuchKey", "No such key", object_name, "", "", None)
        return FakeMinioResponse(entry[0])

    def remove_object(self, bucket_name: str, object_name: str) -> None:
        if (bucket_name, object_name) not in self.objects:
            raise S3Error("NoSuchKey", "No such key", object_name, "", "", None)
        del self.objects[(bucket_name, object_name)]


@pytest.fixture
def image_env(monkeypatch):
    import_all_models()
    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def enable_constraints(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    models = (
        Tenant,
        HealthCheckFreq,
        Supplier,
        Location,
        DeviceCategory,
        DeviceOperationSchedule,
        DeviceSpec,
        DeviceInst,
        DeviceInstImage,
        SensorBatch,
        SimCard,
        Sensor,
        SensorMonitoring,
    )
    Base.metadata.create_all(engine, tables=[model.__table__ for model in models])

    tenant_a = uuid4()
    tenant_b = uuid4()
    account = SimpleNamespace(tenant_id=tenant_a, id=uuid4())
    devices_by_tenant: dict = {}

    with Session(engine, expire_on_commit=False) as db:
        for idx, tenant_id in enumerate((tenant_a, tenant_b)):
            category_id = uuid4()
            spec_id = uuid4()
            device_id = uuid4()
            db.add(Tenant(id=tenant_id, code=f"T{idx}", name=f"租户{idx}"))
            db.add(
                DeviceCategory(
                    id=category_id,
                    name=f"分类{idx}",
                    tenant_id=tenant_id,
                    health_check_freq_id=uuid4(),
                )
            )
            db.add(
                DeviceSpec(
                    id=spec_id,
                    name=f"电机规格{idx}",
                    brand="测试",
                    model=f"M{idx}",
                    supplier_id=uuid4(),
                    device_category_id=category_id,
                )
            )
            db.add(
                DeviceInst(
                    id=device_id,
                    name=f"设备{idx}",
                    code=f"DEV-{idx}",
                    device_spec_id=spec_id,
                )
            )
            devices_by_tenant[tenant_id] = device_id
        db.commit()

    async def session_dependency():
        with Session(engine, expire_on_commit=False) as db:
            yield SimpleNamespace(
                add=db.add,
                add_all=db.add_all,
                **{
                    name: AsyncMock(side_effect=getattr(db, name))
                    for name in (
                        "execute",
                        "scalar",
                        "scalars",
                        "flush",
                        "refresh",
                        "delete",
                        "commit",
                        "rollback",
                    )
                },
            )

    fake_minio = FakeMinioClient()
    monkeypatch.setitem(app.dependency_overrides, get_session, session_dependency)
    monkeypatch.setitem(app.dependency_overrides, get_current_account, lambda: account)
    monkeypatch.setattr(minio_manager, "client", fake_minio)
    monkeypatch.setattr("pub.decorators.dashboard_cache._invalidate_cache", lambda *args: None)

    yield SimpleNamespace(
        engine=engine,
        account=account,
        tenant_a=tenant_a,
        tenant_b=tenant_b,
        device_a=devices_by_tenant[tenant_a],
        device_b=devices_by_tenant[tenant_b],
        minio=fake_minio,
    )
    engine.dispose()


@pytest.mark.asyncio
async def test_device_image_upload_list_read_and_delete(image_env):
    env = image_env
    async with AsyncClient(app=app, base_url="http://test") as client:
        # Initially empty
        res = await client.get(f"/api/v1/device-insts/{env.device_a}/images")
        assert res.json()["code"] == 0
        assert res.json()["data"] == []

        # Upload three images of different formats
        uploads = [
            ("现场图1.jpg", SAMPLE_JPEG, "image/jpeg"),
            ("铭牌.png", SAMPLE_PNG, "image/png"),
            ("安装位置.webp", SAMPLE_WEBP, "image/webp"),
        ]
        created_items = []
        for name, payload, content_type in uploads:
            res = await client.post(
                f"/api/v1/device-insts/{env.device_a}/images",
                files={"file": (name, payload, content_type)},
            )
            body = res.json()
            assert body["code"] == 0, body["message"]
            item = body["data"]
            assert item["file_name"] == name
            assert item["content_type"] == content_type
            assert item["file_size"] == len(payload)
            assert "bucket_name" not in item and "object_name" not in item
            assert any(
                bucket == settings.minio_device_image_bucket
                and key.startswith(f"{env.tenant_a}/{env.device_a}/{item['id']}.")
                for bucket, key in env.minio.objects
            )
            created_items.append(item)

        assert settings.minio_device_image_bucket in env.minio.buckets

        # List returns all three in upload order
        res = await client.get(f"/api/v1/device-insts/{env.device_a}/images")
        listed = res.json()["data"]
        assert [item["id"] for item in listed] == [item["id"] for item in created_items]

        # Signed URL returns raw image bytes with matching Content-Type
        first = listed[0]
        content_res = await client.get(first["url"])
        assert content_res.status_code == 200
        assert content_res.content == SAMPLE_JPEG
        assert content_res.headers["content-type"] == "image/jpeg"
        assert content_res.headers["x-content-type-options"] == "nosniff"

        # Tampered or expired signature is rejected with 403; unauthenticated with 401
        parsed = urlparse(first["url"])
        params = parse_qs(parsed.query)
        tampered = await client.get(parsed.path, params={"exp": params["exp"][0], "sig": "0" * 64})
        assert tampered.status_code == 403
        expired = await client.get(parsed.path, params={"exp": "1", "sig": params["sig"][0]})
        assert expired.status_code == 403
        unauth = await client.get(parsed.path)
        assert unauth.status_code == 401

        # Valid tenant JWT also works on /content, cross-tenant JWT gets 404
        token_a = create_access_token(
            subject=str(uuid4()),
            tenant_id=str(env.tenant_a),
            username="a",
            jwt_secret_key=settings.jwt_secret_key,
        )
        token_b = create_access_token(
            subject=str(uuid4()),
            tenant_id=str(env.tenant_b),
            username="b",
            jwt_secret_key=settings.jwt_secret_key,
        )
        jwt_ok = await client.get(parsed.path, headers={"Authorization": f"Bearer {token_a}"})
        assert jwt_ok.status_code == 200
        assert jwt_ok.content == SAMPLE_JPEG
        jwt_other = await client.get(parsed.path, headers={"Authorization": f"Bearer {token_b}"})
        assert jwt_other.status_code == 404

        # Delete second image removes DB row and MinIO object
        second = listed[1]
        del_res = await client.delete(f"/api/v1/device-insts/{env.device_a}/images/{second['id']}")
        assert del_res.json()["code"] == 0
        assert not any(second["id"] in key for _, key in env.minio.objects)

        del_again = await client.delete(f"/api/v1/device-insts/{env.device_a}/images/{second['id']}")
        assert del_again.json()["code"] == 404

        # Deleting the device cascades remaining DB rows and removes remaining MinIO objects
        del_dev = await client.delete(f"/api/v1/device-insts/{env.device_a}")
        assert del_dev.json()["code"] == 0
        assert env.minio.objects == {}
        with Session(env.engine) as db:
            remaining = db.scalars(select(DeviceInstImage)).all()
            assert remaining == []


@pytest.mark.asyncio
async def test_device_image_validation_and_tenant_isolation(image_env, monkeypatch):
    env = image_env
    async with AsyncClient(app=app, base_url="http://test") as client:
        # Cross-tenant access blocked
        res = await client.get(f"/api/v1/device-insts/{env.device_b}/images")
        assert res.json()["code"] == 404
        res = await client.post(
            f"/api/v1/device-insts/{env.device_b}/images",
            files={"file": ("a.jpg", SAMPLE_JPEG, "image/jpeg")},
        )
        assert res.json()["code"] == 404

        # Non-image file disguised as .jpg is rejected
        bad_res = await client.post(
            f"/api/v1/device-insts/{env.device_a}/images",
            files={"file": ("fake.jpg", b"<html><script>alert(1)</script></html>", "image/jpeg")},
        )
        assert bad_res.json()["code"] == 400
        assert env.minio.objects == {}

        # Empty file is rejected
        empty_res = await client.post(
            f"/api/v1/device-insts/{env.device_a}/images",
            files={"file": ("empty.jpg", b"", "image/jpeg")},
        )
        assert empty_res.json()["code"] == 400

        too_large = await client.post(
            f"/api/v1/device-insts/{env.device_a}/images",
            files={"file": ("large.jpg", SAMPLE_JPEG + bytes(10 * 1024 * 1024), "image/jpeg")},
        )
        assert too_large.json()["code"] == 400
        assert not env.minio.objects

        # Enforces per-device image limit
        monkeypatch.setattr(device_image_service, "MAX_DEVICE_IMAGES_PER_DEVICE", 2)
        orig_create = device_image_service.DeviceImageService.create_image

        async def capped_create(*args, **kwargs):
            kwargs["max_images"] = 2
            return await orig_create(*args, **kwargs)

        monkeypatch.setattr(device_image_service.DeviceImageService, "create_image", capped_create)

        for idx in range(2):
            ok = await client.post(
                f"/api/v1/device-insts/{env.device_a}/images",
                files={"file": (f"img-{idx}.jpg", SAMPLE_JPEG, "image/jpeg")},
            )
            assert ok.json()["code"] == 0

        over_limit = await client.post(
            f"/api/v1/device-insts/{env.device_a}/images",
            files={"file": ("img-2.jpg", SAMPLE_JPEG, "image/jpeg")},
        )
        assert over_limit.json()["code"] == 400
        assert len(env.minio.objects) == 2

        first = (await client.get(f"/api/v1/device-insts/{env.device_a}/images")).json()["data"][0]
        env.account.tenant_id = env.tenant_b
        denied = await client.delete(f"/api/v1/device-insts/{env.device_a}/images/{first['id']}")
        assert denied.json()["code"] == 404
        assert len(env.minio.objects) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("fail_commit", [False, True])
async def test_image_cleanup_ends_at_commit(image_env, fail_commit):
    env = image_env
    async for session in app.dependency_overrides[get_session]():
        session.refresh.side_effect = RuntimeError("post-commit read unavailable")
        if fail_commit:
            session.commit.side_effect = RuntimeError("write failed")
        create = device_image_service.DeviceImageService.create_image(
            session, env.minio, env.tenant_a, env.device_a, "images", "photo.jpg", SAMPLE_JPEG
        )
        if fail_commit:
            with pytest.raises(RuntimeError, match="write failed"):
                await create
            session.rollback.assert_awaited_once()
        else:
            created = await create
            session.refresh.assert_not_awaited()
            assert (created.bucket_name, created.object_name) in env.minio.objects
    with Session(env.engine) as db:
        images = db.scalars(select(DeviceInstImage)).all()
        assert len(images) == len(env.minio.objects) == int(not fail_commit)
