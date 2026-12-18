import { request } from '@umijs/max';
import type { DeviceInst } from './deviceInst';

export type DeviceTreeNode = {
  id: string;
  parent_id: string | null;
  name: string;
  level: 1 | 2 | 3 | 4;
  leader_id?: string | null;
  leader_name?: string | null;
};

export type ProductionNode = DeviceTreeNode & {
  employee_ids: string[];
  device_count: number;
};

export type ProductionData = {
  nodes: ProductionNode[];
  employees: { id: string; name: string; code: string }[];
};

type NodeValues = {
  parent_id?: string;
  name: string;
  leader_id?: string | null;
  employee_ids?: string[];
};

export type TreeBinding = {
  id: string;
  device_inst_id: string;
  location_id: string;
  location_name: string;
  sensor_id: string;
  sn: string;
  direction: string | null;
  anomaly: number;
  bound_at: string;
};

export type DeviceTreeData = {
  nodes: DeviceTreeNode[];
  devices: Pick<DeviceInst, 'id' | 'name' | 'code' | 'workshop_id'>[];
  bindings?: TreeBinding[];
};

const url = '/api/v1/device-tree';

export function getDeviceTree(): Promise<DeviceTreeData> {
  return request<DeviceTreeData>(url);
}

export function getProductionOrganizations(): Promise<ProductionData> {
  return request<ProductionData>(`${url}/nodes`);
}

export function createTreeNode(values: NodeValues, parent_id?: string) {
  return request<DeviceTreeNode>(`${url}/nodes`, {
    method: 'POST',
    data: { ...values, parent_id },
  });
}

export function updateTreeNode(id: string, data: Partial<NodeValues>) {
  return request<DeviceTreeNode>(`${url}/nodes/${id}`, { method: 'PUT', data });
}

export function deleteTreeNode(id: string) {
  return request(`${url}/nodes/${id}`, { method: 'DELETE' });
}

export function assignDevices(device_ids: string[], workshop_id: string | null) {
  return request(`${url}/assignments`, { method: 'PUT', data: { device_ids, workshop_id } });
}
