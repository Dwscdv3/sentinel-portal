import { request } from '@umijs/max';
import { requestAllListItems, requestPagedList } from '@/utils/proTableRequest';

export type SensorMonitoring = {
  id: string;
  device_inst_id: string;
  location_id?: string | null;
  sensor_id?: string | null;
  direction?: string | null;
  anomaly: number;
  ts?: number | null;
  status: number;
  bound_at: string;
  unbound_at?: string | null;
  device_inst?: { code: string; name: string } | null;
  location?: { name: string } | null;
  sensor?: { sn: string } | null;
};

export type SensorMonitoringPayload = {
  device_inst_id: string;
  location_id?: string | null;
  sensor_id?: string | null;
  direction?: string | null;
  status: number;
};

export type SensorMonitoringDeviceInstOption = {
  id: string;
  code: string;
  name: string;
  device_spec_id: string;
};

export function listAllSensorMonitorings(
  params: {
    device_inst_id?: string;
    location_id?: string;
    sort_by?: string;
    sort_order?: string;
  } = {},
) {
  return requestAllListItems<SensorMonitoring>('/api/v1/sensor-monitorings', params);
}

export type AvailableSensor = { id: string; sn: string };

const availableSensorsUrl = '/api/v1/sensor-monitorings/available-sensors';

export function listAvailableSensors() {
  return requestAllListItems<AvailableSensor>(availableSensorsUrl, {}, 200);
}

export async function queryAvailableSensors(params: {
  current: number;
  pageSize: number;
  keyword?: string;
}) {
  const { data, total } = await requestPagedList<AvailableSensor>(availableSensorsUrl, {
    params,
  });
  return { items: data, total };
}

export type PagedDeviceInstResult = {
  items: SensorMonitoringDeviceInstOption[];
  total: number;
};

export async function listSensorMonitoringDeviceInstOptions() {
  return request<SensorMonitoringDeviceInstOption[]>('/api/v1/sensor-monitorings/device-insts', {
    method: 'GET',
  });
}

export async function querySensorMonitoringDeviceInsts(
  current: number,
  pageSize: number,
  keyword?: string,
) {
  return request<PagedDeviceInstResult>('/api/v1/sensor-monitorings/device-insts', {
    method: 'GET',
    params: { current, pageSize, keyword },
  });
}

export async function createSensorMonitoring(payload: SensorMonitoringPayload) {
  return request<SensorMonitoring>('/api/v1/sensor-monitorings', {
    method: 'POST',
    data: payload,
  });
}

export async function updateSensorMonitoring(
  id: string,
  payload: Partial<SensorMonitoringPayload>,
) {
  return request<SensorMonitoring>(`/api/v1/sensor-monitorings/${id}`, {
    method: 'PUT',
    data: payload,
  });
}

export async function disableSensorMonitoring(id: string) {
  return updateSensorMonitoring(id, { status: 0 });
}
