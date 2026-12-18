from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import create_engine, delete, event, select, update
from sqlalchemy.orm import Session

from app.main import app
from app.routers.devices import get_current_account, get_session
from pub.models import Base, import_all_models
from pub.models.customer import HealthCheckFreq, Location, Supplier, Tenant, TenantSensor
from pub.models.device import (
    DeviceCategory,
    DeviceInst,
    DeviceOperationSchedule,
    DeviceSpec,
    DeviceTreeAssignment,
    DeviceTreeMember,
    DeviceTreeNode,
)
from pub.models.org import Employee
from pub.models.sensor import Sensor, SensorBatch, SensorMonitoring, SensorTask, SimCard
from pub.services.sensor.sensor_monitoring_service import SensorMonitoringService


@pytest.fixture
def tree_db(monkeypatch):
    """Run the real API queries against a disposable database with foreign keys."""
    import_all_models()
    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def enable_constraints(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    models = (
        Tenant,
        HealthCheckFreq,
        Supplier,
        DeviceCategory,
        DeviceOperationSchedule,
        DeviceSpec,
        DeviceInst,
        DeviceTreeNode,
        Employee,
        DeviceTreeMember,
        DeviceTreeAssignment,
        Location,
        Sensor,
        SensorBatch,
        TenantSensor,
        SimCard,
        SensorMonitoring,
        SensorTask,
    )
    Base.metadata.create_all(engine, tables=[model.__table__ for model in models])
    account = SimpleNamespace(tenant_id=uuid4())
    other = uuid4()
    with Session(engine, expire_on_commit=False) as db:
        for number, tenant_id in enumerate([account.tenant_id, other]):
            batch_id = uuid4()
            db.add(
                SensorBatch(
                    id=batch_id,
                    tenant_id=tenant_id,
                    code=f"B{number}",
                    sn="VS",
                    qty=4,
                    sensor_type_id=uuid4(),
                )
            )
            for i in range(4):
                db.add(Sensor(sn=f"VS-{number}012{i}", sensor_batch_id=batch_id, active=False))
            for name in ("驱动端", "非驱动端", "泵端轴承"):
                db.add(Location(name=name, tenant_id=tenant_id))
            for i in range(4):
                db.add(
                    Employee(
                        tenant_id=tenant_id, code=f"{number}-{i}", name=f"成员{i}", active=i != 3
                    )
                )
            category_id = uuid4()
            db.add(Tenant(id=tenant_id, code=str(number), name="测试租户"))
            db.add(
                DeviceCategory(
                    id=category_id,
                    name=f"分类{number}",
                    tenant_id=tenant_id,
                    health_check_freq_id=uuid4(),
                )
            )
            spec_id = uuid4()
            db.add(
                DeviceSpec(
                    id=spec_id,
                    name="电机",
                    brand="测试",
                    model="M",
                    supplier_id=uuid4(),
                    device_category_id=category_id,
                )
            )
            for i in range(3):
                code = f"M{number}-{i}"
                db.add(DeviceInst(name=f"电机{code}", code=code, device_spec_id=spec_id))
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
                    )
                },
            )

    monkeypatch.setitem(app.dependency_overrides, get_session, session_dependency)
    monkeypatch.setitem(app.dependency_overrides, get_current_account, lambda: account)
    monkeypatch.setattr("pub.decorators.dashboard_cache._invalidate_cache", lambda *args: None)
    monkeypatch.setattr("pub.services.bg_handle_config_change", AsyncMock())
    monkeypatch.setattr(SensorMonitoringService, "_notify_binding_sensors", AsyncMock())
    yield account, other
    engine.dispose()


async def request(client, method, path, code=0, **kwargs):
    response = await client.request(method, path, **kwargs)
    body = response.json()
    assert body["code"] == code, body["message"]
    return body["data"]


async def branch(client):
    parent = None
    ids = []
    for level, name in enumerate(["集团", "公司", "工厂", "车间"], 1):
        node = await request(
            client,
            "POST",
            "device-tree/nodes",
            json={
                "parent_id": parent,
                "name": f" {name} ",
            },
        )
        assert node["level"] == level and node["name"] == name
        parent = node["id"]
        ids.append(parent)
    return ids


