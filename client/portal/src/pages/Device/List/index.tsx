import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import {
  ModalForm,
  PageContainer,
  ProColumns,
  ProForm,
  ProFormDatePicker,
  ProFormDigit,
  ProFormSelect,
  ProFormText,
  ProTable,
} from '@ant-design/pro-components';
import type { ActionType } from '@ant-design/pro-components';
import {
  Button,
  Checkbox,
  Grid,
  Modal,
  Alert,
  Input,
  Spin,
  Slider,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ApartmentOutlined,
  SearchOutlined,
  ReloadOutlined,
  UnorderedListOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  PlusOutlined,
  RadarChartOutlined,
} from '@ant-design/icons';
import { useActionColumn } from '@/components/RowActions';

import EntityPicker from '@/components/EntityPicker';
import {
  createDeviceDiagnosisTasks,
  createDeviceInst,
  deleteDeviceInst,
  DeviceInst,
  DeviceInstPayload,
  queryDeviceInsts,
  updateDeviceInst,
} from '@/services/deviceInst';
import {
  assignDevices,
  getDeviceTree,
  getProductionOrganizations,
  updateTreeNode,
  type ProductionData,
  type DeviceTreeData,
  type TreeBinding,
} from '@/services/deviceTree';
import { DeviceSpec, queryDeviceSpecs } from '@/services/deviceSpec';
import { renderRefSafeTableOptions } from '@/utils/proTableOptions';
import DeviceTree, { WorkshopSelect } from './DeviceTree';
import {
  ALL,
  UNASSIGNED,
  UNBOUND,
  canMove,
  buildDeviceTree,
  archiveLink,
  deviceScope,
  expansionAt,
  collapsedParent,
  resourceParents,
  type Expansion,
  pointKey,
  resourceLink,
  resourceTab,
  type ResourceTab,
  type TreeItem,
} from './tree';
import SensorBindingDialog from './SensorBindingDialog';
import SensorView, { confirmUnbind } from './SensorView';
import IdleSensors from './IdleSensors';
import { listAvailableSensors, type AvailableSensor } from '@/services/sensorMonitoring';
import ResourcePanel from './ResourcePanel';
import TreeSplit from './TreeSplit';
import { resourceActions } from './resourceActions';
import OrganizationEditor, {
  type Editor,
  reportError,
} from '../../Org/Production/OrganizationEditor';
import { levels } from '@/utils/productionTree';
const levelName = (level = 5) => (level === 6 ? '传感器' : levels[level]);

type DeviceInstFormValues = {
  workshop_id?: string;
  name: string;
  device_spec_id: string;
  code: string;
  purchase_date?: string | Dayjs;
  life_span: number;
  desc?: string;
  status: number;
  active: number;
  available: number;
};

type DeviceInstRecord = DeviceInst & {
  sensor_monitorings?: Array<{
    id?: string;
    location_id?: string | null;
    location?: { id?: string; name?: string } | null;
    sensor?: { id?: string; sn?: string } | null;
  }>;
};

const toErrorMessage = (error: unknown): string => {
  const e = error as
    | {
        data?: { detail?: string };
        info?: { errorMessage?: string };
        message?: string;
      }
    | undefined;
  return e?.data?.detail || e?.info?.errorMessage || e?.message || '请求失败，请稍后重试';
};

const toApiDate = (value?: string | Dayjs): string | null => {
  if (!value) {
    return null;
  }
  if (typeof value === 'string') {
    return value.trim() || null;
  }
  return value.format('YYYY-MM-DD');
};

