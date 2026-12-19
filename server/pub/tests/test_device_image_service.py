from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from pub.services.device.device_image_service import (
    build_signed_content_url,
    detect_image_type,
    sanitize_file_name,
    verify_image_signature,
)


def test_detect_image_type_supported_and_rejected_formats():
    assert detect_image_type(b"\xff\xd8\xff\xe0" + b"\x00" * 16) == ("image/jpeg", ".jpg")
    assert detect_image_type(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16) == ("image/png", ".png")
    assert detect_image_type(b"GIF89a" + b"\x00" * 16) == ("image/gif", ".gif")
    assert detect_image_type(b"RIFF\x24\x00\x00\x00WEBP" + b"\x00" * 8) == ("image/webp", ".webp")
    assert detect_image_type(b"<html>not an image</html>") is None
    assert detect_image_type(b"\xff\xd8\xff") is None


def test_sanitize_file_name_strips_paths_and_control_chars():
    assert sanitize_file_name(r"C:\photos\电机照片.jpg", ".jpg") == "电机照片.jpg"
    assert sanitize_file_name("../../etc/passwd.png", ".png") == "passwd.png"
    assert sanitize_file_name("  bad\x00\nname.webp ", ".webp") == "badname.webp"
    assert sanitize_file_name("", ".jpg") == "image.jpg"
    long_name = "a" * 240 + ".jpg"
    sanitized = sanitize_file_name(long_name, ".jpg")
    assert len(sanitized) <= 200
    assert sanitized.endswith(".jpg")


def test_signed_content_url_verification_and_expiry():
    secret = "test-signing-secret"
    tenant_id = uuid4()
    device_id = uuid4()
    image_id = uuid4()

    url = build_signed_content_url(
        secret=secret,
        api_prefix="/api/v1",
        tenant_id=tenant_id,
        device_id=device_id,
        image_id=image_id,
        ttl_seconds=600,
        now=1_700_000_000,
    )
    parsed = urlparse(url)
    query = parse_qs(parsed.query)
    exp = int(query["exp"][0])
    sig = query["sig"][0]

    assert parsed.path == f"/api/v1/device-insts/{device_id}/images/{image_id}/content"
    assert verify_image_signature(secret, tenant_id, device_id, image_id, exp, sig, now=1_700_000_100)
    assert not verify_image_signature(secret, tenant_id, device_id, image_id, exp, sig, now=exp)
    assert not verify_image_signature(secret, tenant_id, device_id, image_id, exp, "非法", now=exp - 1)
    assert not verify_image_signature(secret, tenant_id, device_id, image_id, exp, sig, now=1_700_000_601)
    assert not verify_image_signature("wrong-secret", tenant_id, device_id, image_id, exp, sig, now=1_700_000_100)
    assert not verify_image_signature(secret, uuid4(), device_id, image_id, exp, sig, now=1_700_000_100)
    assert not verify_image_signature(secret, tenant_id, uuid4(), image_id, exp, sig, now=1_700_000_100)
    assert not verify_image_signature(secret, tenant_id, device_id, uuid4(), exp, sig, now=1_700_000_100)
