"""Device organization is independent of equipment categories and monitoring groups."""

from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pub.contract.devices import DeviceTreeNodeUpdate
from pub.exceptions.domain_exception import DomainException
from pub.models.customer import Location, Tenant
from pub.models.sensor import Sensor, SensorMonitoring
from pub.services.sensor.sensor_monitoring_service import SensorMonitoringService
from pub.models.org import Employee
from pub.models.device import (
    DeviceCategory,
    DeviceInst,
    DeviceSpec,
    DeviceTreeAssignment as Assignment,
    DeviceTreeMember as Member,
    DeviceTreeNode as Node,
)

WORKSHOP_LEVEL = 4


def tenant_devices(tenant_id: UUID):
    return (
        select(DeviceInst)
        .join(DeviceSpec, DeviceInst.device_spec_id == DeviceSpec.id)
        .join(DeviceCategory, DeviceSpec.device_category_id == DeviceCategory.id)
        .where(DeviceCategory.tenant_id == tenant_id)
    )


def with_workshop(stmt, tenant_id: UUID, tree_node_id: UUID | None = None):
    """Join at most one workshop per device, optionally restricted to a subtree."""
    stmt = stmt.outerjoin(Assignment, Assignment.device_inst_id == DeviceInst.id).outerjoin(
        Node, (Node.id == Assignment.workshop_id) & (Node.tenant_id == tenant_id)
    )
    if tree_node_id is None:
        return stmt

    subtree = (
        select(Node.id, Node.level)
        .where(Node.tenant_id == tenant_id, Node.id == tree_node_id)
        .cte("device_subtree", recursive=True)
    )
    subtree = subtree.union_all(
        select(Node.id, Node.level).where(
            Node.tenant_id == tenant_id,
            Node.parent_id == subtree.c.id,
            Node.level == subtree.c.level + 1,
        )
    )
    return stmt.where(Node.id.in_(select(subtree.c.id)))


