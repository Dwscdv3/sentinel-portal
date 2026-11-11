from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import FastAPI, HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.routers import register_routers, sensors as sensors_router
from pub.contract.sensors import SensorTaskCreate
from pub.models import import_all_models
from pub.models.sensor import Sensor, SensorTask
from pub.services import (
    SENSOR_TASK_STATUS_DISPATCHED,
    SENSOR_TASK_STATUS_DONE,
    SENSOR_TASK_STATUS_PENDING,
    complete_device_system_task,
    create_manual_sensor_task,
    dispatch_pending_sensor_tasks,
    list_sensor_tasks,
    record_sensor_status,
    record_sensor_task_report,
)

import_all_models()


def test_device_task_completion_routes_support_current_and_versioned_firmware():
    app = FastAPI()
    register_routers(app)
    paths = app.openapi()["paths"]

    current_operation = paths["/sensors/{task_id}/complete/{status}"]["post"]
    versioned_operation = paths["/api/v1/sensors/{task_id}/complete/{status}"]["post"]
    assert "requestBody" not in current_operation
    assert "requestBody" not in versioned_operation
    assert "/api/v1/sensors/tasks/{task_id}/complete/{status}" not in paths

    completion_routes = {
        (route.path, method)
        for route in app.routes
        if route.path
        in {
            "/sensors/{task_id}/complete/{status}",
            "/api/v1/sensors/{task_id}/complete/{status}",
        }
        for method in (route.methods or set())
    }
    assert completion_routes == {
        ("/sensors/{task_id}/complete/{status}", "GET"),
        ("/sensors/{task_id}/complete/{status}", "POST"),
        ("/api/v1/sensors/{task_id}/complete/{status}", "GET"),
        ("/api/v1/sensors/{task_id}/complete/{status}", "POST"),
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(("status", "expected_success"), [(1, True), (0, False)])
async def test_complete_sensor_system_task_status_mapping(
    monkeypatch, status, expected_success
):
    task_id = uuid4()
    task = SimpleNamespace(
        id=task_id,
        name="update_binding",
        sn="STL26SH0001",
        action=3,
        val=0,
        remark=None,
        status=1 if expected_success else 3,
        create_time=datetime.now(),
        dispatched_at=None,
        complete_time=None,
    )
    captured = {}

    async def fake_complete_device_system_task(**kwargs):
        captured.update(kwargs)
        return task

    monkeypatch.setattr(
        sensors_router,
        "complete_device_system_task",
        fake_complete_device_system_task,
    )

    await sensors_router.complete_sensor_system_task(
        task_id=task_id,
        status=status,
        session=Mock(),
    )

    assert captured["success"] is expected_success
    assert "sn" not in captured


@pytest.mark.asyncio
async def test_create_manual_sensor_task_uses_selected_sensor_and_starts_pending():
    sensor_id = uuid4()
    sensor = SimpleNamespace(id=sensor_id, sn="STL26SH0001")
    session = Mock()
    session.get = AsyncMock(return_value=sensor)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    task = await create_manual_sensor_task(
        session=session,
        sensor_id=sensor_id,
        name="现场复测",
        action=15,
        val=3,
        remark="确认温度变化",
    )

    session.get.assert_awaited_once_with(Sensor, sensor_id)
    session.add.assert_called_once_with(task)
    assert task.sn == "STL26SH0001"
    assert task.status == 0


@pytest.mark.asyncio
async def test_create_manual_sensor_task_rejects_missing_sensor():
    session = Mock()
    session.get = AsyncMock(return_value=None)

    with pytest.raises(ValueError, match="Sensor not found"):
        await create_manual_sensor_task(
            session=session,
            sensor_id=uuid4(),
            name="现场复测",
            action=15,
            val=3,
        )

    session.add.assert_not_called()


@pytest.mark.asyncio
async def test_list_sensor_tasks_does_not_change_task_state():
    task = SimpleNamespace(status=0)
    count_result = Mock()
    count_result.scalar_one.return_value = 1
    list_result = Mock()
    list_result.scalars.return_value.all.return_value = [task]
    session = Mock()
    session.execute = AsyncMock(side_effect=[count_result, list_result])
    session.commit = AsyncMock()

    items, total = await list_sensor_tasks(session=session, current=1, page_size=10)

    assert items == [task]
    assert total == 1
    assert task.status == 0
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_snapshot_device_dispatch_leaves_legacy_config_tasks_pending():
    engine = create_engine("sqlite://")
    SensorTask.__table__.create(engine)
    sn = "STL26SH0001"
    with Session(engine) as db:
        config, binding, status, collection = (
            SensorTask(sn=sn, name=f"task {action}", action=action)
            for action in (1, 3, 2, 53)
        )
        db.add_all([config, binding, status, collection])
        db.commit()
        session = SimpleNamespace(
            execute=AsyncMock(side_effect=db.execute),
            commit=AsyncMock(side_effect=db.commit),
        )

        tasks = await dispatch_pending_sensor_tasks(
            session, sn, include_legacy_config_tasks=False
        )

        assert {task["action"] for task in tasks} == {2, 53}
        assert config.status == binding.status == SENSOR_TASK_STATUS_PENDING
        assert config.dispatched_at is None
        assert binding.dispatched_at is None
        assert status.status == collection.status == SENSOR_TASK_STATUS_DISPATCHED

        legacy_tasks = await dispatch_pending_sensor_tasks(session, sn)
        assert {task["action"] for task in legacy_tasks} == {1, 3}
        assert config.status == binding.status == SENSOR_TASK_STATUS_DISPATCHED


@pytest.mark.parametrize(
    "field,value",
    [("action", 10), ("action", 99), ("action", 100), ("action", 10000), ("val", -1)],
)
def test_sensor_task_create_rejects_invalid_action_and_val(field, value):
    payload = {
        "sensor_id": uuid4(),
        "name": "现场复测",
        "action": 15,
        "val": 3,
    }
    payload[field] = value

    with pytest.raises(ValueError):
        SensorTaskCreate(**payload)


def test_sensor_task_create_accepts_firmware_task_with_zero_val():
    payload = SensorTaskCreate(
        sensor_id=uuid4(),
        name="固件升级",
        action=0,
        val=0,
    )

    assert payload.action == 0
    assert payload.val == 0


def test_sensor_task_create_rejects_collection_task_with_zero_val():
    with pytest.raises(ValueError):
        SensorTaskCreate(sensor_id=uuid4(), name="特征采集", action=15, val=0)


def test_sensor_task_create_rejects_blank_name():
    with pytest.raises(ValueError):
        SensorTaskCreate(sensor_id=uuid4(), name="   ", action=15, val=3)


@pytest.mark.asyncio
async def test_complete_device_system_task_uses_task_id_and_validates_action():
    task_id = uuid4()
    task = SimpleNamespace(id=task_id, sn="STL26SH0001", action=0, status=2, complete_time=None)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    completed = await complete_device_system_task(
        session=session,
        task_id=task_id,
    )

    assert completed is task
    assert task.status == SENSOR_TASK_STATUS_DONE
    assert task.complete_time is not None
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_complete_device_system_task_accepts_binding_task():
    task = SimpleNamespace(id=uuid4(), sn="STL26SH0001", action=3, status=2)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    completed = await complete_device_system_task(
        session=session,
        task_id=task.id,
    )

    assert completed is task
    assert task.status == SENSOR_TASK_STATUS_DONE
    assert task.complete_time is not None
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_complete_device_system_task_rejects_status_task():
    task = SimpleNamespace(id=uuid4(), sn="STL26SH0001", action=2, status=2)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    completed = await complete_device_system_task(
        session=session,
        task_id=task.id,
    )

    assert completed is None
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_complete_device_system_task_rejects_missing_task():
    result = Mock()
    result.scalar_one_or_none.return_value = None
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    completed = await complete_device_system_task(
        session=session,
        task_id=uuid4(),
    )

    assert completed is None
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_feature_report_cannot_complete_another_task_category():
    task = SimpleNamespace(id=uuid4(), sn="STL26SH0001", action=3, status=2, val=1)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    completed = await record_sensor_task_report(
        session=session,
        task_id=task.id,
        sn=task.sn,
        sequence=1,
        report_id="report-1",
        ts_ms=1780814415097,
    )

    assert completed is None
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_feature_report_cannot_complete_another_sensor_task():
    task = SimpleNamespace(id=uuid4(), sn="STL26SH0001", action=15, status=2, val=1)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    completed = await record_sensor_task_report(
        session=session,
        task_id=task.id,
        sn="STL26SH9999",
        sequence=1,
        report_id="report-1",
        ts_ms=1780814415097,
    )

    assert completed is None
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_record_sensor_task_report_links_existing_report_uuid():
    task_id = uuid4()
    report_uuid = uuid4()
    task = SimpleNamespace(
        id=task_id,
        sn="STL26SH0001",
        action=2086,
        status=2,
        val=3,
        dispatched_at=None,
        complete_time=None,
    )
    task_result = Mock()
    task_result.scalar_one_or_none.return_value = task
    existing_result = Mock()
    existing_result.scalar_one_or_none.return_value = None
    report_uuid_result = Mock()
    report_uuid_result.scalar_one_or_none.return_value = report_uuid
    count_result = Mock()
    count_result.scalar_one.return_value = 1
    session = Mock()
    session.execute = AsyncMock(
        side_effect=[
            task_result,
            existing_result,
            report_uuid_result,
            count_result,
        ]
    )
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    completed = await record_sensor_task_report(
        session=session,
        task_id=task_id,
        sn=task.sn,
        sequence=1,
        report_id=str(report_uuid),
        ts_ms=1780814415097,
    )

    assert completed is task
    session.add.assert_called_once()
    saved_report = session.add.call_args.args[0]
    assert saved_report.report_uuid == report_uuid
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_record_sensor_task_report_keeps_report_uuid_empty_for_non_uuid_report_id():
    task_id = uuid4()
    task = SimpleNamespace(
        id=task_id,
        sn="STL26SH0001",
        action=2086,
        status=2,
        val=3,
        dispatched_at=None,
        complete_time=None,
    )
    task_result = Mock()
    task_result.scalar_one_or_none.return_value = task
    existing_result = Mock()
    existing_result.scalar_one_or_none.return_value = None
    count_result = Mock()
    count_result.scalar_one.return_value = 1
    session = Mock()
    session.execute = AsyncMock(
        side_effect=[
            task_result,
            existing_result,
            count_result,
        ]
    )
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    completed = await record_sensor_task_report(
        session=session,
        task_id=task_id,
        sn=task.sn,
        sequence=1,
        report_id="report-1",
        ts_ms=1780814415097,
    )

    assert completed is task
    session.add.assert_called_once()
    saved_report = session.add.call_args.args[0]
    assert saved_report.report_uuid is None
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_record_sensor_task_report_allocates_missing_sequence_for_resampling_task():
    task_id = uuid4()
    task = SimpleNamespace(
        id=task_id,
        sn="STL26SH0001",
        action=53,
        status=2,
        val=3,
        dispatched_at=None,
        complete_time=None,
        task_purpose="RESAMPLING",
    )
    task_result = Mock()
    task_result.scalar_one_or_none.return_value = task
    by_report_result = Mock()
    by_report_result.scalar_one_or_none.return_value = None
    used_sequences_result = Mock()
    used_sequences_result.scalars.return_value.all.return_value = [1, 3]
    existing_result = Mock()
    existing_result.scalar_one_or_none.return_value = None
    count_result = Mock()
    count_result.scalar_one.return_value = 2
    session = Mock()
    session.execute = AsyncMock(
        side_effect=[
            task_result,
            by_report_result,
            used_sequences_result,
            existing_result,
            count_result,
        ]
    )
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    completed = await record_sensor_task_report(
        session=session,
        task_id=task_id,
        sn=task.sn,
        sequence=None,
        report_id="report-1",
        ts_ms=1780814415097,
    )

    assert completed is task
    session.add.assert_called_once()
    saved_report = session.add.call_args.args[0]
    assert saved_report.sequence == 2
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_status_report_persists_and_completes_matching_status_task():
    task_id = uuid4()
    task = SimpleNamespace(id=task_id, sn="STL26SH0001", action=2, status=2, complete_time=None)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    status = await record_sensor_status(
        session=session,
        sn="STL26SH0001",
        ts_ms=1780814415097,
        temperature=42.5,
        rssi=-78,
        voltage=91,
        task_id=task_id,
    )

    session.add.assert_called_once_with(status)
    assert status.sn == task.sn
    assert task.status == SENSOR_TASK_STATUS_DONE
    session.commit.assert_awaited_once()


def test_sensor_task_create_accepts_fft_task_with_zero_val():
    payload = SensorTaskCreate(
        sensor_id=uuid4(),
        name="FFT采集",
        action=99,
        val=0,
    )
    assert payload.action == 99
    assert payload.val == 0


@pytest.mark.asyncio
async def test_upload_sensor_fft_data_completes_task_after_minio_upload(monkeypatch):
    task_id = uuid4()
    task = SimpleNamespace(
        id=task_id,
        sn="STL26SH0001",
        action=99,
        val=0,
        status=2,
        complete_time=None,
        dedupe_key="abc",
    )
    session = Mock()
    session.get = AsyncMock(return_value=task)
    result = Mock()
    result.scalar_one_or_none.return_value = task
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    minio_client = Mock()
    monkeypatch.setattr(sensors_router.minio_manager, "get_client", lambda: minio_client)
    monkeypatch.setattr(sensors_router.minio_manager, "_bucket", "fft")

    request = Mock()
    request.body = AsyncMock(return_value=b"\x00" * 64)

    response = await sensors_router.upload_sensor_fft_data(
        task_id=task_id,
        request=request,
        session=session,
    )

    minio_client.put_object.assert_called_once()
    assert response.code == 0
    assert task.status == SENSOR_TASK_STATUS_DONE
    assert task.complete_time is not None
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_upload_sensor_fft_data_does_not_complete_task_when_minio_fails(monkeypatch):
    task_id = uuid4()
    task = SimpleNamespace(
        id=task_id,
        sn="STL26SH0001",
        action=99,
        val=0,
        status=2,
        complete_time=None,
    )
    session = Mock()
    session.get = AsyncMock(return_value=task)
    session.commit = AsyncMock()

    minio_client = Mock()
    minio_client.put_object.side_effect = RuntimeError("minio down")
    monkeypatch.setattr(sensors_router.minio_manager, "get_client", lambda: minio_client)

    request = Mock()
    request.body = AsyncMock(return_value=b"\x00" * 64)

    with pytest.raises(HTTPException) as exc_info:
        await sensors_router.upload_sensor_fft_data(
            task_id=task_id,
            request=request,
            session=session,
        )

    assert exc_info.value.status_code == 500
    assert task.status == 2
    assert task.complete_time is None
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_device_diagnosis_task_creation_and_summary(monkeypatch):
    from pub.services import DeviceInstService
    from pub.services.device import device_inst_service as dis_mod

    device_id = uuid4()
    loc_1 = uuid4()
    loc_2 = uuid4()
    binding_1 = SimpleNamespace(
        id=uuid4(),
        location_id=loc_1,
        location=SimpleNamespace(id=loc_1, name="驱动端"),
        sensor=SimpleNamespace(id=uuid4(), sn="SN-001"),
    )
    binding_2 = SimpleNamespace(
        id=uuid4(),
        location_id=loc_2,
        location=SimpleNamespace(id=loc_2, name="非驱动端"),
        sensor=SimpleNamespace(id=uuid4(), sn="SN-002"),
    )

    created_task = SimpleNamespace(
        id=uuid4(),
        sn="SN-001",
        action=99,
        val=0,
        status=0,
        create_time=datetime.utcnow(),
    )
    create_fft_mock = AsyncMock(return_value=created_task)
    monkeypatch.setattr(dis_mod, "create_fft_collection_task", create_fft_mock)

    # 1. Single-point device does not require location_ids
    single_bindings_res = Mock()
    single_bindings_res.scalars.return_value.all.return_value = [binding_1]
    summary_res = Mock()
    summary_res.all.return_value = [SimpleNamespace(sn="SN-001", completed=4, total=5)]
    session = Mock()
    session.execute = AsyncMock(side_effect=[single_bindings_res, summary_res])

    res = await DeviceInstService.create_diagnosis_tasks(
        session=session,
        device_id=device_id,
        location_ids=[],
    )
    assert res["diagnosis_task_completed"] == 4
    assert res["diagnosis_task_total"] == 5
    assert len(res["tasks"]) == 1
    assert res["tasks"][0]["action"] == 99

    # 2. Multi-point device without location_ids raises ValueError
    multi_bindings_res = Mock()
    multi_bindings_res.scalars.return_value.all.return_value = [binding_1, binding_2]
    session_multi = Mock()
    session_multi.execute = AsyncMock(return_value=multi_bindings_res)
    with pytest.raises(ValueError, match="多个测点"):
        await DeviceInstService.create_diagnosis_tasks(
            session=session_multi,
            device_id=device_id,
            location_ids=[],
        )


@pytest.mark.asyncio
async def test_list_sensor_tasks_endpoint_scopes_by_tenant_for_portal_accounts(monkeypatch):
    tenant_id = uuid4()
    captured = {}

    async def fake_list_sensor_tasks(**kwargs):
        captured.update(kwargs)
        return [], 0

    monkeypatch.setattr(sensors_router, "list_sensor_tasks", fake_list_sensor_tasks)

    portal_account = SimpleNamespace(id=uuid4(), tenant_id=tenant_id, admin=False)
    await sensors_router.list_sensor_tasks_for_admin(
        current=1,
        pageSize=10,
        keyword=None,
        status=None,
        task_type="fft_collection",
        session=Mock(),
        _current_account=portal_account,
    )
    assert captured["tenant_id"] == tenant_id
    assert captured["task_type"] == "fft_collection"

    admin_account = SimpleNamespace(id=uuid4(), tenant_id=tenant_id, admin=True)
    await sensors_router.list_sensor_tasks_for_admin(
        current=1,
        pageSize=10,
        keyword=None,
        status=None,
        task_type=None,
        session=Mock(),
        _current_account=admin_account,
    )
    assert captured["tenant_id"] is None
    assert captured["task_type"] is None