const DeviceListPage = () => {
  const actionRef = useRef<ActionType>();
  const { xs } = Grid.useBreakpoint();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<DeviceInstRecord | null>(null);
  const [copyMode, setCopyMode] = useState(false);
  const [diagnoseModalOpen, setDiagnoseModalOpen] = useState(false);
  const [diagnosingDevice, setDiagnosingDevice] = useState<DeviceInstRecord | null>(null);
  const [selectedPointIds, setSelectedPointIds] = useState<string[]>([]);
  const [diagnosing, setDiagnosing] = useState(false);
  const [treeData, setTreeData] = useState<DeviceTreeData>({ nodes: [], devices: [] });
  const [available, setAvailable] = useState<AvailableSensor[]>([]);
  const [idleFailed, setIdleFailed] = useState(false);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeFailed, setTreeFailed] = useState(false);
  const [treeVersion, setTreeVersion] = useState(0);
  const selected = params.get('node') || ALL;
  const panelOpen = params.has('node') || params.has('view') || params.has('point');
  const [keyword, setKeyword] = useState('');
  const [normalExpansion, setNormalExpansion] = useState(() => expansionAt(5));
  const [searchExpansion, setSearchExpansion] = useState(() => expansionAt(6));
  const searching = !!keyword.trim();
  const expansion = searching ? searchExpansion : normalExpansion;
  const setExpansion = searching ? setSearchExpansion : setNormalExpansion;
  const [organization, setOrganization] = useState<{
    editor: Editor;
    employees: ProductionData['employees'];
  }>();
  const [newWorkshop, setNewWorkshop] = useState<string>();
  const [opening, setOpening] = useState(false);
  const point = params.get('point');
  const [bindingEditor, setBindingEditor] = useState<{
    scopeKey: string;
    preset?: AvailableSensor;
    moveFrom?: TreeBinding;
    sourcePath?: string;
    binding?: TreeBinding;
  }>();
  const [checked, setChecked] = useState<string[]>([]);
  const [assignIds, setAssignIds] = useState<string[]>([]);
  const tree = useMemo(() => buildDeviceTree(treeData, available), [treeData, available]);
  const current = tree.items.get(selected);
  const idleItems = current?.idleSensor ? [current] : selected === UNBOUND ? tree.idle : undefined;
  const tab = resourceTab(current, params.get('view'));
  const showSensors = tab === 'sensors';
  const { devices, bindings } = useMemo(() => deviceScope(tree, selected), [tree, selected]);
  const selectedPoint =
    showSensors && point && bindings.some((b) => pointKey(b) === point)
      ? tree.items.get(point)
      : undefined;
  const activeBinding = selectedPoint?.binding;
  const scope = useMemo(
    () => ({
      tree_node_id: current?.node?.id,
      device_id: current?.deviceId,
      unassigned: selected === UNASSIGNED || undefined,
    }),
    [current, selected],
  );

  const selectNode = (key: string, view: ResourceTab, pointId?: string) => {
    setChecked([]);
    navigate(resourceLink(key, view, pointId), { replace: true });
  };
  const closePanel = () => {
    setChecked([]);
    setParams({}, { replace: true });
  };
  const showPoint = (row: TreeBinding) => {
    const owner =
      panelOpen && bindings.some((b) => b.id === row.id)
        ? selected
        : 'device:' + row.device_inst_id;
    selectNode(owner, 'sensors', pointKey(row));
  };
  const selectTreeItem = (item: TreeItem) => {
    if (item.binding) showPoint(item.binding);
    else selectNode(item.key, resourceTab(item, null));
  };
  const activeItem = selectedPoint || current;
  const changeExpansion = (next: Expansion) => {
    setExpansion(next);
    const parent = activeItem && collapsedParent(tree, activeItem, next);
    if (parent) selectTreeItem(parent);
  };
  const resetDepth = (level: number) => changeExpansion(expansionAt(level));

  // Reveal selections reached from a link or the panel, without undoing manual folds on refresh.
  const path = activeItem ? resourceParents(tree, activeItem).join('/') : '';
  useLayoutEffect(() => {
    if (!path) return;
    setExpansion((prev) => {
      const overrides = new Map(prev.overrides);
      for (const key of path.split('/')) overrides.set(key, true);
      return { ...prev, overrides };
    });
  }, [path, activeItem?.key, setExpansion]);

  const openBinding = (item?: TreeItem, binding?: TreeBinding) => {
    setBindingEditor({
      scopeKey:
        item?.idleSensor || item?.key === UNBOUND
          ? ALL
          : binding
            ? 'device:' + binding.device_inst_id
            : item?.key || selected,
      preset: item?.idleSensor,
      binding,
    });
  };
  const refreshTree = () => setTreeVersion((value) => value + 1);
  const reloadDevices = () => {
    refreshTree();
    setChecked([]);
    actionRef.current?.reload();
  };

  function moveResource(source: TreeItem, target: TreeItem) {
    if (!canMove(source, target)) return;
    if (source.binding || source.idleSensor) {
      if (source.binding && target.key === UNBOUND) {
        confirmUnbind(
          tree,
          source.binding,
          () => {
            reloadDevices();
            if (panelOpen) selectNode(UNBOUND, 'sensors');
          },
          refreshTree,
        );
        return;
      }
      setBindingEditor({
        scopeKey: target.key,
        preset: source.binding
          ? { id: source.binding.sensor_id, sn: source.binding.sn }
          : source.idleSensor,
        moveFrom: source.binding,
        sourcePath: source.binding ? tree.paths.get(source.key) : undefined,
      });
      return;
    }
    Modal.confirm({
      title: '确认移动“' + source.title + '”？',
      content: (
        <div className="tree-move">
          <p>
            原位置　{tree.paths.get(source.key)}
            {source.code && ' · ' + source.code}
          </p>
          <p>新上级　{tree.paths.get(target.key)}</p>
          {source.node
            ? '负责人、成员及全部下级资源将一同移动。'
            : '设备的测点和传感器绑定保持不变。'}
        </div>
      ),
      okText: '确认移动',
      cancelText: '取消',
      onOk: async () => {
        try {
          if (source.node) await updateTreeNode(source.key, { parent_id: target.key });
          else if (source.deviceId) await assignDevices([source.deviceId], target.node?.id || null);
          message.success('已移动到' + target.title);
          setExpansion((prev) => ({
            ...prev,
            overrides: new Map(prev.overrides).set(target.key, true),
          }));
          reloadDevices();
        } catch (error) {
          reportError(error);
          refreshTree();
        }
      },
    });
  }

  useEffect(() => {
    let active = true;
    setTreeLoading(true);
    Promise.all([getDeviceTree(), listAvailableSensors().catch(() => null)])
      .then(([data, idle]) => {
        if (!active) return;
        setTreeData(data);
        setAvailable(idle || []);
        setIdleFailed(!idle);
        setTreeFailed(false);
      })
      .catch(() => {
        if (active) setTreeFailed(true);
      })
      .finally(() => {
        if (active) setTreeLoading(false);
      });
    return () => {
      active = false;
    };
  }, [treeVersion]);

  useEffect(() => {
    if (treeLoading || treeFailed) return;
    if (selected !== ALL && (!current || current.binding)) closePanel();
    else if (point && !activeBinding) selectNode(selected, 'sensors');
  }, [current, selected, point, activeBinding, treeLoading, treeFailed]);

  const getPointOptionId = (monitoring: {
    id?: string;
    location_id?: string | null;
    location?: { id?: string; name?: string } | null;
  }) => monitoring.location?.id || monitoring.location_id || monitoring.id || '';

  const handleDiagnoseClick = async (row: DeviceInstRecord) => {
    const validMonitorings = (row.sensor_monitorings || []).filter(
      (m) => Boolean(m.sensor?.sn) && Boolean(getPointOptionId(m)),
    );
    if (validMonitorings.length === 0) {
      message.warning('该设备暂未绑定有效测点传感器');
      return;
    }
    if (validMonitorings.length === 1) {
      try {
        await createDeviceDiagnosisTasks(row.id);
        message.success('已生成FFT特征采集任务');
        reloadDevices();
      } catch (error) {
        message.error(toErrorMessage(error));
      }
      return;
    }
    setDiagnosingDevice(row);
    setSelectedPointIds([getPointOptionId(validMonitorings[0])]);
    setDiagnoseModalOpen(true);
  };

  const specPickerColumns: ColumnsType<DeviceSpec> = [
    { title: '名称', dataIndex: 'name' },
    { title: '型号', dataIndex: 'model' },
    { title: '品牌', dataIndex: 'brand' },
    { title: '电压(V)', dataIndex: 'voltage' },
    {
      title: '转速(RPM)',
      dataIndex: 'rpm',
      render: (_, row) => (row.rpm !== undefined && row.rpm < 0 ? '变频(未定速)' : row.rpm),
    },
  ];

  async function removeDevice(id: string) {
    try {
      await deleteDeviceInst(id);
      message.success('删除成功');
      reloadDevices();
    } catch (error) {
      message.error(toErrorMessage(error));
    }
  }

  const treeActions = (item: TreeItem) =>
    resourceActions(item, {
      tree,
      select: selectNode,
      navigate,
      showPoint,
      bind: openBinding,
      refresh: reloadDevices,
      create: (workshop) => openEditor(null, false, workshop),
      assign: (id) => setAssignIds([id]),
      remove: removeDevice,
      editOrg: async (target, mode) => {
        setOpening(true);
        try {
          const { employees, nodes } = await getProductionOrganizations();
          const record = nodes.find((n) => n.id === target.key);
          if (target.key !== ALL && !record) {
            message.warning('组织已变更，请刷新后重试');
            refreshTree();
            return;
          }
          const row = record && { ...record, path: tree.paths.get(record.id) || record.name };
          setOrganization({
            employees,
            editor:
              mode === 'create' ? { parent: row } : { node: row, peopleOnly: mode === 'members' },
          });
        } catch (error) {
          reportError(error);
        } finally {
          setOpening(false);
        }
      },
      device: async (id, mode) => {
        setOpening(true);
        try {
          const result = await queryDeviceInsts({ device_id: id, pageSize: 1 });
          const row = result.data.find((d) => d.id === id);
          if (!row) {
            message.warning('设备已变更，请刷新后重试');
            refreshTree();
            return;
          }
          if (mode === 'diagnose') {
            if (row.sensor_monitorings?.length === 1) {
              Modal.confirm({
                title: '确认诊断设备',
                content: `向“${row.name}”下发采集任务？`,
                okText: '确认诊断',
                cancelText: '取消',
                onOk: () => handleDiagnoseClick(row),
              });
            } else await handleDiagnoseClick(row);
          } else openEditor(row, mode === 'copy');
        } catch (error) {
          reportError(error);
        } finally {
          setOpening(false);
        }
      },
    });

  const actions = useActionColumn<DeviceInstRecord>(
    (row) => [
      { label: '诊断', onClick: () => handleDiagnoseClick(row) },
      {
        label: '设备档案',
        icon: <FileTextOutlined />,
        onClick: () => navigate(archiveLink(row.id)),
      },
      { label: '编辑', icon: <EditOutlined />, onClick: () => openEditor(row) },
      {
        label: '绑定传感器',
        icon: <RadarChartOutlined />,
        more: true,
        disabled: treeLoading || treeFailed || !tree.items.has(`device:${row.id}`),
        onClick: () => openBinding(tree.items.get(`device:${row.id}`)),
      },
      { label: '复制', icon: <CopyOutlined />, more: true, onClick: () => openEditor(row, true) },
      {
        label: '删除',
        icon: <DeleteOutlined />,
        more: true,
        danger: true,
        confirm: `确认删除设备“${row.name}”？`,
        onClick: () => removeDevice(row.id),
      },
    ],
    180,
  );

  function openEditor(row: DeviceInstRecord | null, copy = false, workshop?: string) {
    setNewWorkshop(workshop);
    setEditing(row);
    setCopyMode(copy);
    setModalOpen(true);
  }

  const columns: ProColumns<DeviceInstRecord>[] = [
    {
      title: '序号',
      valueType: 'indexBorder',
      width: 68,
      hideInSearch: true,
      fixed: 'left',
      responsive: ['md'],
    },
    {
      title: '编号',
      dataIndex: 'code',
      hideInTable: xs,
      width: 132,
      ellipsis: true,
      sorter: true,
    },
    {
      title: '名称',
      dataIndex: 'name',
      width: xs ? 166 : 120,
      ellipsis: true,
      sorter: true,
      render: (_, row) =>
        xs ? (
          <div className="device-tree-scope">
            <Link to={resourceLink('device:' + row.id, 'info')} title={row.name}>
              {row.name}
            </Link>
            <Typography.Text type="secondary" ellipsis={{ tooltip: true }}>
              {row.code}
            </Typography.Text>
          </div>
        ) : (
          <Link to={resourceLink('device:' + row.id, 'info')}>{row.name}</Link>
        ),
    },
    {
      title: '所属车间',
      dataIndex: 'workshop_id',
      width: 140,
      ellipsis: true,
      hideInSearch: true,
      render: (_, row) =>
        row.workshop_id ? (
          <Tooltip title={tree.paths.get(row.workshop_id)}>
            <Link to={resourceLink(row.workshop_id, 'info')}>
              {tree.items.get(row.workshop_id)?.title || '—'}
            </Link>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">未分配</Typography.Text>
        ),
    },
    {
      title: '设备规格',
      dataIndex: 'device_spec_id',
      width: 160,
      ellipsis: true,
      hideInSearch: true,
      render: (_, row) => {
        const spec = row.device_spec;
        return spec ? `${spec.name} / ${spec.model}${spec.brand ? ` / ${spec.brand}` : ''}` : '-';
      },
    },
    {
      title: '服役日期',
      dataIndex: 'purchase_date',
      width: 100,
      align: 'center',
      valueType: 'date',
      hideInSearch: true,
      sorter: true,
    },
    {
      title: '年限(月)',
      dataIndex: 'life_span',
      width: 100,
      align: 'center',
      valueType: 'digit',
      hideInSearch: true,
      sorter: true,
    },
    {
      title: '测点',
      width: 220,
      hideInSearch: true,
      render: (_, row) => {
        const monitorings = row.sensor_monitorings || [];
        if (!monitorings.length) {
          return '-';
        }
        return (
          <Space size={[0, 2]} wrap>
            {monitorings.map((monitoring, index) => {
              const sn = monitoring.sensor?.sn || '未知SN';
              const locationName = monitoring.location?.name || '未知测点';
              return (
                <Tag
                  color="blue"
                  key={monitoring.id || index}
                  style={{ cursor: sn !== '未知SN' ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (sn !== '未知SN') {
                      navigate(
                        `/monitoring/sensors/${sn}/history?location=${encodeURIComponent(locationName)}`,
                      );
                    }
                  }}
                >
                  {locationName}
                </Tag>
              );
            })}
          </Space>
        );
      },
    },
    {
      title: '诊断任务',
      dataIndex: 'diagnosis_task_total',
      width: 100,
      align: 'center',
      hideInSearch: true,
      render: (_, row) => {
        const completed = Number(row.diagnosis_task_completed ?? 0);
        const total = Number(row.diagnosis_task_total ?? 0);
        return `${completed}/${total}`;
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      valueType: 'select',
      valueEnum: {
        1: { text: '启用' },
        0: { text: '停用' },
      },
      render: (_, row) => (Number(row.status) === 1 ? '启用' : '停用'),
      sorter: true,
    },
    {
      title: '描述',
      dataIndex: 'desc',
      width: 180,
      ellipsis: true,
      hideInSearch: true,
      render: (_, row) => row.desc || '-',
    },
    actions,
  ];

  return (
    <PageContainer title="设备树" ghost>
      <div className="resource-workspace">
        <div className="resource-toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索组织、负责人、设备、测点或 SN"
            aria-label="搜索设备树"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setSearchExpansion(expansionAt(6));
            }}
          />
          <div className="resource-buttons">
            <div className="resource-depth">
              <span>展开至</span>
              <Slider
                min={1}
                max={6}
                step={1}
                dots
                value={expansion.level}
                ariaLabelForHandle="展开层级"
                ariaValueTextFormatterForHandle={levelName}
                tooltip={{ formatter: levelName }}
                onChange={resetDepth}
                onChangeComplete={resetDepth}
              />
              <strong>{levelName(expansion.level)}</strong>
            </div>
            <Tooltip title="刷新">
              <Button
                type="text"
                aria-label="刷新设备树"
                icon={<ReloadOutlined />}
                loading={treeLoading}
                onClick={reloadDevices}
              />
            </Tooltip>
          </div>
          <div className="resource-commands">
            <Button
              type="text"
              icon={<ApartmentOutlined />}
              onClick={() =>
                navigate(
                  '/org/production' +
                    (current?.node?.id || current?.workshopId
                      ? '?node=' + (current.node?.id || current.workshopId)
                      : ''),
                )
              }
            >
              管理组织
            </Button>
            <Button icon={<UnorderedListOutlined />} onClick={() => selectNode(ALL, 'devices')}>
              设备列表
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() =>
                openEditor(null, false, current?.node?.level === 4 ? current.node.id : undefined)
              }
            >
              新建设备
            </Button>
          </div>
        </div>
        {treeFailed && (
          <Alert
            type="error"
            message="设备树加载失败"
            showIcon
            action={
              <Button size="small" onClick={refreshTree}>
                重试
              </Button>
            }
          />
        )}
        {idleFailed && !treeFailed && (
          <Alert
            type="warning"
            showIcon
            message="未分配传感器加载失败"
            action={<Button onClick={refreshTree}>重试</Button>}
          />
        )}
        <TreeSplit
          open={panelOpen}
          onClose={closePanel}
          navigation={
            <DeviceTree
              tree={tree}
              selected={panelOpen ? selectedPoint?.key || selected : undefined}
              keyword={keyword}
              expansion={expansion}
              loading={treeLoading || treeFailed || opening}
              onSelect={selectTreeItem}
              onMove={moveResource}
              onExpansionChange={changeExpansion}
              actions={treeActions}
            />
          }
        >
          {panelOpen &&
            (treeLoading && !current && selected !== ALL ? (
              <Spin className="resource-loading" />
            ) : (
              <ResourcePanel
                tree={tree}
                current={current}
                point={selectedPoint}
                tab={tab}
                sensorCount={idleItems?.length ?? bindings.length}
                deviceCount={devices.length}
                onClose={closePanel}
                onTab={(view) => selectNode(selected, view)}
                onEdit={(row) => openEditor(row)}
                onDiagnose={handleDiagnoseClick}
              >
                {idleItems ? (
                  <IdleSensors
                    key={selected}
                    items={idleItems}
                    disabled={treeLoading || treeFailed || !tree.all.count}
                    onBind={(item) => openBinding(item)}
                  />
                ) : showSensors ? (
                  <SensorView
                    inPanel
                    singleDevice={!!current?.deviceId && !activeBinding}
                    key={selected}
                    tree={tree}
                    bindings={bindings}
                    binding={activeBinding}
                    loading={treeLoading}
                    revision={treeVersion}
                    canBind={!!devices.length && !treeFailed}
                    onRefresh={refreshTree}
                    onView={showPoint}
                    onBack={() => selectNode(selected, 'sensors')}
                    onEdit={(binding) =>
                      openBinding(
                        binding ? tree.items.get(`device:${binding.device_inst_id}`) : undefined,
                        binding,
                      )
                    }
                    onUnbound={() => {
                      selectNode(selected, 'sensors');
                      refreshTree();
                    }}
                  />
                ) : (
                  <ProTable<DeviceInstRecord>
                    className="device-tree-list"
                    key={selected}
                    headerTitle="设备列表"
                    rowKey="id"
                    actionRef={actionRef}
                    columns={columns}
                    scroll={{ x: 'max-content' }}
                    params={scope}
                    request={queryDeviceInsts}
                    rowSelection={{
                      selectedRowKeys: checked,
                      onChange: (keys) => setChecked(keys.map(String)),
                    }}
                    tableAlertOptionRender={() => (
                      <Space>
                        <Button type="link" size="small" onClick={() => setChecked([])}>
                          取消选择
                        </Button>
                        <Button
                          type="primary"
                          size="small"
                          disabled={treeLoading || treeFailed}
                          onClick={() => setAssignIds(checked)}
                        >
                          分配车间
                        </Button>
                      </Space>
                    )}
                    onLoad={() => setChecked([])}
                    search={{ labelWidth: 'auto' }}
                    pagination={{ defaultPageSize: 20, showSizeChanger: true }}
                    options={{ reload: reloadDevices }}
                    optionsRender={renderRefSafeTableOptions}
                  />
                )}
              </ResourcePanel>
            ))}
        </TreeSplit>
        <div className="resource-footer">
          {treeLoading ? (
            <span>正在加载…</span>
          ) : (
            <>
              <span>{treeData.nodes.length} 个组织</span>
              <span>{treeData.devices.length} 台设备</span>
              <span>已绑定 {treeData.bindings?.length || 0} 个传感器</span>
              {!idleFailed && <span>未分配 {tree.idle.length} 个传感器</span>}
            </>
          )}
        </div>
      </div>

      {organization && (
        <OrganizationEditor
          {...organization}
          onCancel={() => setOrganization(undefined)}
          onSaved={() => {
            setOrganization(undefined);
            reloadDevices();
          }}
        />
      )}
      {bindingEditor && (
        <SensorBindingDialog
          devices={deviceScope(tree, bindingEditor.scopeKey).devices}
          binding={bindingEditor.binding}
          preset={bindingEditor.preset}
          moveFrom={bindingEditor.moveFrom}
          sourcePath={bindingEditor.sourcePath}
          onCancel={() => setBindingEditor(undefined)}
          onConflict={refreshTree}
          onSaved={({ device, locationId }) => {
            setBindingEditor(undefined);
            setTreeLoading(true);
            refreshTree();
            selectNode(
              panelOpen && devices.some((d) => d.key === device.key) ? selected : device.key,
              'sensors',
              pointKey({ device_inst_id: device.deviceId!, location_id: locationId }),
            );
          }}
        />
      )}

      {assignIds.length > 0 && (
        <ModalForm<{ workshop: string }>
          open
          width={480}
          title={`为 ${assignIds.length} 台设备分配车间`}
          modalProps={{ onCancel: () => setAssignIds([]) }}
          onFinish={async ({ workshop }) => {
            try {
              await assignDevices(assignIds, workshop === UNASSIGNED ? null : workshop);
              message.success('设备归属已更新');
              setAssignIds([]);
              reloadDevices();
              return true;
            } catch (error) {
              if (!(error as { businessErrorShown?: boolean }).businessErrorShown)
                message.error(toErrorMessage(error));
              return false;
            }
          }}
        >
          <ProForm.Item
            name="workshop"
            label="目标车间"
            rules={[{ required: true, message: '请选择目标车间' }]}
          >
            <WorkshopSelect
              treeData={[
                ...tree.options,
                { value: UNASSIGNED, title: '取消分配', path: '取消分配' },
              ]}
            />
          </ProForm.Item>
        </ModalForm>
      )}

      <ModalForm<DeviceInstFormValues>
        title={copyMode ? '复制设备实例' : editing ? '编辑设备实例' : '新建设备实例'}
        open={modalOpen}
        modalProps={{
          destroyOnHidden: true,
          onCancel: () => {
            setModalOpen(false);
            setEditing(null);
            setCopyMode(false);
          },
        }}
        submitter={{
          submitButtonProps: { loading: saving },
          searchConfig: { submitText: '保存' },
        }}
        initialValues={
          editing && !copyMode
            ? {
                name: editing.name,
                workshop_id: editing.workshop_id || undefined,
                device_spec_id: editing.device_spec_id,
                code: editing.code,
                purchase_date: editing.purchase_date ? dayjs(editing.purchase_date) : undefined,
                life_span: editing.life_span,
                desc: editing.desc || undefined,
                status: Number(editing.status),
                active: Number(editing.active),
                available: Number(editing.available),
              }
            : editing && copyMode
              ? {
                  name: '',
                  workshop_id: editing.workshop_id || undefined,
                  device_spec_id: editing.device_spec_id,
                  code: editing.code,
                  purchase_date: editing.purchase_date ? dayjs(editing.purchase_date) : undefined,
                  life_span: editing.life_span,
                  desc: editing.desc || undefined,
                  status: Number(editing.status),
                  active: Number(editing.active),
                  available: Number(editing.available),
                }
              : {
                  workshop_id: newWorkshop,
                  life_span: 0,
                  status: 1,
                  active: 1,
                  available: 1,
                }
        }
        onFinish={async (values) => {
          setSaving(true);
          try {
            const payload: DeviceInstPayload = {
              // Omit an unchanged workshop so an edit cannot undo a concurrent assignment.
              workshop_id:
                editing &&
                !copyMode &&
                (editing.workshop_id || null) === (values.workshop_id || null)
                  ? undefined
                  : values.workshop_id || null,
              name: values.name.trim(),
              device_spec_id: values.device_spec_id,
              code: values.code.trim(),
              purchase_date: toApiDate(values.purchase_date),
              life_span: Number(values.life_span ?? 0),
              desc: values.desc?.trim() || null,
              status: Number(values.status ?? 1),
              active: Number(values.active ?? 1),
              available: Number(values.available ?? 1),
            };

            if (editing && !copyMode) {
              await updateDeviceInst(editing.id, payload);
              message.success('更新成功');
            } else {
              await createDeviceInst(payload);
              message.success('创建成功');
            }
            setModalOpen(false);
            setEditing(null);
            setCopyMode(false);
            reloadDevices();
            return true;
          } catch (error) {
            message.error(toErrorMessage(error));
            return false;
          } finally {
            setSaving(false);
          }
        }}
      >
        <ProFormText
          name="code"
          label="编号"
          rules={[
            { required: true, message: '请输入设备编号' },
            { max: 36, message: '设备编号最多36个字符' },
          ]}
        />
        <ProFormText
          name="name"
          label="名称"
          rules={[
            { required: true, message: '请输入设备名称' },
            { max: 128, message: '设备名称最多128个字符' },
          ]}
        />
        <ProForm.Item
          name="device_spec_id"
          label="设备规格"
          rules={[{ required: true, message: '请选择设备规格' }]}
        >
          <EntityPicker<DeviceSpec>
            modalTitle="选择设备规格"
            triggerText="选择规格"
            placeholder="请选择设备规格"
            valueLabel={
              editing?.device_spec
                ? `${editing.device_spec.name} / ${editing.device_spec.model}${
                    editing.device_spec.brand ? ` / ${editing.device_spec.brand}` : ''
                  }`
                : undefined
            }
            fetcher={async (query) => {
              const result = await queryDeviceSpecs(query);
              return {
                items: result.items || result.data,
                total: result.total,
              };
            }}
            columns={specPickerColumns}
            getRecordLabel={(row) => `${row.name} / ${row.model} / ${row.brand}`}
          />
        </ProForm.Item>
        <ProForm.Item name="workshop_id" label="所属车间">
          <WorkshopSelect
            treeData={tree.options}
            disabled={treeFailed || treeLoading}
            placeholder="可选，留空为未分配"
          />
        </ProForm.Item>
        <ProFormDatePicker
          name="purchase_date"
          label="服役日期"
          fieldProps={{ format: 'YYYY-MM-DD' }}
        />
        <ProFormDigit name="life_span" label="可用年限(月)" min={0} fieldProps={{ precision: 0 }} />
        <ProFormSelect
          name="status"
          label="状态"
          options={[
            { label: '启用', value: 1 },
            { label: '停用', value: 0 },
          ]}
          rules={[{ required: true, message: '请选择状态' }]}
        />
        <ProFormText
          name="desc"
          label="描述"
          rules={[{ max: 128, message: '描述最多128个字符' }]}
        />
      </ModalForm>

      <Modal
        title={diagnosingDevice ? `选择诊断测点 · ${diagnosingDevice.name}` : '选择诊断测点'}
        open={diagnoseModalOpen}
        confirmLoading={diagnosing}
        destroyOnHidden
        onCancel={() => {
          setDiagnoseModalOpen(false);
          setDiagnosingDevice(null);
          setSelectedPointIds([]);
        }}
        onOk={async () => {
          if (!diagnosingDevice) return;
          if (!selectedPointIds.length) {
            message.warning('请至少选择一个测点');
            return;
          }
          setDiagnosing(true);
          try {
            await createDeviceDiagnosisTasks(diagnosingDevice.id, {
              location_ids: selectedPointIds,
            });
            message.success('已生成FFT特征采集任务');
            setDiagnoseModalOpen(false);
            setDiagnosingDevice(null);
            setSelectedPointIds([]);
            reloadDevices();
          } catch (error) {
            message.error(toErrorMessage(error));
          } finally {
            setDiagnosing(false);
          }
        }}
      >
        <div style={{ marginBottom: 12 }}>
          <Typography.Text type="secondary">
            该设备包含多个测点，请选择需要下发三轴FFT特征采集任务的测点：
          </Typography.Text>
        </div>
        <Checkbox.Group
          style={{ width: '100%' }}
          value={selectedPointIds}
          onChange={(values) => setSelectedPointIds(values as string[])}
        >
          <Space direction="vertical" style={{ width: '100%' }}>
            {(diagnosingDevice?.sensor_monitorings || [])
              .filter((m) => Boolean(m.sensor?.sn) && Boolean(getPointOptionId(m)))
              .map((monitoring) => {
                const pointId = getPointOptionId(monitoring);
                const locationName = monitoring.location?.name || '未知测点';
                const sn = monitoring.sensor?.sn || '';
                return (
                  <Checkbox key={pointId} value={pointId}>
                    {`${locationName}（传感器：${sn}）`}
                  </Checkbox>
                );
              })}
          </Space>
        </Checkbox.Group>
      </Modal>
    </PageContainer>
  );
};

export default DeviceListPage;
