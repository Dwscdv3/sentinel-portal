"""
Sensor service - business logic for sensor operations
"""

import calendar
import logging
import asyncio
from datetime import datetime, timedelta
from typing import List, Optional, Sequence
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import ValidationError
from sqlalchemy import and_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from influxdb_client.client.write_api import SYNCHRONOUS
from influxdb_client.client.query_api import QueryApi

from pub.manager.database import influxdb_manager, db_manager
from fastapi import BackgroundTasks
from pub.models.sensor import SensorType, Sensor, SensorBatch, SensorThreshold, SensorMonitoring, SimCard
from pub.models.device import (
    DeviceInst,
    DeviceSpec,
    DeviceCategory,
    DeviceOperationSchedule,
    DeviceOperationScheduleItem,
    ProcessDeviceItem,
    ProcessDevice,
)
from pub.models.customer import Tenant, Area, HealthCheckFreq, Region
from pub.contract.sensors import SensorMonitoringConfig, SensorMonitoringRules
from pub.exceptions.domain_exception import DomainException
from pub.utils.sorting import apply_sorting

from .sensor_db_service import (
    active_sensor_monitoring_join,
    binding_data_from_row,
    select_active_binding_by_sn,
)

logger = logging.getLogger(__name__)

_DEFAULT_TZ = ZoneInfo("Asia/Shanghai")


def _parse_cron_field(
    field: str,
    min_val: int,
    max_val: int,
    is_dow: bool = False,
) -> Optional[List[int]]:
    """Parse a single cron field into a sorted list of integers, or None if wildcard '*'."""
    token = (field or "*").strip()
    if not token or token == "*":
        return None
    values: set[int] = set()
    for part in token.split(","):
        piece = part.strip()
        if not piece:
            continue
        if "-" in piece:
            bounds = piece.split("-", 1)
            try:
                start = int(bounds[0])
                end = int(bounds[1])
            except ValueError:
                continue
            if start <= end:
                for val in range(max(min_val, start), min(max_val, end) + 1):
                    values.add(7 if (is_dow and val == 0) else val)
        else:
            try:
                val = int(piece)
            except ValueError:
                continue
            if is_dow and val == 0:
                val = 7
            if min_val <= val <= max_val:
                values.add(val)
    return sorted(values) if values else None


