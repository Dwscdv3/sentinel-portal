"""
Device data models
"""

import uuid
from datetime import datetime
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import query_expression, relationship

from pub.models import Base

from pub.models.customer import IsoStandard, HealthCheckFreq, Supplier, Area

class DeviceCategoryEmployee(Base):
    """Many-to-many relationship between DeviceCategory and Employee"""
    __tablename__ = "device_category_employee"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    device_category_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    employee_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    trans_date = Column(DateTime, default=datetime.utcnow)
    status = Column(Boolean, default=True)

class ProcessDeviceEmployee(Base):
    """Many-to-many relationship between ProcessDevice and Employee for alarms"""
    __tablename__ = "dg_inst_employee"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    process_device_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    employee_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    trans_date = Column(DateTime, default=datetime.utcnow)
    status = Column(Boolean, default=True)

class DeviceCategory(Base):
    """Device category entity model"""

    __tablename__ = "device_category"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    name = Column(String(64), nullable=False, unique=True)
    description = Column(String(255))
    color = Column(String(20), nullable=True)
    parent_id = Column(Uuid(as_uuid=True), nullable=True, index=True)  # Self-referential link for category hierarchy
    vib_threshold_id = Column(Uuid(as_uuid=True), nullable=True, index=True)  # Optional link to vibration threshold for default values
    temp_threshold_id = Column(Uuid(as_uuid=True), nullable=True, index=True)  # Optional link to temperature threshold for default values
    health_check_freq_id  = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to health_check_freq for default frequencies
    tenant_id = Column(Uuid(as_uuid=True), default=uuid.uuid4, index=False) # link to tenant for multi-tenant support
    iso_standard_id = Column(Uuid(as_uuid=True), nullable=True, index=True)  # Optional link to ISO standard for compliance reference

    parent = relationship("DeviceCategory", primaryjoin="foreign(DeviceCategory.parent_id) == remote(DeviceCategory.id)", lazy="selectin", uselist=False)
    vib_threshold = relationship("SensorThreshold", primaryjoin="foreign(DeviceCategory.vib_threshold_id) == SensorThreshold.id", lazy="selectin", uselist=False)
    temp_threshold = relationship("SensorThreshold", primaryjoin="foreign(DeviceCategory.temp_threshold_id) == SensorThreshold.id", lazy="selectin", uselist=False)
    health_check_freq = relationship("HealthCheckFreq", primaryjoin="foreign(DeviceCategory.health_check_freq_id) == HealthCheckFreq.id", lazy="selectin", uselist=False)
    iso_standard = relationship("IsoStandard", primaryjoin="foreign(DeviceCategory.iso_standard_id) == IsoStandard.id", lazy="selectin", uselist=False)
    employees = relationship(
        "Employee",
        secondary="device_category_employee",
        primaryjoin="foreign(DeviceCategoryEmployee.device_category_id) == DeviceCategory.id",
        secondaryjoin="foreign(DeviceCategoryEmployee.employee_id) == Employee.id",
        backref="device_categories"
    )

class DeviceOperationSchedule(Base):
    """Reusable operation schedule definition for scheduled device operation."""

    __tablename__ = "device_operation_schedule"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_op_schedule_tenant_code"),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    tenant_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    code = Column(String(16), nullable=False)
    name = Column(String(64), nullable=False)
    description = Column(String(255), nullable=True)
    status = Column(SmallInteger, nullable=False, default=1, comment="1:启用, 0:停用")

    items = relationship(
        "DeviceOperationScheduleItem",
        primaryjoin="DeviceOperationSchedule.id == foreign(DeviceOperationScheduleItem.schedule_id)",
        order_by="DeviceOperationScheduleItem.seq.asc()",
        lazy="selectin",
        uselist=True,
        cascade="all, delete-orphan",
    )