class DeviceTreeService:
    @staticmethod
    def _nodes(tenant_id: UUID):
        return (
            select(
                Node.id,
                Node.parent_id,
                Node.level,
                Node.name,
                Employee.id.label("leader_id"),
                Employee.name.label("leader_name"),
            )
            .outerjoin(Member, (Member.node_id == Node.id) & Member.is_leader.is_(True))
            .outerjoin(
                Employee,
                (Employee.id == Member.employee_id)
                & (Employee.tenant_id == tenant_id)
                & Employee.active.is_(True),
            )
            .where(Node.tenant_id == tenant_id)
            .order_by(Node.level, Node.name, Node.id)
        )

    @classmethod
    async def get_organizations(cls, session: AsyncSession, tenant_id: UUID) -> dict:
        """List direct members and roll device counts up to each ancestor."""
        rows = (await session.execute(cls._nodes(tenant_id))).mappings()
        nodes = {row.id: dict(row, employee_ids=[], device_count=0) for row in rows}
        employees = (
            (
                await session.execute(
                    select(Employee.id, Employee.name, Employee.code)
                    .where(Employee.tenant_id == tenant_id, Employee.active.is_(True))
                    .order_by(Employee.name, Employee.code, Employee.id)
                )
            )
            .mappings()
            .all()
        )
        memberships = await session.execute(
            select(Member.node_id, Member.employee_id)
            .join(Node, Node.id == Member.node_id)
            .join(Employee, Employee.id == Member.employee_id)
            .where(
                Node.tenant_id == tenant_id,
                Employee.tenant_id == tenant_id,
                Employee.active.is_(True),
            )
            .order_by(Member.employee_id)
        )
        for row in memberships:
            nodes[row.node_id]["employee_ids"].append(row.employee_id)
        counts = await session.execute(
            tenant_devices(tenant_id)
            .join(Assignment, Assignment.device_inst_id == DeviceInst.id)
            .with_only_columns(Assignment.workshop_id, func.count(DeviceInst.id))
            .group_by(Assignment.workshop_id)
        )
        for workshop_id, count in counts:
            if workshop_id in nodes:
                nodes[workshop_id]["device_count"] = count
        # _nodes orders parents before children.
        for node in reversed(nodes.values()):
            parent = nodes.get(node["parent_id"])
            if parent:
                parent["device_count"] += node["device_count"]
        return {"nodes": list(nodes.values()), "employees": employees}

    @classmethod
    async def get_tree(cls, session: AsyncSession, tenant_id: UUID) -> dict:
        # Keep bindings separate: counts and device pagination use distinct devices.
        nodes = await session.execute(cls._nodes(tenant_id))
        devices = await session.execute(
            with_workshop(tenant_devices(tenant_id), tenant_id)
            .with_only_columns(
                DeviceInst.id, DeviceInst.name, DeviceInst.code, Node.id.label("workshop_id")
            )
            .order_by(DeviceInst.name, DeviceInst.id)
        )
        bindings = await session.execute(
            select(
                SensorMonitoring.id,
                SensorMonitoring.device_inst_id,
                SensorMonitoring.location_id,
                SensorMonitoring.sensor_id,
                SensorMonitoring.direction,
                SensorMonitoring.anomaly,
                SensorMonitoring.bound_at,
                Sensor.sn,
                Location.name.label("location_name"),
            )
            .join(Sensor, Sensor.id == SensorMonitoring.sensor_id)
            .join(Location, Location.id == SensorMonitoring.location_id)
            .where(
                SensorMonitoring.device_inst_id.in_(
                    tenant_devices(tenant_id).with_only_columns(DeviceInst.id)
                ),
                SensorMonitoring.status == 1,
                Location.tenant_id == tenant_id,
                Sensor.id.in_(SensorMonitoringService.tenant_sensor_ids(tenant_id)),
            )
            .order_by(Location.name, Sensor.sn, SensorMonitoring.id)
        )
        return {
            "nodes": nodes.mappings().all(),
            "devices": devices.mappings().all(),
            "bindings": bindings.mappings().all(),
        }

    @staticmethod
    async def _lock_node(session: AsyncSession, tenant_id: UUID, node_id: UUID) -> Node:
        node = await session.scalar(
            select(Node).where(Node.id == node_id, Node.tenant_id == tenant_id).with_for_update()
        )
        if node is None:
            raise DomainException(code=404, message="设备树节点不存在")
        return node

    @staticmethod
    async def _save_members(session: AsyncSession, node: Node, item: DeviceTreeNodeUpdate) -> None:
        fields = item.model_fields_set
        if not fields.intersection({"employee_ids", "leader_id"}):
            return
        # Keep unspecified assignments. A former leader stays a member unless removed.
        current = (
            await session.execute(
                select(Member.employee_id, Member.is_leader)
                .join(Employee, Member.employee_id == Employee.id)
                .where(
                    Member.node_id == node.id,
                    Employee.tenant_id == node.tenant_id,
                    Employee.active.is_(True),
                )
                .with_for_update()
            )
        ).all()
        leader = (
            item.leader_id
            if "leader_id" in fields
            else next((row.employee_id for row in current if row.is_leader), None)
        )
        ids = (
            set(item.employee_ids)
            if "employee_ids" in fields
            else {row.employee_id for row in current}
        )
        if leader is not None:
            ids.add(leader)
        if ids:
            valid = await session.scalars(
                select(Employee.id)
                .where(
                    Employee.tenant_id == node.tenant_id,
                    Employee.active.is_(True),
                    Employee.id.in_(ids),
                )
                .with_for_update()
            )
            if set(valid) != ids:
                raise DomainException(code=400, message="所选负责人或成员不可用，请刷新后重新选择")
        await session.execute(delete(Member).where(Member.node_id == node.id))
        session.add_all(
            Member(node_id=node.id, employee_id=emp, is_leader=True if emp == leader else None)
            for emp in ids
        )

    @classmethod
    async def save_node(
        cls,
        session: AsyncSession,
        tenant_id: UUID,
        item: DeviceTreeNodeUpdate,
        *,
        parent_id: UUID | None = None,
        node_id: UUID | None = None,
    ) -> Node:
        # Serialize sibling checks, including roots (NULL parent is not unique in MySQL).
        await session.execute(select(Tenant.id).where(Tenant.id == tenant_id).with_for_update())
        if node_id is not None:
            node = await cls._lock_node(session, tenant_id, node_id)
            parent_id = node.parent_id
            if "parent_id" in item.model_fields_set and item.parent_id != parent_id:
                if node.level == 1 or item.parent_id is None:
                    raise DomainException(code=400, message="只有集团可位于顶层")
                parent = await cls._lock_node(session, tenant_id, item.parent_id)
                # A strict one-level decrease also rules out self and descendant moves.
                if parent.level != node.level - 1:
                    raise DomainException(code=400, message="请选择相邻层级的上级组织")
                parent_id = parent.id
        else:
            level = 1
            if parent_id is not None:
                parent = await cls._lock_node(session, tenant_id, parent_id)
                if parent.level >= WORKSHOP_LEVEL:
                    raise DomainException(code=400, message="车间下只能分配设备")
                level = parent.level + 1
            node = Node(tenant_id=tenant_id, parent_id=parent_id, level=level)

        name = item.name if item.name is not None else node.name
        if node_id is None or name != node.name or parent_id != node.parent_id:
            sibling = select(Node.id).where(
                Node.tenant_id == tenant_id, Node.parent_id == parent_id, Node.name == name
            )
            if node_id is not None:
                sibling = sibling.where(Node.id != node_id)
            if await session.scalar(sibling.with_for_update()):
                raise DomainException(code=409, message="同级节点名称已存在")
            node.name = name
            node.parent_id = parent_id
        session.add(node)
        await session.flush()
        await cls._save_members(session, node, item)
        await session.commit()
        return node

    @classmethod
    async def delete_node(cls, session: AsyncSession, tenant_id: UUID, node_id: UUID) -> None:
        node = await cls._lock_node(session, tenant_id, node_id)
        child = select(Node.id).where(Node.parent_id == node_id).limit(1)
        device = select(Assignment.device_inst_id).where(Assignment.workshop_id == node_id).limit(1)
        if await session.scalar(child) or await session.scalar(device):
            raise DomainException(code=409, message="请先移走设备并删除下级节点")
        await session.delete(node)
        await session.commit()

    @classmethod
    async def assign(
        cls,
        session: AsyncSession,
        tenant_id: UUID,
        device_ids: list[UUID],
        workshop_id: UUID | None,
    ) -> None:
        """Validate the entire selection before replacing it. The caller owns the transaction."""
        if workshop_id is not None:
            workshop = await cls._lock_node(session, tenant_id, workshop_id)
            if workshop.level != WORKSHOP_LEVEL:
                raise DomainException(code=400, message="设备只能分配到车间")

        ids = set(device_ids)
        owned = await session.scalars(
            tenant_devices(tenant_id)
            .with_only_columns(DeviceInst.id)
            .where(DeviceInst.id.in_(ids))
            .with_for_update()
        )
        if set(owned) != ids:
            raise DomainException(code=404, message="所选设备不存在")

        await session.execute(delete(Assignment).where(Assignment.device_inst_id.in_(ids)))
        if workshop_id is not None:
            session.add_all(Assignment(device_inst_id=i, workshop_id=workshop_id) for i in ids)