@pytest.mark.asyncio
async def test_move_organization_keeps_subtree_and_rejects_invalid_parents(tree_db):
    account, other = tree_db
    path = "device-tree/nodes"
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        group, company, factory, workshop = await branch(client)
        second = (await request(client, "POST", path, json={"name": "另一集团"}))["id"]
        leader = (await request(client, "GET", path))["employees"][0]["id"]
        url = f"{path}/{company}"
        await request(client, "PUT", url, json={"leader_id": leader})
        device = (await request(client, "GET", "device-tree"))["devices"][0]["id"]
        await request(client, "PUT", "device-tree/assignments",
                      json={"device_ids": [device], "workshop_id": workshop})
        for invalid in (None, company, factory, workshop):
            await request(client, "PUT", url, 400, json={"parent_id": invalid})
        await request(client, "PUT", f"{path}/{group}", 400, json={"parent_id": second})
        local = account.tenant_id
        account.tenant_id = other
        foreign = (await request(client, "POST", path, json={"name": "其他集团"}))["id"]
        account.tenant_id = local
        await request(client, "PUT", url, 404, json={"parent_id": foreign})
        await request(client, "PUT", url, json={"parent_id": second})
        await request(client, "POST", path, json={"name": "公司", "parent_id": group})
        await request(client, "PUT", url, 409, json={"parent_id": group})
        rows = {row["id"]: row for row in (await request(client, "GET", path))["nodes"]}
        assert rows[group]["device_count"] == 0 and rows[second]["device_count"] == 1
        assert rows[company]["parent_id"] == second and rows[factory]["parent_id"] == company
        assert rows[company]["leader_id"] == leader and rows[company]["employee_ids"] == [leader]


@pytest.mark.asyncio
async def test_move_sensor_is_atomic_and_keeps_old_point_history(tree_db):
    path = "sensor-monitorings"
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        devices = (await request(client, "GET", "device-tree"))["devices"]
        sensors = (await request(client, "GET", f"{path}/available-sensors"))["items"]
        locations = (await request(client, "GET", "locations"))["items"]
        source = dict(device_inst_id=devices[0]["id"], location_id=locations[0]["id"],
                      sensor_id=sensors[0]["id"], status=1)
        old = await request(client, "POST", path, json=source)
        dest = {**source, "device_inst_id": devices[1]["id"]}
        await request(client, "POST", path, json={**dest, "sensor_id": sensors[1]["id"]})
        await request(client, "PUT", f"{path}/{old['id']}", 409, json=dest)
        assert old["id"] in {b["id"] for b in (await request(client, "GET", "device-tree"))["bindings"]}
        dest["location_id"] = locations[1]["id"]
        new = await request(client, "PUT", f"{path}/{old['id']}", json=dest)
        assert new["id"] != old["id"] and new["device_inst_id"] == devices[1]["id"]
        history = await request(client, "GET", path, params={"device_inst_id": devices[0]["id"]})
        assert history["items"][0]["unbound_at"]


@pytest.mark.asyncio
async def test_tree_assignment_filters_before_paging_and_preserves_legacy_devices(tree_db):
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        tree = await request(client, "GET", "device-tree")
        assert tree["nodes"] == []
        assert len(tree["devices"]) == 3
        assert all(d["workshop_id"] is None for d in tree["devices"])
        ids = [d["id"] for d in tree["devices"]]
        levels = await branch(client)
        workshop = levels[-1]
        payload = {"device_ids": ids[:2], "workshop_id": workshop}
        await request(client, "PUT", "device-tree/assignments", json=payload)
        for node in levels:
            page = await request(
                client,
                "GET",
                "device-insts",
                params={
                    "tree_node_id": node,
                    "skip": 1,
                    "limit": 1,
                    "sort_by": "code",
                    "name": "电机",
                },
            )
            assert page["total"] == 2
            assert [d["id"] for d in page["items"]] == ids[1:2]
            assert page["items"][0]["workshop_id"] == workshop
        page = await request(client, "GET", "device-insts?unassigned=true")
        assert [d["id"] for d in page["items"]] == ids[2:]
        page = await request(client, "GET", "device-insts", params={"device_id": ids[0]})
        assert page["total"] == 1 and page["items"][0]["id"] == ids[0]
        await request(client, "DELETE", f"device-tree/nodes/{workshop}", 409)
        payload["workshop_id"] = None
        await request(client, "PUT", "device-tree/assignments", json=payload)
        await request(client, "DELETE", f"device-tree/nodes/{workshop}")
        assert (await request(client, "GET", "device-insts?unassigned=true"))["total"] == 3