class SensorConfigService:
    """Build sensor configuration from the current platform records."""

    @staticmethod
    def build_operation_mode_payload(
        op_mode: int,
        items: Sequence[DeviceOperationScheduleItem],
        now: Optional[datetime] = None,
    ) -> dict:
        """Build operation_mode payload with relative first_sleep and cyclic schedules in minutes."""
        normalized_mode = int(op_mode or 1)
        if normalized_mode not in (1, 2, 3):
            normalized_mode = 1
        if normalized_mode != 3 or not items:
            return {
                "type": normalized_mode,
                "first_sleep": 0,
                "schedules": [],
            }

        ref_now = (
            now.astimezone(_DEFAULT_TZ)
            if now is not None and now.tzinfo is not None
            else (now.replace(tzinfo=_DEFAULT_TZ) if now is not None else datetime.now(_DEFAULT_TZ))
        )

        parsed_entries = []
        has_dom = False
        has_dow = False

        for item in items:
            parts = (item.cron_expr or "").strip().split()
            if len(parts) != 5:
                continue
            minutes = _parse_cron_field(parts[0], 0, 59) or [0]
            hours = _parse_cron_field(parts[1], 0, 23) or [0]
            doms = _parse_cron_field(parts[2], 1, 31)
            dows = _parse_cron_field(parts[4], 0, 7, is_dow=True)
            if doms is not None:
                has_dom = True
            if dows is not None:
                has_dow = True
            duration = max(1, int(item.duration_minutes or 0))
            parsed_entries.append((minutes, hours, doms, dows, duration))

        if not parsed_entries:
            return {
                "type": 3,
                "first_sleep": 0,
                "schedules": [],
            }

        occurrences_map: dict[int, int] = {}

        if has_dom:
            days_in_month = calendar.monthrange(ref_now.year, ref_now.month)[1]
            cycle_minutes = days_in_month * 1440
            now_offset = (ref_now.day - 1) * 1440 + ref_now.hour * 60 + ref_now.minute
            for minutes, hours, doms, dows, duration in parsed_entries:
                valid_days = doms if doms is not None else list(range(1, days_in_month + 1))
                for day in valid_days:
                    if day < 1 or day > days_in_month:
                        continue
                    if dows is not None:
                        weekday_iso = datetime(ref_now.year, ref_now.month, day).isoweekday()
                        if weekday_iso not in dows:
                            continue
                    for hr in hours:
                        for mn in minutes:
                            start_offset = (day - 1) * 1440 + hr * 60 + mn
                            occurrences_map[start_offset] = max(
                                occurrences_map.get(start_offset, 0),
                                duration,
                            )
        elif has_dow:
            cycle_minutes = 7 * 1440
            now_offset = ref_now.weekday() * 1440 + ref_now.hour * 60 + ref_now.minute
            for minutes, hours, _doms, dows, duration in parsed_entries:
                valid_dows = dows if dows is not None else [1, 2, 3, 4, 5, 6, 7]
                for dow in valid_dows:
                    day_idx = (dow - 1) % 7
                    for hr in hours:
                        for mn in minutes:
                            start_offset = day_idx * 1440 + hr * 60 + mn
                            occurrences_map[start_offset] = max(
                                occurrences_map.get(start_offset, 0),
                                duration,
                            )
        else:
            cycle_minutes = 1440
            now_offset = ref_now.hour * 60 + ref_now.minute
            for minutes, hours, _doms, _dows, duration in parsed_entries:
                for hr in hours:
                    for mn in minutes:
                        start_offset = hr * 60 + mn
                        occurrences_map[start_offset] = max(
                            occurrences_map.get(start_offset, 0),
                            duration,
                        )

        if not occurrences_map:
            return {
                "type": 3,
                "first_sleep": 0,
                "schedules": [],
            }

        sorted_starts = sorted(occurrences_map.keys())
        total_slots = len(sorted_starts)
        slots: List[dict] = []

        for idx, start_offset in enumerate(sorted_starts):
            duration = occurrences_map[start_offset]
            next_start = (
                sorted_starts[idx + 1]
                if idx + 1 < total_slots
                else sorted_starts[0] + cycle_minutes
            )
            sleep_minutes = max(0, next_start - (start_offset + duration))
            slots.append(
                {
                    "duration": duration,
                    "sleep": sleep_minutes,
                }
            )

        first_idx = next(
            (idx for idx, start_offset in enumerate(sorted_starts) if start_offset >= now_offset),
            None,
        )
        if first_idx is not None:
            first_sleep = sorted_starts[first_idx] - now_offset
            aligned_schedules = slots[first_idx:] + slots[:first_idx]
        else:
            first_sleep = (sorted_starts[0] + cycle_minutes) - now_offset
            aligned_schedules = slots

        return {
            "type": 3,
            "first_sleep": int(first_sleep),
            "schedules": aligned_schedules,
        }

    @staticmethod
    async def get_monitoring_config_by_sn(
        session: AsyncSession,
        sn: str,
    ) -> SensorMonitoringConfig | None:
        # A single read couples the current point and device parameters with its monitoring rules.
        stmt = (
            select_active_binding_by_sn(sn)
            .add_columns(HealthCheckFreq.patrol, HealthCheckFreq.diagnosis, HealthCheckFreq.report)
            .outerjoin(DeviceCategory, DeviceSpec.device_category_id == DeviceCategory.id)
            .outerjoin(
                HealthCheckFreq,
                and_(
                    HealthCheckFreq.id == DeviceCategory.health_check_freq_id,
                    HealthCheckFreq.tenant_id == DeviceCategory.tenant_id,
                    HealthCheckFreq.status.is_(True),
                ),
            )
            .limit(2)
        )
        rows = (await session.execute(stmt)).all()
        if not rows:
            return None
        if len(rows) > 1:
            logger.warning("Ambiguous active monitoring configuration for sensor %s", sn)
            return SensorMonitoringConfig(status="pending")

        row = rows[0]
        if row.monitoring_id is None:
            return SensorMonitoringConfig(status="unbound")

        rules = None
        if row.location_id is not None and row.patrol is not None:
            try:
                rules = SensorMonitoringRules(
                    patrol=row.patrol,
                    diagnosis=row.diagnosis,
                    report=row.report,
                )
            except ValidationError:
                logger.warning("Invalid frequency template for sensor %s", sn)

        return SensorMonitoringConfig(
            status="ready" if rules is not None else "pending",
            monitoring_id=row.monitoring_id,
            rules=rules,
            **binding_data_from_row(row),
        )

    @staticmethod
    async def get_config_by_sn(
        session: AsyncSession,
        sn: str,
        now: Optional[datetime] = None,
    ) -> Optional[dict]:
        """Fetch the full device configuration for a given sensor SN.

        Returns a dict matching docs/default_config.json and falls back to
        defaults for an unbound sensor. Unknown SNs return None.
        """
        # 1. Find the Sensor and its active SensorMonitoring record
        stmt = (
            select(Sensor, SensorMonitoring, SensorBatch, SensorType)
            .outerjoin(SensorMonitoring, active_sensor_monitoring_join())
            .outerjoin(SensorBatch, Sensor.sensor_batch_id == SensorBatch.id)
            .outerjoin(SensorType, SensorBatch.sensor_type_id == SensorType.id)
            .where(Sensor.sn == sn)
            .order_by(SensorMonitoring.bound_at.desc(), SensorMonitoring.id.desc())
            .limit(1)
        )
        result = await session.execute(stmt)
        row = result.first()

        if not row:
            return None

        sensor, monitoring, batch, sensor_type = row

        # Defaults that mirror default_config.json
        config = {
            "speed_mode": {"type": 1, "rpm": 1480},
            "operation_mode": {
                "type": 1,
                "first_sleep": 0,
                "schedules": [],
            },
            "host": "",
            "patrol": 60,
            "diagnosis": 1440,
            "report": 1,
            "network": 1,
            "wifi": {"ssid": "", "pass": ""},
            "configured": False,
        }

        # Early exit if no monitoring record or no device_inst
        if not monitoring or not monitoring.device_inst_id:
            return config

        # 2. Load device-side chain: DeviceInst → DeviceSpec → DeviceCategory
        stmt2 = (
            select(DeviceInst, DeviceSpec, DeviceCategory)
            .outerjoin(DeviceSpec, DeviceInst.device_spec_id == DeviceSpec.id)
            .outerjoin(DeviceCategory, DeviceSpec.device_category_id == DeviceCategory.id)
            .where(DeviceInst.id == monitoring.device_inst_id)
        )
        result2 = await session.execute(stmt2)
        device_row = result2.first()
        if not device_row:
            return config

        device_inst, device_spec, device_cat = device_row

        # 3. speed_mode and operation_mode from DeviceSpec
        if device_spec:
            speed_type = int(getattr(device_spec, "speed_mode", None) or 1)
            if speed_type not in (1, 2):
                speed_type = 1
            if device_spec.rpm is not None:
                rpm_val = int(device_spec.rpm)
            else:
                rpm_val = -1 if speed_type == 2 else 1480
            config["speed_mode"] = {
                "type": speed_type,
                "rpm": rpm_val,
            }

            op_mode = int(getattr(device_spec, "operation_mode", None) or 1)
            schedule_items: Sequence[DeviceOperationScheduleItem] = []
            if op_mode == 3 and getattr(device_spec, "reference_id", None):
                op_schedule = await session.get(
                    DeviceOperationSchedule, device_spec.reference_id
                )
                if op_schedule and int(op_schedule.status or 0) == 1:
                    items_stmt = (
                        select(DeviceOperationScheduleItem)
                        .where(
                            DeviceOperationScheduleItem.schedule_id
                            == op_schedule.id
                        )
                        .order_by(
                            DeviceOperationScheduleItem.seq.asc(),
                            DeviceOperationScheduleItem.id.asc(),
                        )
                    )
                    items_res = await session.execute(items_stmt)
                    schedule_items = items_res.scalars().all()
            config["operation_mode"] = SensorConfigService.build_operation_mode_payload(
                op_mode,
                schedule_items,
                now=now,
            )

        if not device_cat:
            return config

        hcf = None
        tenant = None

        # 4. HealthCheckFreq (patrol, diagnosis, report)
        if device_cat.health_check_freq_id:
            hcf = await session.get(HealthCheckFreq, device_cat.health_check_freq_id)
            if hcf:
                config["patrol"] = hcf.patrol
                config["diagnosis"] = hcf.diagnosis
                config["report"] = hcf.report

        # 5. Tenant api_server merged into host
        if device_cat.tenant_id:
            tenant = await session.get(Tenant, device_cat.tenant_id)
            if tenant:
                config["host"] = tenant.api_server or "api.api-server.icu"

        # 6. SensorType values (network)
        if sensor_type:
            config["network"] = sensor_type.network

        # 7. WiFi credentials via ProcessDeviceItem → ProcessDevice → Area
        stmt3 = (
            select(Area)
            .join(ProcessDevice, ProcessDevice.area_id == Area.id)
            .join(ProcessDeviceItem, ProcessDeviceItem.process_device_id == ProcessDevice.id)
            .where(ProcessDeviceItem.device_inst_id == device_inst.id)
            .limit(1)
        )
        result3 = await session.execute(stmt3)
        area = result3.scalar_one_or_none()
        if area:
            config["wifi"] = {
                "ssid": area.ssid or "",
                "pass": area.passwd or "",
            }

        # 8. configured = all critical links present
        config["configured"] = bool(
            hcf and tenant and sensor_type
        )

        return config
