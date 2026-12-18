import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALL,
  archiveLink,
  buildDeviceTree,
  deviceScope,
  expansionAt,
  edgeSpeed,
  organizationAncestors,
  pointKey,
  resourceLink,
  resourceTab,
  searchTree,
  UNASSIGNED,
  UNBOUND,
  canMove,
  collapsedParent,
  visibleRows,
} from '../src/pages/Device/List/tree.ts';
import { filterOrganizations, organizationRows } from '../src/pages/Org/Production/organization.ts';

const exampleBinding = {
  id: 'v1',
  device_inst_id: '1',
  sensor_id: 's1',
  sn: 'VS-0123',
  location_id: 'de',
  location_name: '驱动端',
  direction: 'horizontal',
  anomaly: 0,
  bound_at: '2026-01-01T00:00:00',
};
const tree = buildDeviceTree({
  nodes: [
    { id: 'east', level: 4, parent_id: 'a', name: '装配车间' },
    { id: 'west', level: 4, parent_id: 'b', name: '装配车间' },
    { id: 'a', level: 3, parent_id: 'company', name: '东厂' },
    { id: 'b', level: 3, parent_id: 'company', name: '西厂' },
    { id: 'company', level: 2, parent_id: 'group', name: '公司' },
    { id: 'group', level: 1, parent_id: null, name: '集团' },
  ],
  devices: [
    { id: '1', name: '风机', code: 'F-001', workshop_id: 'east' },
    { id: '2', name: '冷却泵', code: 'P-001', workshop_id: 'west' },
    { id: '3', name: '电机', code: 'M-001', workshop_id: null },
  ],
  bindings: [
    exampleBinding,
    {
      ...exampleBinding,
      id: 'v2',
      sensor_id: 's2',
      sn: 'VS-4321',
      location_id: 'nde',
      location_name: '非驱动端',
    },
    { ...exampleBinding, id: 'v3', sensor_id: 's3', sn: 'VS-1001', device_inst_id: '2' },
    { ...exampleBinding, id: 'v4', sensor_id: 's4', sn: 'VS-2001', device_inst_id: '3' },
  ],
});

test('信息页按父节点 ID 生成可导航的归属路径，集团和未分配设备没有上级', () => {
  const ancestors = (key: string) =>
    organizationAncestors(tree, tree.items.get(key)!).map((n) => n.id);
  assert.deepEqual(ancestors('device:1'), ['group', 'company', 'a', 'east']);
  assert.deepEqual(ancestors('device:2'), ['group', 'company', 'b', 'west']);
  assert.deepEqual(ancestors('east'), ['group', 'company', 'a']);
  assert.deepEqual(ancestors('group'), []);
  assert.deepEqual(ancestors('device:3'), []);
});

test('切换树表和紧凑导航时按同一展开状态生成行，搜索保留祖先和原始计数', () => {
  const manual = expansionAt(5);
  manual.overrides.set('device:1', true).set('b', false);
  const rows = visibleRows(tree.roots, manual);
  assert.equal(rows.find((r) => r.item.key === pointKey(exampleBinding))?.depth, 5);
  assert.equal(
    rows.some((r) => r.item.key === 'device:2'),
    false,
  );
  const hits = visibleRows(searchTree(tree.roots, '4321'), expansionAt(6));
  assert.deepEqual(
    hits.map((r) => r.item.key),
    ['group', 'company', 'a', 'east', 'device:1', 'point:1:nde'],
  );
  assert.equal(hits[0].item.sensorCount, 3);
  assert.equal(tree.items.get(UNASSIGNED)?.sensorCount, 1);
  assert.deepEqual(visibleRows(tree.roots, manual), rows);
});

test('全部设备固定为汇总行，包含未分配资源且不重复加入子树', () => {
  const rows = visibleRows(tree.roots, expansionAt(6), tree.all);
  assert.equal(rows[0].item.key, ALL);
  assert.equal(rows[0].item.count, 3);
  assert.equal(rows[0].item.sensorCount, 4);
  assert.equal(rows.length, tree.items.size + 1);
  assert.equal(rows.filter((r) => r.item.binding).length, 4);
  assert.equal(rows[1].depth, 0);
});

test('滑动时重置手动开合，未分配设备及测点与其他分支在同一档出现', () => {
  const manual = expansionAt(5);
  manual.overrides.set('company', false).set('device:3', true);
  const keys = (state: ReturnType<typeof expansionAt>) =>
    visibleRows(tree.roots, state, tree.all).map((r) => r.item.key);
  assert(keys(manual).includes('point:3:de'));
  assert(!keys(manual).includes('east'));
  const levels = [1, 2, 3, 4, 5, 6].map((n) => keys(expansionAt(n)));
  assert.deepEqual(
    levels.map((k) => k.length),
    [4, 5, 7, 9, 12, 16],
  );
  assert.deepEqual(levels[0], [ALL, 'group', UNASSIGNED, UNBOUND]);
  assert(levels[4].includes('east'));
  assert(!levels[4].includes('point:3:de'));
  assert(levels[5].includes('point:3:de'));
  assert.deepEqual(keys(expansionAt(5)), levels[4]);
});

