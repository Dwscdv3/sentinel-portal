"""
Sensor API contracts
"""

from datetime import datetime
from hashlib import sha256
from typing import List, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator


# ==========================================
# SensorType
# ==========================================
class SensorTypeCreate(BaseModel):
    name: str
    battery: Optional[int] = 0
    network: Optional[int] = 1
    bluetooth: Optional[bool] = False
    description: Optional[str] = None


class SensorTypeUpdate(BaseModel):
    name: Optional[str] = None
    battery: Optional[int] = None
    network: Optional[int] = None
    bluetooth: Optional[bool] = None
    description: Optional[str] = None


class SensorTypeResponse(BaseModel):
    id: UUID
    name: str
    battery: int
    network: int
    bluetooth: bool
    description: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# SensorBatch
# ==========================================
class SensorBatchCreate(BaseModel):
    code: str
    qty: int
    sn: str
    status: int = 0
    description: Optional[str] = None
    sensor_type_id: UUID


class SensorBatchUpdate(BaseModel):
    code: Optional[str] = None
    qty: Optional[int] = None
    sn: Optional[str] = None
    status: Optional[int] = None
    description: Optional[str] = None
    sensor_type_id: Optional[UUID] = None


class SensorBatchResponse(BaseModel):
    id: UUID
    code: str
    qty: int
    sn: str
    status: int
    description: Optional[str] = None
    sensor_type_id: UUID
    tenant_id: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# Sensor
# ==========================================
class SensorCreate(BaseModel):
    sn: str
    description: Optional[str] = None
    active: Optional[bool] = True
    sim_id: Optional[UUID] = None


class SensorUpdate(BaseModel):
    sn: Optional[str] = None
    description: Optional[str] = None
    active: Optional[bool] = None
    sim_id: Optional[UUID] = None


class SensorSimCardResponse(BaseModel):
    id: UUID
    iccid: str
    carrier: str
    data_plan: str
    activated_at: Optional[datetime] = None
    expires_at: datetime
    status: int
    bound: int = 0

    model_config = ConfigDict(from_attributes=True)


class SensorResponse(BaseModel):
    id: UUID
    sn: str
    description: Optional[str] = None
    active: bool
    sim_id: Optional[UUID] = None
    sim_card: Optional[SensorSimCardResponse] = None
    latest_status: Optional[SensorStatusResponse] = None
    active_at: datetime
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PagedSensorResponse(BaseModel):
    items: List[SensorResponse]
    total: int


# ==========================================
# SensorTask
# ==========================================
class SensorTaskCreate(BaseModel):
    sensor_id: UUID
    name: str = Field(min_length=1, max_length=255)
    action: int
    val: int = Field(ge=0, le=32767)
    remark: Optional[str] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must be non-empty")
        return value

    @field_validator("action")
    @classmethod
    def validate_action(cls, value: int) -> int:
        if value in (0, 1, 2, 3) or 11 <= value <= 99:
            return value
        raise ValueError("action must be 0, 1, 2, 3, or 11..99")

    @model_validator(mode="after")
    def validate_collection_repeat_count(self):
        if self.action == 99 and self.val != 0:
            raise ValueError("FFT action 99 must use val=0")
        if 11 <= self.action <= 98 and self.val < 1:
            raise ValueError("collection task val must be at least 1")
        return self


class SensorTaskResponse(BaseModel):
    id: UUID
    name: str
    sn: str
    action: int
    val: int
    remark: Optional[str] = None
    status: int
    create_time: datetime
    dispatched_at: Optional[datetime] = None
    complete_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class PagedSensorTaskResponse(BaseModel):
    items: List[SensorTaskResponse]
    total: int


class SensorStatusCreate(BaseModel):
    sn: str = Field(min_length=1, max_length=32)
    ts_ms: int = Field(gt=0)
    temperature: Optional[float] = None
    rssi: Optional[float] = None
    voltage: Optional[float] = Field(None, ge=0, le=100)
    active: bool = True
    task_id: Optional[UUID] = None

    @model_validator(mode="before")
    @classmethod
    def _process_ts(cls, data):
        if isinstance(data, dict):
            if "ts_ms" not in data and "ts" in data:
                data["ts_ms"] = int(data["ts"]) * 1000
        return data


class SensorStatusResponse(BaseModel):
    id: UUID
    sn: str
    ts: datetime
    temperature: Optional[float] = None
    rssi: Optional[float] = None
    voltage: Optional[float] = None
    active: bool

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# SensorThreshold
# ==========================================
class SensorThresholdCreate(BaseModel):
    code: str
    metric: int
    rt_max_delta: float
    st_max_slope: float
    st_max_amplitude: float
    mt_max_slope: float
    mt_max_amplitude: float
    baseline: float


class SensorThresholdUpdate(BaseModel):
    code: Optional[str] = None
    metric: Optional[int] = None
    rt_max_delta: Optional[float] = None
    st_max_slope: Optional[float] = None
    st_max_amplitude: Optional[float] = None
    mt_max_slope: Optional[float] = None
    mt_max_amplitude: Optional[float] = None
    baseline: Optional[float] = None


class SensorThresholdResponse(BaseModel):
    id: UUID
    code: str
    metric: int
    rt_max_delta: float
    st_max_slope: float
    st_max_amplitude: float
    mt_max_slope: float
    mt_max_amplitude: float
    baseline: float
    tenant_id: UUID

    model_config = ConfigDict(from_attributes=True)


# ==========================================
# SensorConfig
# ==========================================
class SensorConfigIso(BaseModel):
    standard: int = 0
    category: int = 0
    foundation: int = 0


class SensorConfigWifi(BaseModel):
    ssid: Optional[str] = None
    password: Optional[str] = Field(None, serialization_alias="pass")

    model_config = ConfigDict(populate_by_name=True)


class SensorConfigResponse(BaseModel):
    iso: SensorConfigIso
    rpm: int = 0
    voltage: int = 0
    host: str = ""
    patrol: int = 60
    diagnosis: int = 1440
    report: int = 1
    network: int = 1
    wifi: SensorConfigWifi
    configured: bool = False


class SensorBearingFaultOrders(BaseModel):
    bpfo: float
    bpfi: float
    bsf: float
    ftf: float


class SensorBindingBearing(BaseModel):
    binding_id: UUID
    bearing_id: UUID
    brand: str
    model: str
    bearing_type: Optional[str] = None
    shaft_speed_ratio: float
    shaft_rpm: Optional[float] = None
    fault_orders: SensorBearingFaultOrders


class SensorBindingResponse(BaseModel):
    device_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    rpm: Optional[int] = None
    bearing: Optional[SensorBindingBearing] = None


class SensorMonitoringRules(BaseModel):
    patrol: int = Field(
        ge=0, le=1440, description="Patrol period in minutes. Zero disables patrol."
    )
    diagnosis: int = Field(
        ge=0, le=32767, description="Configured diagnosis period in minutes."
    )
    report: int = Field(ge=1, description="Configured report batch size.")


class SensorMonitoringConfig(SensorBindingResponse):
    schema_version: Literal[1] = 1
    status: Literal["unbound", "pending", "ready"]
    monitoring_id: Optional[UUID] = None
    rules: Optional[SensorMonitoringRules] = None

    @computed_field
    @property
    def revision(self) -> str:
        body = self.model_dump_json(exclude={"revision"})
        return sha256(body.encode("utf-8")).hexdigest()
