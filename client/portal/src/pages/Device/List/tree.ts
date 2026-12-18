import type { DeviceTreeData, DeviceTreeNode, TreeBinding } from '@/services/deviceTree';

import type { AvailableSensor } from '@/services/sensorMonitoring';

export const UNBOUND = 'unbound';
export const ALL = 'all';
export const UNASSIGNED = 'unassigned';

export type TreeItem = {
  key: string;
  title: string;
  node?: DeviceTreeNode;
  code?: string;
  deviceId?: string;
  workshopId?: string;
  binding?: TreeBinding;
  idleSensor?: AvailableSensor;
  sensorCount?: number;
  anomalyCount?: number;
  count: number;
  children?: TreeItem[];
};

export type WorkshopOption = {
  value: string;
  title: string;
  path: string;
  selectable: boolean;
  children?: WorkshopOption[];
};

export function buildDeviceTree(data: DeviceTreeData, available: AvailableSensor[] = []) {
  const roots: TreeItem[] = [];
  const items = new Map<string, TreeItem>();
  const paths = new Map<string, string>();
  const pending: TreeItem = { key: UNASSIGNED, title: '未分配设备', count: 0, children: [] };
  for (const node of data.nodes) {
    items.set(node.id, { key: node.id, title: node.name, node, count: 0, children: [] });
  }
  for (const item of items.values()) {
    const parentId = item.node?.parent_id;
    if (parentId) items.get(parentId)?.children?.push(item);
    else roots.push(item);
  }

  function option(item: TreeItem, parentPath: string): WorkshopOption {
    const path = parentPath ? `${parentPath} / ${item.title}` : item.title;
    paths.set(item.key, path);
    return {
      value: item.key,
      title: item.title,
      path,
      selectable: item.node?.level === 4,
      children: item.children?.map((child) => option(child, path)),
    };
  }
  const options = roots.map((item) => option(item, ''));
  roots.push(pending);
  items.set(UNASSIGNED, pending);
  paths.set(UNASSIGNED, pending.title);
  for (const device of data.devices) {
    const parent = items.get(device.workshop_id || '') || pending;
    const key = `device:${device.id}`;
    const leaf: TreeItem = {
      key,
      title: device.name,
      deviceId: device.id,
      code: device.code,
      count: 1,
      workshopId: parent.node?.id,
    };
    items.set(key, leaf);
    paths.set(key, `${paths.get(parent.key)} / ${device.name}`);
    parent.children!.push(leaf);
    let ancestor: TreeItem | undefined = parent;
    while (ancestor) {
      ancestor.count++;
      ancestor = items.get(ancestor.node?.parent_id || '');
    }
  }
  // A versioned binding ID changes on replacement. The device/point key stays stable.
  for (const binding of data.bindings || []) {
    const device = items.get(`device:${binding.device_inst_id}`);
    if (!device) continue;
    const key = pointKey(binding);
    const point: TreeItem = {
      key,
      binding,
      title: binding.location_name,
      code: binding.sn,
      count: 0,
      deviceId: device.deviceId,
      workshopId: device.workshopId,
    };
    (device.children ??= []).push(point);
    let parent: TreeItem | undefined = device;
    while (parent) {
      parent.sensorCount = (parent.sensorCount || 0) + 1;
      if (binding.anomaly > 0) parent.anomalyCount = (parent.anomalyCount || 0) + 1;
      if (parent.deviceId) parent = items.get(parent.workshopId || UNASSIGNED);
      else parent = items.get(parent.node?.parent_id || '');
    }
    items.set(key, point);
    paths.set(key, `${paths.get(device.key)} / ${point.title}`);
  }
  const all: TreeItem = {
    key: ALL,
    title: '全部设备',
    count: roots.reduce((sum, item) => sum + item.count, 0),
    sensorCount: roots.reduce((sum, item) => sum + (item.sensorCount || 0), 0),
    anomalyCount: roots.reduce((sum, item) => sum + (item.anomalyCount || 0), 0),
  };
  // Keep idle sensors separate from the totals under “全部设备”.
  const occupied = new Set(data.bindings?.map((binding) => binding.sensor_id));
  const idle: TreeItem[] = [];
  const unbound: TreeItem = { key: UNBOUND, title: '未分配传感器', count: 0, children: idle };
  roots.push(unbound);
  items.set(UNBOUND, unbound);
  paths.set(UNBOUND, unbound.title);
  for (const sensor of available) {
    const key = 'sensor:' + sensor.id;
    if (occupied.has(sensor.id) || items.has(key)) continue;
    const item: TreeItem = { key, title: sensor.sn, count: 0, idleSensor: sensor };
    items.set(key, item);
    paths.set(key, unbound.title + ' / ' + sensor.sn);
    idle.push(item);
  }
  unbound.sensorCount = idle.length;
  return { all, roots, options, items, paths, idle };
}

export function pointKey(binding: { device_inst_id: string; location_id: string }) {
  return `point:${binding.device_inst_id}:${binding.location_id}`;
}

