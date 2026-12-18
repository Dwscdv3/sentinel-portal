import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  MoreOutlined,
  AlertOutlined,
  CaretDownOutlined,
  CaretRightOutlined,
  InboxOutlined,
  RadarChartOutlined,
  SettingOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { Dropdown, Empty, Tag, TreeSelect } from 'antd';
import type { TreeSelectProps } from 'antd';
import {
  ALL,
  UNBOUND,
  canDrag,
  canMove,
  edgeSpeed,
  searchTree,
  visibleRows,
  type Expansion,
  type DeviceTreeModel,
  type TreeItem,
} from './tree';
import { levelColors, levels } from '@/utils/productionTree';
import type { ResourceAction } from './resourceActions';
import './index.less';

export function WorkshopSelect(props: TreeSelectProps) {
  return (
    <TreeSelect
      allowClear
      showSearch
      placeholder="选择所属车间"
      treeNodeFilterProp="path"
      treeNodeLabelProp="path"
      treeDefaultExpandAll
      notFoundContent="暂无匹配车间，请先在生产组织中创建"
      {...props}
    />
  );
}

type Props = {
  tree: DeviceTreeModel;
  selected?: string;
  keyword: string;
  loading: boolean;
  onSelect: (item: TreeItem) => void;
  onMove: (source: TreeItem, target: TreeItem) => void;
  actions: (item: TreeItem) => ResourceAction[];
  expansion: Expansion;
  onExpansionChange: (next: Expansion) => void;
};

function menu(actions: ResourceAction[]) {
  return { items: actions.map((action) => ({ ...action, key: action.label })) };
}

function Shortcuts({
  item,
  actions,
  loading,
}: {
  item: TreeItem;
  actions: ResourceAction[];
  loading: boolean;
}) {
  return (
    <span className="resource-shortcuts" onClick={(e) => e.stopPropagation()}>
      {actions.slice(0, 2).map(({ label, icon, disabled, onClick }) => (
        <button
          key={label}
          type="button"
          title={label}
          aria-label={label}
          disabled={loading || disabled}
          onClick={onClick}
        >
          {icon}
        </button>
      ))}
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        autoFocus
        disabled={loading}
        menu={menu(actions)}
      >
        <button
          type="button"
          disabled={loading}
          aria-label={item.title + '的更多操作'}
          title="更多操作"
          aria-haspopup="menu"
        >
          <MoreOutlined />
        </button>
      </Dropdown>
    </span>
  );
}

function itemType(item: TreeItem) {
  if (item.key === ALL) return '全部';
  if (item.node) return levels[item.node.level];
  if (item.binding || item.idleSensor) return '传感器';
  return item.deviceId ? '设备' : '未分配';
}

function icon(item: TreeItem) {
  if (item.key === ALL) return <UnorderedListOutlined />;
  if (item.binding || item.idleSensor) return <RadarChartOutlined />;
  return item.deviceId ? <SettingOutlined /> : <InboxOutlined />;
}

function Status({ item }: { item: TreeItem }) {
  if (item.key === UNBOUND || item.idleSensor)
    return <span className="resource-muted">未绑定</span>;
  if (!item.binding && !item.sensorCount)
    return <span className="resource-muted">{item.deviceId ? '未绑定' : '—'}</span>;
  const anomalies = item.binding ? Number(item.binding.anomaly > 0) : item.anomalyCount;
  return anomalies ? (
    <span className="resource-warning">
      <AlertOutlined /> {item.binding ? '异常' : anomalies + ' 个异常'}
    </span>
  ) : (
    <span className="resource-ok">无异常</span>
  );
}