class DeviceOperationScheduleItem(Base):
    """Time-slot item belonging to a DeviceOperationSchedule."""

    __tablename__ = "device_operation_schedule_items"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    schedule_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("device_operation_schedule.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    cron_expr = Column(String(64), nullable=False, comment="启动时刻Crontab表达式")
    duration_minutes = Column(Integer, nullable=False, comment="持续运行时长(分钟)")
    remark = Column(String(128), nullable=True, comment="时段说明")
    seq = Column(Integer, nullable=False, default=0, comment="排序号")


class DeviceSpec(Base):
    """Device specification entity model"""

    __tablename__ = "device_spec"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    name = Column(String(64), nullable=False)
    model = Column(String(32), nullable=False)
    description = Column(String(255))
    brand = Column(String(64), nullable=False)
    voltage = Column(Float, nullable=False, default=0.0)
    speed_mode = Column(
        SmallInteger,
        nullable=False,
        default=1,
        comment="1:定速, 2:变频",
    )
    poles = Column(Integer, nullable=True, comment="电机极数(如2,4,6,8)")
    frequency_hz = Column(Float, nullable=True, comment="变频运行频率(Hz)")
    rpm = Column(Integer, nullable=False, default=0)
    remark = Column(Text, nullable=True, comment="电气性能标准")
    operation_mode = Column(
        SmallInteger,
        nullable=False,
        default=1,
        comment="1:连续运行, 2:事件触发, 3:时段运行",
    )
    reference_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("device_operation_schedule.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
        comment="关联运行模式(device_operation_schedule)ID",
    )
    supplier_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to supplier for multi-tenant support
    device_category_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to device_category

    supplier = relationship("Supplier", primaryjoin="foreign(DeviceSpec.supplier_id) == Supplier.id", lazy="selectin", uselist=False)
    device_category = relationship("DeviceCategory", primaryjoin="foreign(DeviceSpec.device_category_id) == DeviceCategory.id", lazy="selectin", uselist=False)
    operation_schedule = relationship(
        "DeviceOperationSchedule",
        primaryjoin="foreign(DeviceSpec.reference_id) == DeviceOperationSchedule.id",
        lazy="selectin",
        uselist=False,
    )


    def __repr__(self):
        return f"<DeviceSpec {self.id}: {self.name} - {self.model}>"


class BearingModel(Base):
    """Tenant-owned bearing geometry used by FFT fault-frequency analysis."""

    __tablename__ = "bearing_model"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "brand",
            "model",
            name="uq_bearing_model_tenant_brand_model",
        ),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    tenant_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    brand = Column(String(64), nullable=False)
    model = Column(String(64), nullable=False)
    bearing_type = Column(String(64), nullable=True)
    rows = Column(Integer, nullable=False, default=1)
    rolling_element_count = Column(Integer, nullable=False)
    rolling_element_diameter_mm = Column(Float, nullable=False)
    pitch_diameter_mm = Column(Float, nullable=False)
    contact_angle_deg = Column(Float, nullable=False, default=0.0)
    bpfo = Column(Float, nullable=False)
    bpfi = Column(Float, nullable=False)
    bsf = Column(Float, nullable=False)
    ftf = Column(Float, nullable=False)
    description = Column(String(255), nullable=True)
    active = Column(Boolean, nullable=False, default=True)

