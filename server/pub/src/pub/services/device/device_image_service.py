"""Device instance image management service backed by MinIO."""

import asyncio
import hashlib
import hmac
import logging
import os
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Iterable, List, Optional, Tuple
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pub.clients.minio import (
    delete_object_from_minio_sync,
    download_bytes_from_minio_sync,
    upload_bytes_to_minio_sync,
)
from pub.models.device import DeviceInst, DeviceInstImage

logger = logging.getLogger(__name__)

DEFAULT_DEVICE_IMAGE_BUCKET = "device-images"
MAX_DEVICE_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_DEVICE_IMAGES_PER_DEVICE = 20
IMAGE_URL_TTL_SECONDS = 3600


def detect_image_type(data: bytes) -> Optional[Tuple[str, str]]:
    """Detect supported image MIME type and canonical extension from file magic bytes."""
    if len(data) < 12:
        return None
    if data.startswith(b"\xff\xd8\xff"):
        return ("image/jpeg", ".jpg")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("image/png", ".png")
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ("image/gif", ".gif")
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ("image/webp", ".webp")
    return None


def sanitize_file_name(raw_name: Optional[str], fallback_ext: str) -> str:
    """Return a safe display filename without path components or control characters."""
    if not raw_name:
        return f"image{fallback_ext}"
    normalized = raw_name.replace("\\", "/").split("/")[-1]
    cleaned = "".join(ch for ch in normalized if ord(ch) >= 32).strip()
    if not cleaned or cleaned in (".", ".."):
        return f"image{fallback_ext}"
    if len(cleaned) <= 200:
        return cleaned
    stem, ext = os.path.splitext(cleaned)
    ext = ext[:16]
    return f"{stem[: 200 - len(ext)]}{ext}"


def compute_image_signature(
    secret: str,
    tenant_id: UUID,
    device_id: UUID,
    image_id: UUID,
    exp: int,
) -> str:
    """Compute an HMAC-SHA256 signature binding an image download URL to its owner and expiry."""
    message = f"{tenant_id}:{device_id}:{image_id}:{exp}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()


def build_signed_content_url(
    secret: str,
    api_prefix: str,
    tenant_id: UUID,
    device_id: UUID,
    image_id: UUID,
    ttl_seconds: int = IMAGE_URL_TTL_SECONDS,
    now: Optional[int] = None,
) -> str:
    """Build a relative API URL with a short-lived HMAC signature for browser <img> loading."""
    current = int(time.time()) if now is None else int(now)
    exp = current + ttl_seconds
    sig = compute_image_signature(secret, tenant_id, device_id, image_id, exp)
    prefix = api_prefix.rstrip("/")
    return f"{prefix}/device-insts/{device_id}/images/{image_id}/content?exp={exp}&sig={sig}"


def verify_image_signature(
    secret: str,
    tenant_id: UUID,
    device_id: UUID,
    image_id: UUID,
    exp: int,
    sig: str,
    now: Optional[int] = None,
) -> bool:
    """Verify an HMAC signature and check that it has not expired."""
    current = int(time.time()) if now is None else int(now)
    if exp <= current or not sig or not sig.isascii():
        return False
    expected = compute_image_signature(secret, tenant_id, device_id, image_id, exp)
    return hmac.compare_digest(expected, sig)


