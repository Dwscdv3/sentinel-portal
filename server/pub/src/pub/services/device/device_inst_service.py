"""
Device service - business logic for device operations
"""

from typing import Any, List, Optional
from uuid import UUID

from sqlalchemy import case, exists, func, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload, with_expression

from pub.models.customer import Location
from pub.models.device import (
    DeviceCategory,
    DeviceInst,
    DeviceSpec,
    DeviceTreeNode,
    Process,
    ProcessDevice,
    ProcessDeviceItem,
)
from pub.models.sensor import SensorMonitoring, SensorTask
from pub.services.device.device_tree_service import DeviceTreeService, tenant_devices, with_workshop
from pub.services.sensor.sensor_task_service import (
    FFT_COLLECTION_ACTION,
    SENSOR_TASK_STATUS_DONE,
    TASK_PURPOSE_FFT_DIAGNOSIS,
    create_fft_collection_task,
)
from pub.utils.sorting import apply_sorting


class DeviceInstService:
    @staticmethod
    def _health_archive_monitored_devices(tenant_id: UUID):
        return (
            select(
                SensorMonitoring.device_inst_id.label("device_id"),
                func.count(
                    func.distinct(
                        case(
                            (SensorMonitoring.status == 1, SensorMonitoring.id),
                            else_=None,
                        )
                    )
                ).label("active_binding_count"),
                func.count(
                    func.distinct(SensorMonitoring.location_id)
                ).label("historical_point_count"),
                func.max(
                    func.coalesce(
                        SensorMonitoring.unbound_at,
                        SensorMonitoring.bound_at,
                    )
                ).label("last_monitored_at"),
            )
            .join(Location, Location.id == SensorMonitoring.location_id)
            .where(
                SensorMonitoring.sensor_id.is_not(None),
                Location.tenant_id == tenant_id,
            )
            .group_by(SensorMonitoring.device_inst_id)
            .subquery()
        )

    @staticmethod
    async def get_all(
        session: AsyncSession,
        skip: int,
        limit: int,
        sort_by: str | None = None,
        sort_order: str = "ascend",
    ) -> List[DeviceInst]:
        stmt = select(DeviceInst)
        stmt = apply_sorting(stmt, DeviceInst, sort_by, sort_order or "ascend")
        stmt = stmt.offset(skip).limit(limit)
        result = await session.execute(stmt)
        return result.scalars().all()

    @staticmethod
    async def get_by_id(session: AsyncSession, obj_id: UUID, tenant_id: UUID) -> Optional[DeviceInst]:
        stmt = (
            with_workshop(tenant_devices(tenant_id), tenant_id)
            .where(DeviceInst.id == obj_id)
            .options(with_expression(DeviceInst.workshop_id, DeviceTreeNode.id))
            .execution_options(populate_existing=True)
        )
        result = await session.execute(stmt)
        return result.scalar_one_or_none()

    @staticmethod
    async def is_tenant_device_inst(
        session: AsyncSession,
        tenant_id: UUID,
        device_inst_id: UUID,
    ) -> bool:
        stmt = tenant_devices(tenant_id).with_only_columns(DeviceInst.id).where(
            DeviceInst.id == device_inst_id
        )
        result = await session.execute(stmt)
        return result.scalar_one_or_none() is not None

    @staticmethod
    async def get_tenant_device_insts_paged(
        session: AsyncSession,
        tenant_id: UUID,
        skip: int,
        limit: int,
        keyword: Optional[str] = None,
        name: Optional[str] = None,
        code: Optional[str] = None,
        purchase_date: Optional[str] = None,
        life_span: Optional[int] = None,
        desc: Optional[str] = None,
        status: Optional[int] = None,
        device_spec_id: Optional[UUID] = None,
        sort_by: str | None = None,
        sort_order: str = "ascend",
        tree_node_id: UUID | None = None,
        device_id: UUID | None = None,
        unassigned: bool = False,
    ) -> tuple:
        """Get paged DeviceInsts scoped to tenant, with total count."""
        base_join = with_workshop(tenant_devices(tenant_id), tenant_id, tree_node_id)
        if unassigned:
            base_join = base_join.where(DeviceTreeNode.id.is_(None))
        if device_id is not None:
            base_join = base_join.where(DeviceInst.id == device_id)
        if keyword:
            like = f"%{keyword.strip()}%"
            base_join = base_join.where(
                or_(
                    DeviceInst.name.ilike(like),
                    DeviceInst.code.ilike(like),
                    DeviceInst.desc.ilike(like),
                )
            )
        if name:
            base_join = base_join.where(DeviceInst.name.ilike(f"%{name.strip()}%"))
        if code:
            base_join = base_join.where(DeviceInst.code.ilike(f"%{code.strip()}%"))
        if purchase_date:
            base_join = base_join.where(DeviceInst.purchase_date == purchase_date)
        if life_span is not None:
            base_join = base_join.where(DeviceInst.life_span == life_span)
        if desc:
            base_join = base_join.where(DeviceInst.desc.ilike(f"%{desc.strip()}%"))
        if status is not None:
            base_join = base_join.where(DeviceInst.status == status)
        if device_spec_id is not None:
            base_join = base_join.where(DeviceInst.device_spec_id == device_spec_id)

        count_stmt = select(func.count()).select_from(base_join.subquery())
        count_result = await session.execute(count_stmt)
        total = count_result.scalar() or 0

        fetch_stmt = apply_sorting(
            base_join, DeviceInst, sort_by, sort_order or "ascend"
        ).order_by(DeviceInst.id).options(
            with_expression(DeviceInst.workshop_id, DeviceTreeNode.id),
            selectinload(DeviceInst.device_spec).selectinload(DeviceSpec.supplier),
            selectinload(DeviceInst.device_spec).selectinload(
                DeviceSpec.device_category
            ),
            selectinload(DeviceInst.sensor_monitorings).selectinload(
                SensorMonitoring.location
            ),
            selectinload(DeviceInst.sensor_monitorings).selectinload(
                SensorMonitoring.sensor
            ),
        ).offset(skip).limit(limit)
        result = await session.execute(fetch_stmt)
        items = result.scalars().all()

        return items, total

    @staticmethod
    async def get_tenant_health_archive_devices_paged(
        session: AsyncSession,
        tenant_id: UUID,
        skip: int,
        limit: int,
        device_category_id: UUID | None = None,
        device_spec_id: UUID | None = None,
        process_device_id: UUID | None = None,
    ) -> tuple[list[dict[str, Any]], bool]:
        monitored_devices = DeviceInstService._health_archive_monitored_devices(
            tenant_id
        )

        base_stmt = (
            select(
                DeviceInst.id,
                DeviceInst.name,
                DeviceInst.code,
                DeviceInst.desc,
                DeviceInst.status,
                DeviceInst.active,
                DeviceInst.available,
                DeviceSpec.id.label("device_spec_id"),
                DeviceSpec.name.label("device_spec_name"),
                DeviceSpec.model.label("device_spec_model"),
                DeviceSpec.brand.label("device_spec_brand"),
                DeviceCategory.id.label("device_category_id"),
                DeviceCategory.name.label("device_category_name"),
                DeviceCategory.color.label("device_category_color"),
                monitored_devices.c.active_binding_count,
                monitored_devices.c.historical_point_count,
                monitored_devices.c.last_monitored_at,
            )
            .join(monitored_devices, monitored_devices.c.device_id == DeviceInst.id)
            .join(DeviceSpec, DeviceInst.device_spec_id == DeviceSpec.id)
            .join(DeviceCategory, DeviceSpec.device_category_id == DeviceCategory.id)
            .where(DeviceCategory.tenant_id == tenant_id)
        )

        if device_category_id is not None:
            selected_categories = (
                select(DeviceCategory.id)
                .where(
                    DeviceCategory.id == device_category_id,
                    DeviceCategory.tenant_id == tenant_id,
                )
                .cte(name="selected_device_categories", recursive=True)
            )
            selected_categories = selected_categories.union_all(
                select(DeviceCategory.id).where(
                    DeviceCategory.parent_id == selected_categories.c.id,
                    DeviceCategory.tenant_id == tenant_id,
                )
            )
            base_stmt = base_stmt.where(
                DeviceCategory.id.in_(select(selected_categories.c.id))
            )
        if device_spec_id is not None:
            base_stmt = base_stmt.where(DeviceSpec.id == device_spec_id)
        if process_device_id is not None:
            belongs_to_group = exists(
                select(ProcessDeviceItem.id)
                .join(
                    ProcessDevice,
                    ProcessDevice.id == ProcessDeviceItem.process_device_id,
                )
                .join(Process, Process.id == ProcessDevice.process_id)
                .where(
                    ProcessDeviceItem.device_inst_id == DeviceInst.id,
                    ProcessDeviceItem.process_device_id == process_device_id,
                    Process.tenant_id == tenant_id,
                )
            )
            base_stmt = base_stmt.where(belongs_to_group)

        base_stmt = base_stmt.order_by(DeviceInst.name.asc(), DeviceInst.id.asc())

        rows = (
            await session.execute(base_stmt.offset(skip).limit(limit + 1))
        ).all()

        has_more = len(rows) > limit
        rows = rows[:limit]

        items = [
            {
                "id": row.id,
                "name": row.name,
                "code": row.code,
                "desc": row.desc,
                "status": row.status,
                "active": row.active,
                "available": row.available,
                "deviceSpec": {
                    "id": row.device_spec_id,
                    "name": row.device_spec_name,
                    "model": row.device_spec_model,
                    "brand": row.device_spec_brand,
                },
                "deviceCategory": {
                    "id": row.device_category_id,
                    "name": row.device_category_name,
                    "color": row.device_category_color,
                },
                "activeBindingCount": row.active_binding_count or 0,
                "historicalPointCount": row.historical_point_count or 0,
                "lastMonitoredAt": row.last_monitored_at,
            }
            for row in rows
        ]
        return items, has_more

    @staticmethod
    async def get_tenant_health_archive_device_filters(
        session: AsyncSession,
        tenant_id: UUID,
    ) -> dict[str, list[dict[str, Any]]]:
        monitored_devices = DeviceInstService._health_archive_monitored_devices(
            tenant_id
        )
        monitored_join = (
            select(DeviceInst.id)
            .join(
                monitored_devices,
                monitored_devices.c.device_id == DeviceInst.id,
            )
            .subquery()
        )

        category_stmt = (
            select(
                DeviceCategory.id,
                DeviceCategory.name,
                DeviceCategory.parent_id,
            )
            .where(DeviceCategory.tenant_id == tenant_id)
            .order_by(DeviceCategory.name.asc(), DeviceCategory.id.asc())
        )
        spec_stmt = (
            select(
                DeviceSpec.id,
                DeviceSpec.name,
                DeviceSpec.device_category_id,
            )
            .join(DeviceInst, DeviceInst.device_spec_id == DeviceSpec.id)
            .join(monitored_join, monitored_join.c.id == DeviceInst.id)
            .join(
                DeviceCategory,
                DeviceCategory.id == DeviceSpec.device_category_id,
            )
            .where(DeviceCategory.tenant_id == tenant_id)
            .distinct()
            .order_by(DeviceSpec.name.asc(), DeviceSpec.id.asc())
        )
        group_stmt = (
            select(
                ProcessDevice.id,
                ProcessDevice.code,
                Process.name.label("process_name"),
                DeviceInst.device_spec_id,
            )
            .join(
                ProcessDeviceItem,
                ProcessDeviceItem.process_device_id == ProcessDevice.id,
            )
            .join(DeviceInst, DeviceInst.id == ProcessDeviceItem.device_inst_id)
            .join(monitored_join, monitored_join.c.id == DeviceInst.id)
            .join(Process, Process.id == ProcessDevice.process_id)
            .join(DeviceSpec, DeviceSpec.id == DeviceInst.device_spec_id)
            .join(
                DeviceCategory,
                DeviceCategory.id == DeviceSpec.device_category_id,
            )
            .where(
                Process.tenant_id == tenant_id,
                DeviceCategory.tenant_id == tenant_id,
            )
            .distinct()
            .order_by(Process.name.asc(), ProcessDevice.code.asc(), ProcessDevice.id.asc())
        )

        category_rows = (await session.execute(category_stmt)).all()
        spec_rows = (await session.execute(spec_stmt)).all()
        group_rows = (await session.execute(group_stmt)).all()
        category_by_id = {row.id: row for row in category_rows}
        visible_category_ids = {row.device_category_id for row in spec_rows}
        pending_category_ids = list(visible_category_ids)
        while pending_category_ids:
            category_id = pending_category_ids.pop()
            category = category_by_id.get(category_id)
            parent_id = category.parent_id if category is not None else None
            if parent_id is not None and parent_id not in visible_category_ids:
                visible_category_ids.add(parent_id)
                pending_category_ids.append(parent_id)

        groups: dict[UUID, dict[str, Any]] = {}
        for row in group_rows:
            group = groups.setdefault(
                row.id,
                {
                    "id": row.id,
                    "name": row.process_name or row.code,
                    "deviceSpecIds": [],
                },
            )
            if row.device_spec_id not in group["deviceSpecIds"]:
                group["deviceSpecIds"].append(row.device_spec_id)

        return {
            "categories": [
                {
                    "id": row.id,
                    "name": row.name,
                    "parentId": row.parent_id,
                }
                for row in category_rows
                if row.id in visible_category_ids
            ],
            "specs": [
                {
                    "id": row.id,
                    "name": row.name,
                    "deviceCategoryId": row.device_category_id,
                }
                for row in spec_rows
            ],
            "groups": list(groups.values()),
        }

    @staticmethod
    async def create(session: AsyncSession, tenant_id: UUID, data: dict) -> DeviceInst:
        workshop_id = data.pop("workshop_id", None)
        db_obj = DeviceInst(**data)
        session.add(db_obj)
        if workshop_id is not None:
            await session.flush()
            await DeviceTreeService.assign(session, tenant_id, [db_obj.id], workshop_id)
        await session.commit()
        await session.refresh(db_obj)
        db_obj.workshop_id = workshop_id
        return db_obj

    @staticmethod
    async def update(session: AsyncSession, tenant_id: UUID, db_obj: DeviceInst, data: dict) -> DeviceInst:
        workshop_id = db_obj.workshop_id
        if "workshop_id" in data:
            workshop_id = data.pop("workshop_id")
            await DeviceTreeService.assign(session, tenant_id, [db_obj.id], workshop_id)
        for key, value in data.items():
            setattr(db_obj, key, value)
        await session.commit()
        await session.refresh(db_obj)
        db_obj.workshop_id = workshop_id
        return db_obj

    @staticmethod
    async def delete(session: AsyncSession, db_obj: DeviceInst) -> None:
        await session.delete(db_obj)
        await session.commit()

    @staticmethod
    async def attach_diagnosis_task_summary(
        session: AsyncSession,
        items: List[Any],
    ) -> None:
        """Attach diagnosis_task_completed and diagnosis_task_total to each DeviceInst."""
        sn_by_device: dict[Any, set[str]] = {}
        all_sns: set[str] = set()
        for item in items:
            monitorings = getattr(item, "sensor_monitorings", None) or []
            device_sns = {
                m.sensor.sn
                for m in monitorings
                if getattr(m, "sensor", None) is not None and getattr(m.sensor, "sn", None)
            }
            sn_by_device[getattr(item, "id", id(item))] = device_sns
            all_sns.update(device_sns)

        if not all_sns:
            for item in items:
                item.diagnosis_task_completed = 0
                item.diagnosis_task_total = 0
            return

        stmt = (
            select(
                SensorTask.sn,
                func.count(SensorTask.id).label("total"),
                func.coalesce(
                    func.sum(
                        case(
                            (SensorTask.status == SENSOR_TASK_STATUS_DONE, 1),
                            else_=0,
                        )
                    ),
                    0,
                ).label("completed"),
            )
            .where(
                SensorTask.sn.in_(all_sns),
                SensorTask.action == FFT_COLLECTION_ACTION,
            )
            .group_by(SensorTask.sn)
        )
        rows = (await session.execute(stmt)).all()
        counts_by_sn = {
            row.sn: (int(row.completed or 0), int(row.total or 0))
            for row in rows
        }
        for item in items:
            device_sns = sn_by_device.get(getattr(item, "id", id(item)), set())
            item.diagnosis_task_completed = sum(
                counts_by_sn.get(sn, (0, 0))[0] for sn in device_sns
            )
            item.diagnosis_task_total = sum(
                counts_by_sn.get(sn, (0, 0))[1] for sn in device_sns
            )

    @staticmethod
    async def create_diagnosis_tasks(
        session: AsyncSession,
        device_id: UUID,
        location_ids: Optional[List[UUID]] = None,
    ) -> dict[str, Any]:
        """Create FFT feature collection task(s) for a device's monitoring point(s)."""
        stmt = (
            select(SensorMonitoring)
            .options(
                selectinload(SensorMonitoring.sensor),
                selectinload(SensorMonitoring.location),
            )
            .where(
                SensorMonitoring.device_inst_id == device_id,
                SensorMonitoring.status == 1,
            )
            .order_by(SensorMonitoring.bound_at.asc())
        )
        bindings = list((await session.execute(stmt)).scalars().all())
        valid_bindings = [
            b
            for b in bindings
            if getattr(b, "sensor", None) is not None and getattr(b.sensor, "sn", None)
        ]
        if not valid_bindings:
            raise ValueError("该设备暂未绑定有效测点传感器")

        requested_ids = list(dict.fromkeys(location_ids or []))
        if requested_ids:
            target_bindings: List[SensorMonitoring] = []
            for req_id in requested_ids:
                matched = next(
                    (
                        b
                        for b in valid_bindings
                        if b.location_id == req_id or b.id == req_id
                    ),
                    None,
                )
                if matched is None:
                    raise ValueError("所选测点不存在或未绑定有效传感器")
                if matched not in target_bindings:
                    target_bindings.append(matched)
        else:
            if len(valid_bindings) == 1:
                target_bindings = valid_bindings
            else:
                raise ValueError("该设备包含多个测点，请选择要诊断的测点")

        created_tasks: List[SensorTask] = []
        for binding in target_bindings:
            location_name = (
                binding.location.name
                if getattr(binding, "location", None) is not None
                and getattr(binding.location, "name", None)
                else "默认测点"
            )
            task = await create_fft_collection_task(
                session=session,
                sn=binding.sensor.sn,
                reason=f"手动发起设备诊断 (测点: {location_name})",
                task_purpose=TASK_PURPOSE_FFT_DIAGNOSIS,
            )
            created_tasks.append(task)

        dummy_device = type(
            "_DeviceSummaryHolder",
            (),
            {"id": device_id, "sensor_monitorings": valid_bindings},
        )()
        await DeviceInstService.attach_diagnosis_task_summary(session, [dummy_device])

        return {
            "tasks": [
                {
                    "id": str(t.id),
                    "sn": t.sn,
                    "action": t.action,
                    "val": t.val,
                    "status": t.status,
                    "create_time": t.create_time,
                }
                for t in created_tasks
            ],
            "diagnosis_task_completed": dummy_device.diagnosis_task_completed,
            "diagnosis_task_total": dummy_device.diagnosis_task_total,
        }


def generate_standard_service(model_class):
    """Factory class to generate basic CRUD services to avoid excessive boilerplate"""
