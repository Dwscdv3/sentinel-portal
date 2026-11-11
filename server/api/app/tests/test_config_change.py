from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from pub.models.customer import HealthCheckFreq, Location
from pub.models.device import (
    BearingModel,
    DeviceCategory,
    DeviceInst,
    DeviceSpec,
    DeviceSpecBearing,
)
from pub.models.sensor import Sensor, SensorBatch, SensorMonitoring, SensorType
from pub.services import SensorConfigService, create_config_tasks
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


@pytest.mark.asyncio
async def test_create_config_tasks_creates_pending_task_when_no_open_task_exists():
    result = Mock()
    result.scalar_one_or_none.return_value = None
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    await create_config_tasks(session, ["STL26SH0001"])

    session.add_all.assert_called_once()
    tasks = session.add_all.call_args.args[0]
    assert len(tasks) == 1
    assert tasks[0].sn == "STL26SH0001"
    assert tasks[0].action == 1
    assert tasks[0].val == 1
    assert tasks[0].status == 0
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_create_config_tasks_does_not_duplicate_dispatched_task():
    existing = Mock(id="existing-task")
    result = Mock()
    result.scalar_one_or_none.return_value = existing
    session = Mock()
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()

    await create_config_tasks(session, ["STL26SH0001"])

    statement = session.execute.await_args.args[0]
    assert "sensor_task.status IN" in str(statement)
    assert set(statement.compile().params["status_1"]) == {0, 2}
    session.add_all.assert_not_called()
    session.commit.assert_not_awaited()


def test_build_operation_mode_payload_daily_cycle_and_first_sleep():
    tz = ZoneInfo("Asia/Shanghai")
    # Unordered input items: 13:00 (80m) and 08:00 (120m)
    items = [
        SimpleNamespace(cron_expr="0 13 * * *", duration_minutes=80),
        SimpleNamespace(cron_expr="0 8 * * *", duration_minutes=120),
    ]

    # Case 1: 07:30 -> 30m until 08:00 slot
    payload_morning = SensorConfigService.build_operation_mode_payload(
        3,
        items,
        now=datetime(2026, 10, 26, 7, 30, tzinfo=tz),
    )
    assert payload_morning == {
        "type": 3,
        "first_sleep": 30,
        "schedules": [
            {"duration": 120, "sleep": 180},
            {"duration": 80, "sleep": 1060},
        ],
    }

    # Case 2: 11:00 -> 120m until 13:00 slot, rotated so 13:00 slot is first
    payload_midday = SensorConfigService.build_operation_mode_payload(
        3,
        items,
        now=datetime(2026, 10, 26, 11, 0, tzinfo=tz),
    )
    assert payload_midday == {
        "type": 3,
        "first_sleep": 120,
        "schedules": [
            {"duration": 80, "sleep": 1060},
            {"duration": 120, "sleep": 180},
        ],
    }

    # Case 3: 15:00 -> after all today's slots, 1020m until next day's 08:00
    payload_afternoon = SensorConfigService.build_operation_mode_payload(
        3,
        items,
        now=datetime(2026, 10, 26, 15, 0, tzinfo=tz),
    )
    assert payload_afternoon == {
        "type": 3,
        "first_sleep": 1020,
        "schedules": [
            {"duration": 120, "sleep": 180},
            {"duration": 80, "sleep": 1060},
        ],
    }