class DeviceSpecBearing(Base):
    """One location-specific bearing configured for a device specification."""

    __tablename__ = "device_spec_bearing"
    __table_args__ = (
        UniqueConstraint(
            "device_spec_id",
            "location_id",
            name="uq_device_spec_bearing_spec_location",
        ),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    device_spec_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("device_spec.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    bearing_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("bearing_model.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    location_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("location.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    shaft_speed_ratio = Column(Float, nullable=False, default=1.0)
    enabled = Column(Boolean, nullable=False, default=True)

    bearing = relationship(
        "BearingModel",
        primaryjoin="foreign(DeviceSpecBearing.bearing_id) == BearingModel.id",
        lazy="selectin",
        uselist=False,
    )
    location = relationship(
        "Location",
        primaryjoin="foreign(DeviceSpecBearing.location_id) == Location.id",
        lazy="selectin",
        uselist=False,
    )


class DeviceInst(Base):
    """Device instance entity model"""

    __tablename__ = "device_inst"

    workshop_id = query_expression()
    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    name = Column(String(128), nullable=False, unique=True, index=True) # unique code for device instance, e.g. for QR code generation
    code = Column(String(64), nullable=False, unique=True, index=True)  # serial number for physical tracking
    purchase_date = Column(Date, nullable=True) # optional purchase date for lifecycle management
    life_span = Column(Integer, nullable=False, default=0)  # Expected lifespan in months
    desc = Column(String(128), nullable=True) # optional notes for device instance
    status = Column(SmallInteger, default=1, comment="tiny(1) status")
    active = Column(SmallInteger, default=1, comment="设备是否运行")
    available = Column(SmallInteger, default=1, comment="设备是否可用, 如未分配或正在维修则不可用")
    device_spec_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to device_specs

    device_spec = relationship(
        "DeviceSpec",
        primaryjoin="foreign(DeviceInst.device_spec_id) == DeviceSpec.id",
        lazy="selectin",
        uselist=False
    )

    sensor_monitorings = relationship(
        "SensorMonitoring",
        primaryjoin=(
            "and_(DeviceInst.id == foreign(SensorMonitoring.device_inst_id), "
            "SensorMonitoring.status == 1)"
        ),
        lazy="selectin",
        uselist=True
    )


class DeviceTreeNode(Base):
    """Tenant-local group, company, factory or workshop. Only workshops hold devices."""

    __tablename__ = "device_tree_node"
    __table_args__ = (
        UniqueConstraint("tenant_id", "parent_id", "name", name="uq_device_tree_sibling"),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id = Column(Uuid(as_uuid=True), nullable=False)
    parent_id = Column(Uuid(as_uuid=True), ForeignKey("device_tree_node.id", ondelete="RESTRICT"))
    level = Column(SmallInteger, nullable=False, comment="1 集团，2 公司，3 工厂，4 车间")
    name = Column(String(64), nullable=False)


class DeviceTreeMember(Base):
    """Direct production membership, independent of administrative departments."""

    __tablename__ = "device_tree_member"
    __table_args__ = (
        UniqueConstraint("node_id", "is_leader", name="uq_device_tree_leader"),
    )

    node_id = Column(
        Uuid(as_uuid=True), ForeignKey("device_tree_node.id", ondelete="CASCADE"), primary_key=True
    )
    employee_id = Column(
        Uuid(as_uuid=True), ForeignKey("employee.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    # A unique index permits many NULLs (members) but only one TRUE per node.
    is_leader = Column(Boolean, nullable=True, comment="负责人为 TRUE，普通成员为 NULL")


class DeviceTreeAssignment(Base):
    """Absence of an assignment means the device is unassigned."""

    __tablename__ = "device_tree_assignment"

    device_inst_id = Column(
        Uuid(as_uuid=True), ForeignKey("device_inst.id", ondelete="CASCADE"), primary_key=True
    )
    workshop_id = Column(
        Uuid(as_uuid=True), ForeignKey("device_tree_node.id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )


class Process(Base):
    """Device combo specification entity model"""

    __tablename__ = "dg_template"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_process_tenant_code"),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    tenant_id = Column(Uuid(as_uuid=True), nullable=False, default=uuid.uuid4)
    code = Column(String(8), nullable=False)
    name = Column(String(64), nullable=False)
    remark = Column(Text, nullable=True, comment="工况, 工艺目标, 设备构成")

    status = Column(SmallInteger, default=1, comment="tiny(1) status")

class ProcessItem(Base):
    """Process item entity model"""

    __tablename__ = "dg_template_item"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    process_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to processes
    device_spec_id = Column(Uuid(as_uuid=True), nullable=False, index=True)
    qty = Column(Integer, nullable=False, default=1)

    device_spec = relationship("DeviceSpec", primaryjoin="foreign(ProcessItem.device_spec_id) == DeviceSpec.id", lazy="selectin", uselist=False)

class ProcessDevice(Base):
    """Process device entity model"""

    __tablename__ = "dg_inst"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    code = Column(String(8), nullable=False, unique=True, index=True)
    process_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to processes
    sn = Column(String(64), nullable=False, unique=True, index=True)
    status = Column(SmallInteger, default=1, comment="tiny(1) status")
    area_id = Column(Uuid(as_uuid=True), nullable=True, index=True)  # Optional link to area for location-based processes

    process = relationship("Process", primaryjoin="foreign(ProcessDevice.process_id) == Process.id", lazy="selectin", uselist=False)
    area = relationship("Area", primaryjoin="foreign(ProcessDevice.area_id) == Area.id", lazy="selectin", uselist=False)
    employees = relationship(
        "Employee",
        secondary="dg_inst_employee",
        primaryjoin="foreign(ProcessDeviceEmployee.process_device_id) == ProcessDevice.id",
        secondaryjoin="foreign(ProcessDeviceEmployee.employee_id) == Employee.id",
        backref="process_devices"
    )

    def __repr__(self):
        return f"<ProcessDevice {self.id}: {self.code} - {self.sn}>"

class ProcessDeviceItem(Base):
    """Device combo instance detail entity model"""

    __tablename__ = "dg_inst_item"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    code = Column(String(16), nullable=False, unique=True, index=True)
    color = Column(String(32), nullable=False, index=True)
    desc = Column(String(128), nullable=False)
    device_inst_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to device_insts
    process_device_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # Link to process_devices

    device_inst = relationship("DeviceInst", primaryjoin="foreign(ProcessDeviceItem.device_inst_id) == DeviceInst.id", lazy="selectin", uselist=False)

class DeviceBaseline(Base):
    """
    Dynamic health baseline for the device to track degradation over time.
    Calculated periodically (e.g. 7-day median) and used for relative thresholding.
    """

    __tablename__ = "device_baseline"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    device_inst_id = Column(Uuid(as_uuid=True), nullable=False, index=True)  # physical device instance
    metric_name = Column(String(64), nullable=False, index=True)  # e.g., 'vibration_rms'
    baseline_value = Column(Float, nullable=False, default=0.0)
    
    # Lifecycle tracking for historical tracing
    effective_from = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    effective_to = Column(DateTime, nullable=True, index=True)  # NULL means currently active
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    device_inst = relationship(
        "DeviceInst",
        primaryjoin="foreign(DeviceBaseline.device_inst_id) == DeviceInst.id",
        lazy="selectin",
        uselist=False
    )