export type DeviceTreeModel = ReturnType<typeof buildDeviceTree>;

export function organizationAncestors(tree: DeviceTreeModel, item: TreeItem) {
  const ancestors: DeviceTreeNode[] = [];
  let parent = item.node ? item.node.parent_id : item.workshopId;
  while (parent) {
    const node = tree.items.get(parent)?.node;
    if (!node) break;
    ancestors.unshift(node);
    parent = node.parent_id;
  }
  return ancestors;
}

export function deviceScope(tree: DeviceTreeModel, key: string) {
  const devices: TreeItem[] = [];
  const bindings: TreeBinding[] = [];
  const visit = (item: TreeItem) => {
    if (item.binding) bindings.push(item.binding);
    else {
      if (item.deviceId) devices.push(item);
      item.children?.forEach(visit);
    }
  };
  const current = tree.items.get(key);
  if (key === ALL) tree.roots.forEach(visit);
  else if (current) visit(current);
  return { devices, bindings };
}

export function searchTree(items: TreeItem[], keyword: string): TreeItem[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return items;
  return items.flatMap((item) => {
    if (
      [item.title, item.code, item.node?.leader_name].some((text) =>
        text?.toLowerCase().includes(query),
      )
    )
      return [item];
    const children = searchTree(item.children || [], query);
    return children.length ? [{ ...item, children }] : [];
  });
}

export type ResourceTab = 'info' | 'devices' | 'sensors';

export function resourceLink(key: string, view: ResourceTab, point?: string) {
  const params = new URLSearchParams({ node: key, view });
  if (point) params.set('point', point);
  return '/device/list?' + params;
}

export function archiveLink(id: string) {
  return resourceLink('device:' + id, 'info') + '#health-archive';
}

export function resourceTab(item: TreeItem | undefined, requested: string | null): ResourceTab {
  if (item?.key === UNBOUND || item?.idleSensor) return 'sensors';
  if (requested === 'sensors') return 'sensors';
  if (item?.deviceId) return 'info';
  if (item?.node && requested === 'info') return 'info';
  return 'devices';
}

// 按业务层级展开，两个未分配分支中的资源与同类资源同时出现。
export function expansionAt(level: number) {
  return { level, overrides: new Map<string, boolean>() };
}

export type Expansion = ReturnType<typeof expansionAt>;

export function resourceParents(tree: DeviceTreeModel, item: TreeItem) {
  if (item.idleSensor) return [UNBOUND];
  const parents = organizationAncestors(tree, item).map((n) => n.id);
  if (item.deviceId && !item.workshopId) parents.push(UNASSIGNED);
  if (item.binding) parents.push('device:' + item.deviceId);
  return parents;
}

function isExpanded(item: TreeItem, { level, overrides }: Expansion) {
  const itemLevel = item.node?.level ?? (item.deviceId || item.key === UNBOUND ? 5 : 4);
  return !!item.children?.length && (overrides.get(item.key) ?? itemLevel < level);
}

// Walk from the root so a multi-level collapse always selects a visible ancestor.
export function collapsedParent(tree: DeviceTreeModel, item: TreeItem, expansion: Expansion) {
  for (const key of resourceParents(tree, item)) {
    const parent = tree.items.get(key);
    if (parent && !isExpanded(parent, expansion)) return parent;
  }
}

export function visibleRows(roots: TreeItem[], expansion: Expansion, all?: TreeItem) {
  const rows: { item: TreeItem; depth: number; expanded: boolean }[] = [];
  if (all) rows.push({ item: all, depth: 0, expanded: false });
  function visit(items: TreeItem[], depth: number) {
    for (const item of items) {
      const expanded = isExpanded(item, expansion);
      rows.push({ item, depth, expanded });
      if (expanded) visit(item.children!, depth + 1);
    }
  }
  visit(roots, 0);
  return rows;
}

export function canDrag(item: TreeItem) {
  return !!(item.deviceId || item.idleSensor || item.node?.parent_id);
}

export function canMove(source: TreeItem, target: TreeItem) {
  if (source.key === target.key || !canDrag(source)) return false;
  if (source.node)
    return target.node?.level === source.node.level - 1 && source.node.parent_id !== target.key;
  if (source.binding || source.idleSensor) {
    if (target.key === UNBOUND) return !!source.binding;
    return !!target.deviceId && !target.binding && target.deviceId !== source.deviceId;
  }
  return (
    (target.node?.level === 4 || target.key === UNASSIGNED) &&
    target.key !== (source.workshopId || UNASSIGNED)
  );
}

// Pixels per second. Keep the middle still and ramp up near either edge.
export function edgeSpeed(y: number, top: number, bottom: number) {
  if (bottom <= top) return 0;
  const band = Math.min(60, (bottom - top) / 3);
  const distance = Math.min(y - top, bottom - y);
  if (distance >= band) return 0;
  const ratio = 1 - Math.max(0, distance) / band;
  return (y < (top + bottom) / 2 ? -1 : 1) * (70 + 540 * ratio * ratio);
}