@pytest.mark.asyncio
async def test_get_config_by_sn_returns_new_schema_without_iso_voltage_mqtt_host():
    tz = ZoneInfo("Asia/Shanghai")
    schedule_id = uuid4()
    hcf_id = uuid4()
    tenant_id = uuid4()

    sensor = SimpleNamespace(id=uuid4(), sn="STL26SH0001", sensor_batch_id=uuid4())
    monitoring = SimpleNamespace(id=uuid4(), sensor_id=sensor.id, device_inst_id=uuid4())
    batch = SimpleNamespace(id=sensor.sensor_batch_id, sensor_type_id=uuid4())
    sensor_type = SimpleNamespace(id=batch.sensor_type_id, battery=19000, network=2)

    device_inst = SimpleNamespace(id=monitoring.device_inst_id, device_spec_id=uuid4())
    device_spec = SimpleNamespace(
        id=device_inst.device_spec_id,
        device_category_id=uuid4(),
        speed_mode=2,
        rpm=-1,
        operation_mode=3,
        reference_id=schedule_id,
    )
    device_cat = SimpleNamespace(
        id=device_spec.device_category_id,
        health_check_freq_id=hcf_id,
        tenant_id=tenant_id,
    )
    op_schedule = SimpleNamespace(id=schedule_id, status=1)
    schedule_items = [
        SimpleNamespace(cron_expr="0 8 * * *", duration_minutes=120, seq=0),
        SimpleNamespace(cron_expr="0 13 * * *", duration_minutes=80, seq=1),
    ]
    hcf = SimpleNamespace(id=hcf_id, patrol=30, diagnosis=720, report=2)
    tenant = SimpleNamespace(id=tenant_id, mqtt_server="mqtt.custom.io", api_server="api.custom.io")
    area = SimpleNamespace(ssid="FactoryWiFi", passwd="secret")

    res_row1 = Mock()
    res_row1.first.return_value = (sensor, monitoring, batch, sensor_type)

    res_row2 = Mock()
    res_row2.first.return_value = (device_inst, device_spec, device_cat)

    res_items = Mock()
    res_items.scalars.return_value.all.return_value = schedule_items

    res_area = Mock()
    res_area.scalar_one_or_none.return_value = area

    session = Mock()
    session.execute = AsyncMock(side_effect=[res_row1, res_row2, res_items, res_area])

    async def mock_get(model, obj_id):
        if obj_id == schedule_id:
            return op_schedule
        if obj_id == hcf_id:
            return hcf
        if obj_id == tenant_id:
            return tenant
        return None

    session.get = AsyncMock(side_effect=mock_get)

    config = await SensorConfigService.get_config_by_sn(
        session,
        "STL26SH0001",
        now=datetime(2026, 10, 26, 7, 30, tzinfo=tz),
    )

    assert config is not None
    assert "iso" not in config
    assert "voltage" not in config
    assert "rpm" not in config
    assert "mqtt_host" not in config
    assert "api_host" not in config
    assert config["host"] == "api.custom.io"
    assert config["speed_mode"] == {"type": 2, "rpm": -1}
    assert config["operation_mode"] == {
        "type": 3,
        "first_sleep": 30,
        "schedules": [
            {"duration": 120, "sleep": 180},
            {"duration": 80, "sleep": 1060},
        ],
    }
    assert config["patrol"] == 30
    assert config["diagnosis"] == 720
    assert config["report"] == 2
    assert config["network"] == 2
    assert config["wifi"] == {"ssid": "FactoryWiFi", "pass": "secret"}
    assert config["configured"] is True


@pytest.fixture
def monitoring_db():
    engine = create_engine("sqlite://")
    models = (
        Sensor,
        SensorBatch,
        SensorMonitoring,
        SensorType,
        Location,
        DeviceInst,
        DeviceSpec,
        DeviceCategory,
        HealthCheckFreq,
        DeviceSpecBearing,
        BearingModel,
    )
    for model in models:
        model.__table__.create(engine)
    try:
        with Session(engine, expire_on_commit=False) as db:
            yield db
    finally:
        engine.dispose()


def add_monitored_device(db, name, tenant_id, *, patrol, rpm):
    frequency = HealthCheckFreq(id=uuid4(), patrol=patrol, tenant_id=tenant_id)
    category = DeviceCategory(
        id=uuid4(), name=name, health_check_freq_id=frequency.id, tenant_id=tenant_id
    )
    spec = DeviceSpec(
        id=uuid4(),
        name=name,
        model=name,
        brand="test",
        supplier_id=uuid4(),
        device_category_id=category.id,
        rpm=rpm,
    )
    device = DeviceInst(id=uuid4(), name=name, code=name, device_spec_id=spec.id)
    point = Location(id=uuid4(), name=name, tenant_id=tenant_id)
    db.add_all([frequency, category, spec, device, point])
    return device, point, frequency