// Native dragover is intermittent, especially when the pointer stays still.
function trackDrag(box: HTMLDivElement) {
  let frame: number | undefined;
  let x = 0,
    y = 0,
    speed = 0,
    lastTime = 0;
  let highlighted: HTMLElement | null = null;
  function highlight() {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('tr.is-target') ?? null;
    if (row === highlighted) return;
    highlighted?.removeAttribute('data-drop-target');
    highlighted = row && box.contains(row) ? row : null;
    highlighted?.setAttribute('data-drop-target', '');
  }
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    highlighted?.removeAttribute('data-drop-target');
    highlighted = null;
  }
  function tick(now: number) {
    frame = undefined;
    if (!speed) return;
    const before = box.scrollTop;
    box.scrollTop += (speed * Math.max(8, Math.min(40, now - lastTime))) / 1000;
    lastTime = now;
    highlight();
    if (box.scrollTop !== before) frame = requestAnimationFrame(tick);
  }
  function over(e: DragEvent) {
    x = e.clientX;
    y = e.clientY;
    const rect = box.getBoundingClientRect();
    const bottom = Math.min(rect.bottom, window.innerHeight);
    if (x < rect.left || x > rect.right || y < rect.top || y > bottom) {
      stop();
      return;
    }
    const top = box.querySelector('thead th')?.getBoundingClientRect().bottom ?? rect.top;
    speed = edgeSpeed(y, Math.max(0, top), bottom);
    highlight();
    if (speed && frame === undefined) {
      lastTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  function leave(e: DragEvent) {
    if (!box.contains(e.relatedTarget as Node | null)) stop();
  }
  // Crossing several rows quickly can produce only dragenter events until the next motion.
  box.addEventListener('dragenter', over);
  box.addEventListener('dragover', over);
  box.addEventListener('dragleave', leave);
  return () => {
    stop();
    box.removeEventListener('dragenter', over);
    box.removeEventListener('dragover', over);
    box.removeEventListener('dragleave', leave);
  };
}

export default function DeviceTree({
  tree,
  selected,
  keyword,
  loading,
  onSelect,
  onMove,
  actions,
  expansion,
  onExpansionChange,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<TreeItem>();
  useLayoutEffect(() => {
    if (dragged && container.current) return trackDrag(container.current);
  }, [dragged]);
  const [contextKey, setContextKey] = useState<string>();
  const contextItem = contextKey === ALL ? tree.all : tree.items.get(contextKey || '');
  const searching = !!keyword.trim();
  const compact = !!selected;
  const filtered = useMemo(() => searchTree(tree.roots, keyword), [tree, keyword]);
  const rows = useMemo(
    () => visibleRows(filtered, expansion, searching ? undefined : tree.all),
    [filtered, expansion, searching, tree.all],
  );

  const previous = useRef<string>();
  useLayoutEffect(() => {
    const box = container.current;
    if (!box) return;
    const key = selected || previous.current;
    previous.current = selected;
    if (!key) return;
    const frame = requestAnimationFrame(() => {
      const row = [...box.querySelectorAll<HTMLElement>('tr[data-resource]')].find(
        (el) => el.dataset.resource === key,
      );
      if (!row) return;
      const rect = row.getBoundingClientRect(),
        view = box.getBoundingClientRect();
      if (rect.top < view.top + 36) box.scrollTop += rect.top - view.top - 36;
      else if (rect.bottom > view.bottom) box.scrollTop += rect.bottom - view.bottom;
      if (!selected)
        row.querySelector<HTMLButtonElement>('.resource-name')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, tree]);

  function toggle(item: TreeItem, expanded: boolean) {
    onExpansionChange({
      ...expansion,
      overrides: new Map(expansion.overrides).set(item.key, !expanded),
    });
  }
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const { item, expanded, depth } = rows[index];
    const key = event.key;
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(key)) return;
    event.preventDefault();
    let target = index;
    if (key === 'ArrowLeft' && !expanded) {
      if (!depth) return;
      while (target > 0 && rows[target].depth >= depth) target--;
    } else if (key === 'ArrowRight' && expanded) target++;
    else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      if (item.children?.length) toggle(item, expanded);
      return;
    } else target += key === 'ArrowUp' ? -1 : 1;
    if (!rows[target]) return;
    container.current
      ?.querySelectorAll<HTMLButtonElement>('.resource-name')
      [target]?.focus({ preventScroll: true });
    onSelect(rows[target].item);
  }
  return (
    <div className="resource-tree" ref={container}>
      <table className={compact ? 'resource-compact' : 'resource-full'} aria-label="设备树">
        <thead>
          <tr>
            <th scope="col">资源名称</th>
            {!compact && (
              <>
                <th scope="col">编号 / SN</th>
                <th scope="col">负责人</th>
                <th scope="col">设备</th>
                <th scope="col">传感器</th>
                <th scope="col">测点状态</th>
              </>
            )}
          </tr>
        </thead>
        <Dropdown
          trigger={['contextMenu']}
          disabled={loading}
          autoFocus
          menu={menu(contextItem ? actions(contextItem) : [])}
          onOpenChange={(open) => {
            if (!open) setContextKey(undefined);
          }}
        >
          <tbody>
            {rows.map(({ item, depth, expanded }, index) => {
              const { key, title, deviceId, binding, node, code } = item;
              const folder = !deviceId && key !== UNBOUND && !item.idleSensor;
              const type = itemType(item);
              const label = code ? title + ' · ' + code : title;
              const active = selected === key;
              const original = tree.items.get(key) || item;
              const validTarget = !loading && dragged && canMove(dragged, original);
              return (
                <tr
                  key={key}
                  data-resource={key}
                  draggable={!loading && canDrag(original)}
                  onDragStart={(e) => {
                    if (
                      loading ||
                      !canDrag(original) ||
                      (e.target as HTMLElement).closest('.resource-shortcuts,.resource-toggle')
                    ) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-device-tree-item', key);
                    setDragged(original);
                  }}
                  onDragOver={(e) => {
                    if (!validTarget) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragged(undefined);
                    // Scrolling may have moved the original dragover row out from under the cursor.
                    const hit = document
                      .elementFromPoint(e.clientX, e.clientY)
                      ?.closest<HTMLElement>('tr[data-resource]');
                    const target = tree.items.get(hit?.dataset.resource || '');
                    if (!loading && dragged && target && canMove(dragged, target))
                      onMove(dragged, target);
                  }}
                  onDragEnd={() => setDragged(undefined)}
                  className={[
                    active ? 'is-current' : '',
                    validTarget ? 'is-target' : '',
                    dragged?.key === key ? 'is-dragging' : '',
                    contextKey === key ? 'is-context' : '',
                    key === ALL ? 'resource-summary' : '',
                  ].join(' ')}
                  aria-selected={active}
                  onContextMenu={() => {
                    if (!loading) setContextKey(key);
                  }}
                  onClick={() => onSelect(original)}
                >
                  <td>
                    <div
                      className="resource-cell"
                      style={{ paddingInlineStart: 'calc(var(--resource-indent) * ' + depth + ')' }}
                    >
                      {item.children?.length ? (
                        <button
                          type="button"
                          className="resource-toggle"
                          aria-expanded={expanded}
                          aria-label={(expanded ? '收起' : '展开') + title}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(item, expanded);
                          }}
                        >
                          {expanded ? <CaretDownOutlined /> : <CaretRightOutlined />}
                        </button>
                      ) : (
                        <span className="resource-spacer" />
                      )}
                      <button
                        type="button"
                        className={key === ALL ? 'resource-name resource-all' : 'resource-name'}
                        title={type + ' · ' + label}
                        aria-label={key === ALL ? title : type + ' · ' + label}
                        onKeyDown={(e) => move(e, index)}
                      >
                        {node ? (
                          <Tag color={levelColors[node.level]} bordered={false}>
                            {type}
                          </Tag>
                        ) : (
                          icon(item)
                        )}
                        <span className="resource-label">{title}</span>
                        {compact && !!item.anomalyCount && (
                          <AlertOutlined className="resource-warning" aria-label="包含异常测点" />
                        )}
                        {compact && !!binding?.anomaly && (
                          <AlertOutlined className="resource-warning" aria-label="测点异常" />
                        )}
                      </button>
                      <span className="resource-tail">
                        {compact && (
                          <span className="resource-count">
                            {key === UNBOUND
                              ? item.sensorCount + ' 个传感器'
                              : binding
                                ? '…' + binding.sn.slice(-4)
                                : folder
                                  ? `${item.count} 台设备`
                                  : item.sensorCount
                                    ? `${item.sensorCount} 个传感器`
                                    : '未绑定'}
                          </span>
                        )}
                        <Shortcuts item={original} actions={actions(original)} loading={loading} />
                      </span>
                    </div>
                  </td>
                  {!compact && (
                    <>
                      <td title={code}>{code || item.idleSensor?.sn || '—'}</td>
                      <td title={node?.leader_name || undefined}>{node?.leader_name || '—'}</td>
                      <td>{folder ? `${item.count} 台` : '—'}</td>
                      <td>
                        {item.idleSensor ? (
                          '—'
                        ) : binding ? (
                          <>
                            <span className="desktop-sensor">—</span>
                            <span className="mobile-sensor">…{binding.sn.slice(-4)}</span>
                          </>
                        ) : (
                          `${item.sensorCount || 0} 个`
                        )}
                      </td>
                      <td>
                        <Status item={item} />
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Dropdown>
      </table>
      {!rows.length && !loading && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配的节点" />
      )}
    </div>
  );
}