test('详情页签兼容原有设备列表路径，设备、测点和空范围可直达', () => {
  assert.equal(resourceTab(tree.items.get('east'), null), 'devices');
  assert.equal(resourceTab(tree.items.get('east'), 'info'), 'info');
  assert.equal(resourceTab(tree.items.get('device:1'), null), 'info');
  assert.equal(resourceTab(tree.items.get(UNASSIGNED), 'info'), 'devices');
  assert.equal(resourceTab(undefined, 'sensors'), 'sensors');
  const url = new URL(
    resourceLink('device:1', 'sensors', pointKey(exampleBinding)),
    'https://example.test',
  );
  assert.equal(url.searchParams.get('node'), 'device:1');
  assert.equal(url.searchParams.get('point'), 'point:1:de');
  const archive = new URL(archiveLink('1'), 'https://example.test');
  assert.equal(archive.pathname, '/device/list');
  assert.equal(archive.searchParams.get('node'), 'device:1');
  assert.equal(archive.searchParams.get('view'), 'info');
  assert.equal(archive.hash, '#health-archive');
});

test('树表只把异常测点计入所属分支，不重复计算设备', () => {
  const data = buildDeviceTree({
    nodes: [{ id: 'workshop', name: '车间', level: 4, parent_id: null }],
    devices: [{ id: '1', name: '风机', code: 'F', workshop_id: 'workshop' }],
    bindings: [{ ...exampleBinding, anomaly: 3 }],
  });
  for (const key of ['workshop', 'device:1']) {
    assert.equal(data.items.get(key)?.anomalyCount, 1);
    assert.equal(data.items.get(key)?.sensorCount, 1);
    assert.equal(data.items.get(key)?.count, 1);
  }
  assert.equal(data.items.get(UNASSIGNED)?.anomalyCount, undefined);
});

test('四级组织汇总下属设备的当前绑定，设备和传感器分别计数', () => {
  for (const [key, count] of [
    ['group', 3],
    ['company', 3],
    ['a', 2],
    ['east', 2],
    ['west', 1],
    ['device:1', 2],
    [UNASSIGNED, 1],
    [ALL, 4],
  ] as const) {
    assert.equal(deviceScope(tree, key).bindings.length, count);
  }
  assert.equal(deviceScope(tree, 'group').devices.length, 2);
  assert.equal(deviceScope(tree, 'east').devices.length, 1);
  assert.equal(tree.items.get('east')?.count, 1);
  assert.equal(tree.options[0].children?.[0].children?.[0].children?.[0].children?.length, 0);
});

test('搜索完整 SN、尾号或测点名可定位父设备，换绑后测点地址保持不变', () => {
  for (const q of ['vs-4321', '4321', '非驱动端']) {
    const items = searchTree(tree.roots, q);
    const device = items[0].children?.[0].children?.[0].children?.[0].children?.[0];
    assert.equal(device?.key, 'device:1');
    assert.equal(device?.children?.length, 1);
    assert.equal(device?.children?.[0].binding?.id, 'v2');
    assert.equal(device?.sensorCount, 2);
  }
  const replacement = { ...exampleBinding, id: 'new', sensor_id: 'new-sensor' };
  assert.equal(pointKey(exampleBinding), pointKey(replacement));
  assert.equal(
    tree.paths.get(pointKey(exampleBinding)),
    '集团 / 公司 / 东厂 / 装配车间 / 风机 / 驱动端',
  );
});

test('五级路径按 ID 区分同名车间，未分配设备单独计数', () => {
  assert.equal(tree.paths.get('device:1'), '集团 / 公司 / 东厂 / 装配车间 / 风机');
  assert.equal(tree.paths.get('device:2'), '集团 / 公司 / 西厂 / 装配车间 / 冷却泵');
  assert.equal(tree.items.get('group')?.count, 2);
  assert.equal(tree.items.get('device:2')?.workshopId, 'west');
  assert.equal(tree.items.get('device:3')?.workshopId, undefined);
  assert.equal(tree.items.get('a')?.count, 1);
  assert.equal(tree.items.get(UNASSIGNED)?.count, 1);
  const factory = tree.options[0].children?.[0].children?.[0];
  assert.equal(factory?.selectable, false);
  assert.equal(factory?.children?.[0].selectable, true);
});

