import { request } from '@umijs/max';
import { requestAllListItems, requestPagedList, type SortParams } from '@/utils/proTableRequest';

export type DeviceInst = {
  id: string;
  name: string;
  device_spec_id: string;
  code: string;
  purchase_date?: string | null;
  life_span: number;
  desc?: string | null;
  status: number;
  active: number;
  available: number;
  device_spec?: { id: string; name: string; model: string; brand: string };
  sensor_monitorings?: Array<{
    id: string;
    location_id?: string | null;
    location?: { id: string; name: string } | null;
    sensor?: { id: string; sn: string } | null;
  }>;
  diagnosis_task_completed?: number;
  diagnosis_task_total?: number;
};

export type DeviceInstImage = {
  id: string;
  device_inst_id: string;
  file_name: string;
  content_type: string;
  file_size: number;
  sort_order: number;
  created_at: string;
  url: string;
};

export type DeviceDiagnosisTaskResult = {
  tasks: Array<{
    id: string;
    sn: string;
    action: number;
    val: number;
    status: number;
    create_time: string;
  }>;
  diagnosis_task_completed: number;
  diagnosis_task_total: number;
};

export type DeviceInstPayload = {
  name: string;
  device_spec_id: string;
  code: string;
  purchase_date?: string | null;
  life_span: number;
  desc?: string | null;
  status: number;
  active: number;
  available: number;
};

export async function listAllDeviceInsts() {
  return requestAllListItems<DeviceInst>('/api/v1/device-insts');
}

export async function queryDeviceInsts(
  params: Record<string, any> = {},
  sort: SortParams = {},
) {
  return requestPagedList<DeviceInst>('/api/v1/device-insts', {
    params,
    sort,
    defaultPageSize: 20,
  });
}

export async function createDeviceInst(payload: DeviceInstPayload) {
  return request<DeviceInst>('/api/v1/device-insts', {
    method: 'POST',
    data: payload,
  });
}

export async function updateDeviceInst(id: string, payload: Partial<DeviceInstPayload>) {
  return request<DeviceInst>(`/api/v1/device-insts/${id}`, {
    method: 'PUT',
    data: payload,
  });
}

export async function deleteDeviceInst(id: string) {
  return request<{ message: string }>(`/api/v1/device-insts/${id}`, {
    method: 'DELETE',
  });
}

export async function createDeviceDiagnosisTasks(
  deviceId: string,
  payload?: { location_id?: string; location_ids?: string[] },
) {
  return request<DeviceDiagnosisTaskResult>(`/api/v1/devices/${deviceId}/diagnosis-tasks`, {
    method: 'POST',
    data: payload || {},
  });
}

export async function listDeviceInstImages(deviceId: string) {
  return request<DeviceInstImage[]>(`/api/v1/device-insts/${deviceId}/images`, {
    method: 'GET',
  });
}

export async function uploadDeviceInstImage(deviceId: string, file: File) {
  const formData = new FormData();
  formData.append('file', file);
  return request<DeviceInstImage>(`/api/v1/device-insts/${deviceId}/images`, {
    method: 'POST',
    data: formData,
    timeout: 60000,
  });
}

export async function deleteDeviceInstImage(deviceId: string, imageId: string) {
  return request<{ message: string }>(`/api/v1/device-insts/${deviceId}/images/${imageId}`, {
    method: 'DELETE',
  });
}