@pytest.mark.asyncio
async def test_tree_validates_levels_names_and_tenant_boundaries_atomically(tree_db):
    account, other = tree_db
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        group, company, factory, workshop = await branch(client)
        ids = [d["id"] for d in (await request(client, "GET", "device-tree"))["devices"]]
        await request(client, "POST", "device-tree/nodes", 422, json={"name": "  "})
        await request(client, "POST", "device-tree/nodes", 409, json={"name": "集团"})
        await request(
            client, "POST", "device-tree/nodes", 400, json={"name": "越级", "parent_id": workshop}
        )
        await request(client, "DELETE", f"device-tree/nodes/{company}", 409)
        await request(
            client,
            "PUT",
            "device-tree/assignments",
            400,
            json={"device_ids": ids, "workshop_id": factory},
        )
        renamed = await request(
            client, "PUT", f"device-tree/nodes/{group}", json={"name": "新集团"}
        )
        assert renamed["name"] == "新集团"
        account.tenant_id = other
        tree = await request(client, "GET", "device-tree")
        assert tree["nodes"] == []
        local = tree["devices"][0]["id"]
        local_workshop = (await branch(client))[-1]
        await request(
            client, "POST", "device-tree/nodes", 404, json={"name": "新公司", "parent_id": group}
        )
        await request(client, "PUT", f"device-tree/nodes/{company}", 404, json={"name": "新公司"})
        await request(client, "DELETE", f"device-tree/nodes/{workshop}", 404)
        await request(
            client,
            "PUT",
            "device-tree/assignments",
            404,
            json={"device_ids": [local], "workshop_id": workshop},
        )
        await request(
            client,
            "PUT",
            "device-tree/assignments",
            404,
            json={"device_ids": [local, ids[0]], "workshop_id": local_workshop},
        )
        assert (await request(client, "GET", "device-insts?unassigned=true"))["total"] == 3
        assert (await request(client, "GET", f"device-insts?tree_node_id={group}"))["total"] == 0


@pytest.mark.asyncio
async def test_moving_device_between_same_named_workshops_keeps_only_one_parent(tree_db):
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        group, company, factory, workshop = await branch(client)
        second_factory = await request(
            client, "POST", "device-tree/nodes", json={"name": "二厂", "parent_id": company}
        )
        second = await request(
            client,
            "POST",
            "device-tree/nodes",
            json={"name": "车间", "parent_id": second_factory["id"]},
        )
        device = (await request(client, "GET", "device-tree"))["devices"][0]
        for target in (workshop, second["id"]):
            await request(
                client,
                "PUT",
                "device-tree/assignments",
                json={"device_ids": [device["id"]], "workshop_id": target},
            )
        for node, expected in [(factory, 0), (second["id"], 1), (group, 1)]:
            page = await request(client, "GET", "device-insts", params={"tree_node_id": node})
            assert page["total"] == expected
        tree = await request(client, "GET", "device-tree")
        assert [d["workshop_id"] for d in tree["devices"] if d["id"] == device["id"]] == [
            second["id"]
        ]


@pytest.mark.asyncio
async def test_device_crud_saves_workshop_and_omitted_field_keeps_it(tree_db):
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        group, _, _, workshop = await branch(client)
        spec = (await request(client, "GET", "device-insts"))["items"][0]["device_spec_id"]
        payload = {"device_spec_id": spec, "name": "测试泵", "code": "P1", "workshop_id": group}
        await request(client, "POST", "device-insts", 400, json=payload)
        payload["workshop_id"] = workshop
        device = await request(client, "POST", "device-insts", json=payload)
        path = f"device-insts/{device['id']}"
        await request(client, "PUT", path, json={"name": "新泵"})
        assert (await request(client, "GET", path))["workshop_id"] == workshop
        await request(client, "PUT", path, json={"workshop_id": None})
        assert (await request(client, "GET", path))["workshop_id"] is None
        await request(client, "PUT", path, json={"workshop_id": workshop})
        await request(client, "DELETE", path)
        await request(client, "DELETE", f"device-tree/nodes/{workshop}")