@pytest.mark.asyncio
async def test_monitoring_config_combines_current_point_and_frequency(monitoring_db):
    db = monitoring_db
    session = SimpleNamespace(execute=AsyncMock(side_effect=db.execute))
    tenant_id = uuid4()
    sensor = Sensor(id=uuid4(), sn="SN-SNAPSHOT")
    old_device, old_point, _ = add_monitored_device(
        db, "A", tenant_id, patrol=45, rpm=1200
    )
    device, point, frequency = add_monitored_device(
        db, "B", tenant_id, patrol=10, rpm=1500
    )
    closed_at = datetime(2026, 11, 10)
    historical_binding = SensorMonitoring(
        sensor_id=sensor.id,
        device_inst_id=old_device.id,
        location_id=old_point.id,
        status=0,
        unbound_at=closed_at,
    )
    active_binding = SensorMonitoring(
        id=uuid4(),
        sensor_id=sensor.id,
        device_inst_id=device.id,
        location_id=point.id,
        status=1,
        bound_at=closed_at,
    )
    db.add_all([sensor, historical_binding, active_binding])
    db.commit()

    initial = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    session.execute.assert_awaited_once()
    assert initial.schema_version == 1
    assert initial.status == "ready"
    assert initial.monitoring_id == active_binding.id
    assert (initial.device_id, initial.location_id, initial.rpm) == (device.id, point.id, 1500)
    assert initial.rules.patrol == 10
    repeated = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert repeated.revision == initial.revision

    frequency.patrol = 60
    db.commit()
    changed_frequency = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert changed_frequency.revision != initial.revision
    assert changed_frequency.monitoring_id == initial.monitoring_id
    assert changed_frequency.rules.patrol == 60

    next_point = Location(id=uuid4(), name="C", tenant_id=tenant_id)
    active_binding.status = 0
    active_binding.unbound_at = datetime(2026, 11, 11)
    replacement = SensorMonitoring(
        id=uuid4(),
        sensor_id=sensor.id,
        device_inst_id=device.id,
        location_id=next_point.id,
        status=1,
        bound_at=active_binding.unbound_at,
    )
    db.add_all([next_point, replacement])
    db.commit()
    changed_point = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert changed_point.revision != changed_frequency.revision
    assert changed_point.monitoring_id == replacement.id
    assert (changed_point.device_id, changed_point.location_id) == (device.id, next_point.id)
    assert changed_point.rules.patrol == 60

    replacement.status = 0
    replacement.unbound_at = datetime(2026, 11, 12)
    db.commit()
    unbound = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert unbound.status == "unbound"
    assert unbound.monitoring_id is None
    assert unbound.device_id is None
    assert unbound.rules is None
    assert unbound.revision != changed_point.revision
    assert await SensorConfigService.get_monitoring_config_by_sn(session, "UNKNOWN") is None

    legacy = await SensorConfigService.get_config_by_sn(session, sensor.sn)
    assert legacy["configured"] is False
    assert legacy["patrol"] == 60
    assert legacy["speed_mode"]["rpm"] == 1480


@pytest.mark.asyncio
async def test_monitoring_config_distinguishes_missing_rule_from_disabled_patrol(monitoring_db):
    db = monitoring_db
    session = SimpleNamespace(execute=AsyncMock(side_effect=db.execute))
    tenant_id = uuid4()
    sensor = Sensor(id=uuid4(), sn="SN-DISABLED")
    device, point, frequency = add_monitored_device(
        db, "D", tenant_id, patrol=0, rpm=1500
    )
    frequency.status = False
    db.add_all([
        sensor,
        SensorMonitoring(sensor_id=sensor.id, device_inst_id=device.id, location_id=point.id),
    ])
    db.commit()

    pending = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert pending.status == "pending"
    assert pending.device_id == device.id
    assert pending.rules is None

    frequency.status = True
    db.commit()
    disabled_patrol = await SensorConfigService.get_monitoring_config_by_sn(session, sensor.sn)
    assert disabled_patrol.status == "ready"
    assert disabled_patrol.rules.patrol == 0
    assert disabled_patrol.revision != pending.revision
