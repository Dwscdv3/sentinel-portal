import io
import json
import logging
from typing import Any, Dict

from minio.error import S3Error

logger = logging.getLogger(__name__)


def ensure_bucket_exists_sync(minio_client: Any, bucket_name: str) -> None:
    """Ensure a MinIO bucket exists, creating it if missing."""
    if not minio_client.bucket_exists(bucket_name):
        try:
            minio_client.make_bucket(bucket_name)
            logger.info(f"Created MinIO bucket: {bucket_name}")
        except S3Error as e:
            if e.code not in ("BucketAlreadyOwnedByYou", "BucketAlreadyExists"):
                raise


def upload_bytes_to_minio_sync(
    minio_client: Any,
    bucket_name: str,
    object_name: str,
    data: bytes,
    content_type: str = "application/octet-stream",
) -> None:
    """Upload raw bytes to MinIO, ensuring the target bucket exists."""
    ensure_bucket_exists_sync(minio_client, bucket_name)
    minio_client.put_object(
        bucket_name=bucket_name,
        object_name=object_name,
        data=io.BytesIO(data),
        length=len(data),
        content_type=content_type,
    )


def download_bytes_from_minio_sync(
    minio_client: Any,
    bucket_name: str,
    object_name: str,
) -> bytes:
    """Download raw bytes from MinIO and release the HTTP connection."""
    response = None
    try:
        response = minio_client.get_object(
            bucket_name=bucket_name,
            object_name=object_name,
        )
        return response.read()
    finally:
        if response is not None:
            response.close()
            if hasattr(response, "release_conn"):
                response.release_conn()


def delete_object_from_minio_sync(
    minio_client: Any,
    bucket_name: str,
    object_name: str,
) -> None:
    """Delete an object from MinIO, ignoring missing key/bucket errors."""
    try:
        minio_client.remove_object(bucket_name=bucket_name, object_name=object_name)
    except S3Error as e:
        if e.code not in ("NoSuchKey", "NoSuchBucket"):
            raise


def upload_json_to_minio_sync(
    minio_client: Any,
    bucket_name: str,
    object_name: str,
    payload: Dict[str, Any],
) -> bool:
    """
    同步将字典数据作为 JSON 文件上传到 MinIO

    Args:
        minio_client: MinIO 客户端实例
        bucket_name: 存储桶名称
        object_name: 对象保存路径及名称
        payload: 需要上传的数据字典
    """
    try:
        json_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        data_stream = io.BytesIO(json_bytes)
        minio_client.put_object(
            bucket_name=bucket_name,
            object_name=object_name,
            data=data_stream,
            length=len(json_bytes),
            content_type="application/json",
        )
        logger.info(
            f"Successfully uploaded JSON data to MinIO: {bucket_name}/{object_name}"
        )
        return True
    except Exception as e:
        logger.error(
            f"Failed to upload JSON data to MinIO ({bucket_name}/{object_name}): {e}",
            exc_info=True,
        )
        return False


def download_json_from_minio_sync(
    minio_client: Any,
    bucket_name: str,
    object_name: str,
) -> Dict[str, Any]:
    """
    同步从 MinIO 下载 JSON 文件并解析为字典。

    Args:
        minio_client: MinIO 客户端实例
        bucket_name: 存储桶名称
        object_name: 对象路径及名称
    """
    response = None
    try:
        response = minio_client.get_object(
            bucket_name=bucket_name,
            object_name=object_name,
        )
        raw = response.read()
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("Downloaded JSON payload must be an object")
        logger.info(
            f"Successfully downloaded JSON data from MinIO: {bucket_name}/{object_name}"
        )
        return payload
    except Exception as e:
        logger.error(
            f"Failed to download JSON data from MinIO ({bucket_name}/{object_name}): {e}",
            exc_info=True,
        )
        raise
    finally:
        if response is not None:
            response.close()
            if hasattr(response, "release_conn"):
                response.release_conn()