class DeviceImageService:
    @staticmethod
    async def lock_device(session: AsyncSession, device_id: UUID) -> bool:
        """Serialize image uploads and device removal, even for an empty gallery."""
        result = await session.execute(
            select(DeviceInst.id).where(DeviceInst.id == device_id).with_for_update()
        )
        return result.scalar_one_or_none() is not None

    @staticmethod
    async def list_images(
        session: AsyncSession,
        tenant_id: UUID,
        device_id: UUID,
        *,
        for_update: bool = False,
    ) -> List[DeviceInstImage]:
        stmt = (
            select(DeviceInstImage)
            .where(
                DeviceInstImage.tenant_id == tenant_id,
                DeviceInstImage.device_inst_id == device_id,
            )
            .order_by(
                DeviceInstImage.sort_order.asc(),
                DeviceInstImage.created_at.asc(),
                DeviceInstImage.id.asc(),
            )
        )
        if for_update:
            stmt = stmt.with_for_update()
        result = await session.execute(stmt)
        return list(result.scalars().all())

    @staticmethod
    async def get_image(
        session: AsyncSession,
        tenant_id: UUID,
        device_id: UUID,
        image_id: UUID,
    ) -> Optional[DeviceInstImage]:
        stmt = select(DeviceInstImage).where(
            DeviceInstImage.id == image_id,
            DeviceInstImage.device_inst_id == device_id,
            DeviceInstImage.tenant_id == tenant_id,
        )
        result = await session.execute(stmt)
        return result.scalar_one_or_none()

    @staticmethod
    async def get_image_by_device_and_id(
        session: AsyncSession,
        device_id: UUID,
        image_id: UUID,
    ) -> Optional[DeviceInstImage]:
        stmt = select(DeviceInstImage).where(
            DeviceInstImage.id == image_id,
            DeviceInstImage.device_inst_id == device_id,
        )
        result = await session.execute(stmt)
        return result.scalar_one_or_none()

    @staticmethod
    async def create_image(
        session: AsyncSession,
        minio_client: Any,
        tenant_id: UUID,
        device_id: UUID,
        bucket_name: str,
        file_name: Optional[str],
        data: bytes,
        max_bytes: int = MAX_DEVICE_IMAGE_BYTES,
        max_images: int = MAX_DEVICE_IMAGES_PER_DEVICE,
    ) -> DeviceInstImage:
        if not data:
            raise ValueError("图片文件不能为空")
        if len(data) > max_bytes:
            max_mb = max_bytes / (1024 * 1024)
            raise ValueError(f"单张图片大小不能超过 {max_mb:g} MB")

        detected = detect_image_type(data)
        if detected is None:
            raise ValueError("仅支持 JPG、PNG、WebP 或 GIF 格式的图片")
        content_type, canonical_ext = detected
        safe_name = sanitize_file_name(file_name, canonical_ext)

        if not await DeviceImageService.lock_device(session, device_id):
            raise ValueError("设备已删除，请刷新后重试")
        # The tenant check may already have established a REPEATABLE READ snapshot.
        # Read the current rows after acquiring the parent lock, including a prior
        # uploader's commit. The gallery is bounded and ordered by sort_order.
        images = await DeviceImageService.list_images(
            session, tenant_id, device_id, for_update=True
        )
        if len(images) >= max_images:
            raise ValueError(f"单台设备最多上传 {max_images} 张图片")

        image_id = uuid.uuid4()
        object_name = f"{tenant_id}/{device_id}/{image_id}{canonical_ext}"

        await asyncio.to_thread(
            upload_bytes_to_minio_sync,
            minio_client,
            bucket_name,
            object_name,
            data,
            content_type,
        )

        record = DeviceInstImage(
            id=image_id,
            device_inst_id=device_id,
            tenant_id=tenant_id,
            bucket_name=bucket_name,
            object_name=object_name,
            file_name=safe_name,
            content_type=content_type,
            file_size=len(data),
            sort_order=images[-1].sort_order + 1 if images else 0,
            created_at=datetime.now(timezone.utc).replace(tzinfo=None),
        )
        try:
            session.add(record)
            await session.commit()
        except Exception:
            await session.rollback()
            try:
                await asyncio.to_thread(
                    delete_object_from_minio_sync,
                    minio_client,
                    bucket_name,
                    object_name,
                )
            except Exception as cleanup_exc:
                logger.warning(
                    "Failed to clean up MinIO object after DB rollback (%s/%s): %s",
                    bucket_name,
                    object_name,
                    cleanup_exc,
                )
            raise
        # All response fields are assigned locally. No post-commit read may
        # trigger object cleanup after the metadata has become durable.
        return record

    @staticmethod
    async def delete_image(
        session: AsyncSession,
        minio_client: Any,
        tenant_id: UUID,
        device_id: UUID,
        image_id: UUID,
    ) -> bool:
        record = await DeviceImageService.get_image(session, tenant_id, device_id, image_id)
        if record is None:
            return False

        bucket_name = record.bucket_name
        object_name = record.object_name
        await session.delete(record)
        await session.commit()

        if minio_client is not None:
            try:
                await asyncio.to_thread(
                    delete_object_from_minio_sync,
                    minio_client,
                    bucket_name,
                    object_name,
                )
            except Exception as exc:
                logger.warning(
                    "Deleted DB record %s but failed to remove MinIO object %s/%s: %s",
                    image_id,
                    bucket_name,
                    object_name,
                    exc,
                )
        return True

    @staticmethod
    async def cleanup_minio_objects(
        minio_client: Any,
        images: Iterable[DeviceInstImage],
    ) -> None:
        if minio_client is None:
            return
        for image in images:
            try:
                await asyncio.to_thread(
                    delete_object_from_minio_sync,
                    minio_client,
                    image.bucket_name,
                    image.object_name,
                )
            except Exception as exc:
                logger.warning(
                    "Failed to remove MinIO object %s/%s during device cleanup: %s",
                    image.bucket_name,
                    image.object_name,
                    exc,
                )

    @staticmethod
    async def read_image_bytes(minio_client: Any, image: DeviceInstImage) -> bytes:
        return await asyncio.to_thread(
            download_bytes_from_minio_sync,
            minio_client,
            image.bucket_name,
            image.object_name,
        )