@pytest.mark.asyncio
async def test_production_organization_people_and_counts_at_every_level(tree_db):
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        data = await request(client, "GET", "device-tree/nodes")
        assert all(set(e) == {"id", "code", "name"} for e in data["employees"])
        lead, second, third = [e["id"] for e in data["employees"]]
        parent = None
        for name in ("集团", "公司", "工厂", "车间"):
            node = await request(
                client,
                "POST",
                "device-tree/nodes",
                json={
                    "name": name,
                    "parent_id": parent,
                    "leader_id": lead,
                    "employee_ids": [second, third, second],
                },
            )
            parent = node["id"]
        tree = await request(client, "GET", "device-tree")
        assert all(n["leader_name"] == "成员0" for n in tree["nodes"])
        assert all("employee_ids" not in n for n in tree["nodes"])
        await request(
            client,
            "PUT",
            "device-tree/assignments",
            json={
                "device_ids": [d["id"] for d in tree["devices"][:2]],
                "workshop_id": parent,
            },
        )
        data = await request(client, "GET", "device-tree/nodes")
        assert len(data["nodes"]) == 4
        for row in data["nodes"]:
            assert row["leader_id"] == lead
            assert set(row["employee_ids"]) == {lead, second, third}
            assert row["device_count"] == 2

        path = f"device-tree/nodes/{parent}"
        await request(client, "PUT", path, json={"name": "二车间"})
        await request(client, "PUT", path, json={"leader_id": second})
        updated = (await request(client, "GET", "device-tree/nodes"))["nodes"][-1]
        assert updated["name"] == "二车间"
        assert updated["leader_id"] == second
        assert set(updated["employee_ids"]) == {lead, second, third}
        await request(client, "PUT", path, json={"name": "二车间", "employee_ids": []})
        updated = (await request(client, "GET", "device-tree/nodes"))["nodes"][-1]
        assert updated["employee_ids"] == [second]
        await request(client, "PUT", path, json={"name": "二车间", "leader_id": None})
        updated = (await request(client, "GET", "device-tree/nodes"))["nodes"][-1]
        assert updated["leader_id"] is None and updated["employee_ids"] == [second]


@pytest.mark.asyncio
async def test_invalid_organization_members_cannot_partially_save(tree_db):
    account, other = tree_db
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        local = account.tenant_id
        account.tenant_id = other
        foreign = (await request(client, "GET", "device-tree/nodes"))["employees"][0]["id"]
        account.tenant_id = local
        leader = (await request(client, "GET", "device-tree/nodes"))["employees"][0]["id"]
        await request(
            client,
            "POST",
            "device-tree/nodes",
            400,
            json={"name": "不应保存", "leader_id": foreign},
        )
        node = await request(
            client, "POST", "device-tree/nodes", json={"name": "原集团", "leader_id": leader}
        )
        path = f"device-tree/nodes/{node['id']}"
        await request(
            client,
            "PUT",
            path,
            400,
            json={
                "name": "不应改名",
                "leader_id": None,
                "employee_ids": [leader, foreign],
            },
        )
        data = await request(client, "GET", "device-tree/nodes")
        assert len(data["nodes"]) == 1
        assert data["nodes"][0]["name"] == "原集团"
        assert data["nodes"][0]["employee_ids"] == [leader]
        assert data["nodes"][0]["leader_id"] == leader
        await request(client, "DELETE", path)
        assert (await request(client, "GET", "device-tree/nodes"))["nodes"] == []