test('按编号查找保留完整祖先路径，清除搜索后保留全部分支', () => {
  const matches = searchTree(tree.roots, ' p-001 ');
  const keys = [];
  for (let items = matches; items.length; items = items[0].children || []) {
    assert.equal(items.length, 1);
    keys.push(items[0].key);
  }
  assert.deepEqual(keys, ['group', 'company', 'b', 'west', 'device:2', 'point:2:de']);
  assert.equal(searchTree(tree.roots, '装配车间')[0].children?.[0].children?.length, 2);
  assert.equal(searchTree(tree.roots, '')[0].count, 2);
  assert.equal(searchTree(tree.roots, '不存在').length, 0);
});

test('按负责人和空缺筛选，保留同名车间各自的上级路径和原始汇总', () => {
  const { rows, expandable } = organizationRows({
    nodes: [...tree.items.values()].flatMap((item) => {
      if (!item.node) return [];
      const staffed = item.key !== 'west';
      return [
        {
          ...item.node,
          device_count: item.count,
          employee_ids: staffed ? ['p'] : [],
          leader_id: staffed ? 'p' : null,
          leader_name: staffed ? '张工' : null,
        },
      ];
    }),
    employees: [{ id: 'p', name: '张工', code: '001' }],
  });
  assert.deepEqual(expandable.sort(), ['a', 'b', 'company', 'group']);
  const missing = filterOrganizations(rows, ' 装配 ', true);
  assert.equal(missing[0].device_count, 2);
  const factories = missing[0].children?.[0].children;
  assert.equal(factories?.length, 1);
  assert.equal(factories?.[0].children?.[0].path, '集团 / 公司 / 西厂 / 装配车间');
  assert.equal(filterOrganizations(rows, '张工', true).length, 0);
  const filtered = filterOrganizations(rows, '张工', false);
  assert.equal(filtered[0].children?.[0].children?.[1].children, undefined);
  assert.equal(rows[0].children?.[0].children?.[1].children?.length, 1);
});

test('折叠到首个仍可见的父级，不受当前面板原范围影响', () => {
  const point = tree.items.get('point:1:de')!;
  for (const [index, key] of ['group', 'company', 'a', 'east', 'device:1', undefined].entries()) {
    assert.equal(collapsedParent(tree, point, expansionAt(index + 1))?.key, key);
  }
  const manual = expansionAt(6);
  manual.overrides.set('a', false);
  assert.equal(collapsedParent(tree, point, manual)?.key, 'a');
  assert.equal(collapsedParent(tree, tree.items.get('device:2')!, manual), undefined);
  assert.equal(
    collapsedParent(tree, tree.items.get('point:3:de')!, expansionAt(1))?.key,
    UNASSIGNED,
  );
});

test('拖放严格匹配新上级，排除自身、原父级和跨层目标', () => {
  const valid = (from: string, to: string) => canMove(tree.items.get(from)!, tree.items.get(to)!);
  assert(valid('east', 'b'));
  assert(!valid('east', 'a'));
  assert(!valid('east', 'company'));
  assert(!valid('group', 'company'));
  assert(valid('device:1', 'west'));
  assert(!valid('device:1', 'east'));
  assert(valid('device:1', UNASSIGNED));
  assert(!valid('device:1', UNBOUND));
  assert(!valid('device:3', UNASSIGNED));
  assert(valid('point:1:de', 'device:3'));
  assert(valid('point:1:de', UNBOUND));
  assert(!valid('point:1:de', 'device:1'));
  assert(!valid('point:1:de', 'point:2:de'));
});

test('空闲传感器单列、可按 SN 搜索和拖到设备，汇总排除已绑定及重复结果', () => {
  const sample = { id: 's2', sn: 'IDLE-2' };
  const data = buildDeviceTree(
    {
      nodes: [],
      devices: [{ id: '1', name: '电机', code: 'M', workshop_id: null }],
      bindings: [exampleBinding],
    },
    [sample, sample, { id: 's1', sn: '旧数据' }],
  );
  assert.equal(data.idle.length, 1);
  assert.equal(data.all.sensorCount, 1);
  assert.equal(data.items.get(UNASSIGNED)?.sensorCount, 1);
  const idle = data.idle[0];
  assert.equal(searchTree(data.roots, 'idle')[0].children?.[0], idle);
  assert.equal(collapsedParent(data, idle, expansionAt(5))?.key, UNBOUND);
  assert.equal(resourceTab(idle, null), 'sensors');
  assert(canMove(idle, data.items.get('device:1')!));
  assert(!canMove(idle, data.items.get(UNBOUND)!));
});

test('拖拽滚动只在边缘触发，越靠近上下边缘滚动越快', () => {
  const speed = (y: number) => edgeSpeed(y, 100, 600);
  assert.equal(speed(350), 0);
  assert.equal(speed(160), 0);
  assert.equal(speed(540), 0);
  assert(speed(100) < speed(134) && speed(134) < 0);
  assert(speed(600) > speed(562) && speed(562) > 0);
  assert.equal(speed(96), -speed(606));
  assert.equal(edgeSpeed(50, 0, 100), 0);
});