@pytest.mark.asyncio
async def test_inactive_leader_and_deleted_member_do_not_remain_assignable(tree_db):
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        endpoint = "device-tree/nodes"
        leader, member, replacement = [
            e["id"] for e in (await request(client, "GET", endpoint))["employees"]
        ]
        await request(client, "POST", endpoint, 422, json={"leader_id": leader})
        node = await request(
            client,
            "POST",
            endpoint,
            json={
                "name": "集团",
                "leader_id": leader,
                "employee_ids": [member],
            },
        )
        path = f"{endpoint}/{node['id']}"
        await request(client, "PUT", path, 422, json={})
        await request(client, "PUT", path, 422, json={"name": None})
        async for db in app.dependency_overrides[get_session]():
            await db.execute(
                update(Employee).where(Employee.id == UUID(leader)).values(active=False)
            )
            await db.execute(delete(Employee).where(Employee.id == UUID(member)))
            await db.commit()
            assert (await db.scalars(select(DeviceTreeMember.employee_id))).all() == [UUID(leader)]
        data = await request(client, "GET", endpoint)
        assert data["nodes"][0]["leader_id"] is None
        assert data["nodes"][0]["employee_ids"] == []
        assert [e["id"] for e in data["employees"]] == [replacement]
        await request(client, "PUT", path, 400, json={"leader_id": leader})
        await request(client, "PUT", path, 400, json={"employee_ids": [member]})
        await request(client, "PUT", path, json={"leader_id": replacement})
        assert (await request(client, "GET", "device-tree"))["nodes"][0]["leader_id"] == replacement
        await request(client, "DELETE", path)
        async for db in app.dependency_overrides[get_session]():
            assert await db.scalar(select(DeviceTreeMember.node_id)) is None


@pytest.mark.asyncio
async def test_tree_uses_existing_bindings_and_preserves_replacement_history(tree_db):
    account, other = tree_db
    path = "sensor-monitorings"
    available = f"{path}/available-sensors"
    async with AsyncClient(app=app, base_url="http://test/api/v1/") as client:
        devices = (await request(client, "GET", "device-tree"))["devices"]
        locations = (await request(client, "GET", "locations?active_only=true"))["items"]
        local = account.tenant_id
        account.tenant_id = other
        foreign = (await request(client, "GET", available))["items"][0]["id"]
        account.tenant_id = local
        options = await request(client, "GET", available)
        assert options["total"] == 4 and all(set(s) == {"sn", "id"} for s in options["items"])
        first, second, third, _ = [s["id"] for s in options["items"]]
        data = dict(
            device_inst_id=devices[0]["id"],
            location_id=locations[0]["id"],
            sensor_id=first,
            direction="horizontal",
        )
        await request(client, "POST", path, 400, json={**data, "sensor_id": foreign})
        await request(client, "POST", path, 400, json={**data, "status": None})
        created = await request(client, "POST", path, json=data)
        page = await request(client, "GET", "device-insts", params={"device_id": devices[0]["id"]})
        assert len(page["items"][0]["sensor_monitorings"]) == 1
        assert (await request(client, "GET", available + "?keyword=0120"))["total"] == 0
        await request(client, "POST", path, 409, json={**data, "sensor_id": second})
        await request(client, "POST", path, 409, json={**data, "location_id": locations[1]["id"]})
        await request(
            client,
            "POST",
            path,
            json={**data, "location_id": locations[1]["id"], "sensor_id": third},
        )
        url = f"{path}/{created['id']}"
        for key in ("device_inst_id", "location_id", "sensor_id", "status"):
            await request(client, "PUT", url, 400, json={key: None})
        await request(client, "PUT", url, 400, json={"sensor_id": foreign})
        await request(client, "PUT", url, 409, json={"sensor_id": third})
        tree = await request(client, "GET", "device-tree")
        assert len(tree["devices"]) == 3 and {b["sensor_id"] for b in tree["bindings"]} == {
            first,
            third,
        }
        replaced = await request(client, "PUT", url, json={"sensor_id": second, "status": 1})
        assert created["id"] != replaced["id"]
        await request(client, "PUT", url, 409, json={"sensor_id": first, "status": 1})
        account.tenant_id = other
        assert (await request(client, "GET", "device-tree"))["bindings"] == []
        await request(client, "PUT", f"{path}/{replaced['id']}", 404, json={"status": 0})
        account.tenant_id = local
        await request(client, "PUT", f"{path}/{replaced['id']}", json={"status": 0})
        history = await request(
            client,
            "GET",
            path,
            params={"device_inst_id": data["device_inst_id"], "location_id": data["location_id"]},
        )
        assert history["total"] == 2 and all(b["unbound_at"] for b in history["items"])
        assert len((await request(client, "GET", "device-tree"))["bindings"]) == 1
        assert (await request(client, "GET", available + "?limit=1"))["total"] == 3
