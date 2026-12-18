import type { ReactNode } from 'react';
import {
  ApartmentOutlined,
  CopyOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  FileTextOutlined,
  LineChartOutlined,
  PlusOutlined,
  RadarChartOutlined,
  SwapOutlined,
  TeamOutlined,
  ToolOutlined,
  UnorderedListOutlined,
  InfoCircleOutlined,
  ExperimentOutlined,
} from '@ant-design/icons';
import { Modal, message } from 'antd';
import { deleteTreeNode, type TreeBinding } from '@/services/deviceTree';
import { levels } from '@/utils/productionTree';
import { reportError } from '../../Org/Production/OrganizationEditor';
import { confirmUnbind, sensorHistoryUrl } from './SensorView';
import {
  archiveLink,
  ALL,
  UNBOUND,
  type DeviceTreeModel,
  type TreeItem,
  type ResourceTab,
} from './tree';

export type ResourceAction = {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
};

type Commands = {
  tree: DeviceTreeModel;
  select: (key: string, tab: ResourceTab) => void;
  navigate: (path: string) => void;
  showPoint: (binding: TreeBinding) => void;
  bind: (item: TreeItem, binding?: TreeBinding) => void;
  refresh: () => void;
  editOrg: (item: TreeItem, mode: 'edit' | 'members' | 'create') => void;
  create: (workshop?: string) => void;
  device: (id: string, mode: 'edit' | 'copy' | 'diagnose') => void;
  assign: (id: string) => void;
  remove: (id: string) => void;
};

// The first two entries are also available directly on hover.
export function resourceActions(item: TreeItem, commands: Commands): ResourceAction[] {
  const { key, node, binding, deviceId } = item;
  const { tree, select, navigate, refresh, editOrg } = commands;
  const sensors = {
    label: '查看传感器',
    icon: <RadarChartOutlined />,
    onClick: () => select(key, 'sensors'),
  };
  const devices = {
    label: '查看设备',
    icon: <UnorderedListOutlined />,
    onClick: () => select(key, 'devices'),
  };
  const create = {
    label: '新建设备',
    icon: <PlusOutlined />,
    onClick: () => commands.create(node?.id),
  };
  const bind = {
    label: '绑定传感器',
    icon: <PlusOutlined />,
    disabled: !item.count,
    onClick: () => commands.bind(item),
  };
  if (key === UNBOUND || item.idleSensor) {
    const sensor = item.idleSensor;
    return [
      { ...bind, label: '绑定到设备', disabled: !tree.all.count || !tree.idle.length },
      ...(sensor
        ? [
            {
              label: '传感器历史趋势',
              icon: <LineChartOutlined />,
              onClick: () =>
                navigate('/monitoring/sensors/' + encodeURIComponent(sensor.sn) + '/history'),
            },
          ]
        : [sensors]),
    ];
  }
  if (binding)
    return [
      {
        label: '测点趋势',
        icon: <LineChartOutlined />,
        onClick: () => commands.showPoint(binding),
      },
      { label: '更换传感器', icon: <SwapOutlined />, onClick: () => commands.bind(item, binding) },
      {
        label: '传感器历史趋势',
        icon: <FileTextOutlined />,
        onClick: () => navigate(sensorHistoryUrl(binding)),
      },
      {
        label: '查看所属设备',
        icon: <ToolOutlined />,
        onClick: () => select('device:' + binding.device_inst_id, 'info'),
      },
      {
        label: '解绑传感器',
        icon: <DisconnectOutlined />,
        danger: true,
        onClick: () => confirmUnbind(tree, binding, refresh, refresh),
      },
    ];
  if (deviceId)
    return [
      bind,
      {
        label: '编辑设备',
        icon: <EditOutlined />,
        onClick: () => commands.device(deviceId, 'edit'),
      },
      { label: '设备信息', icon: <InfoCircleOutlined />, onClick: () => select(key, 'info') },
      sensors,
      {
        label: '健康档案',
        icon: <FileTextOutlined />,
        onClick: () => navigate(archiveLink(deviceId)),
      },
      {
        label: '诊断',
        icon: <ExperimentOutlined />,
        disabled: !item.sensorCount,
        onClick: () => commands.device(deviceId, 'diagnose'),
      },
      { label: '分配车间', icon: <ApartmentOutlined />, onClick: () => commands.assign(deviceId) },
      {
        label: '复制设备',
        icon: <CopyOutlined />,
        onClick: () => commands.device(deviceId, 'copy'),
      },
      {
        label: '删除设备',
        icon: <DeleteOutlined />,
        danger: true,
        onClick: () =>
          Modal.confirm({
            title: '确认删除设备',
            content: `确认删除设备“${item.title}”？`,
            okText: '删除',
            cancelText: '取消',
            okButtonProps: { danger: true },
            onOk: () => commands.remove(deviceId),
          }),
      },
    ];
  if (node) {
    const hasChildren = !!item.children?.length;
    return [
      node.level === 4
        ? create
        : {
            label: '新增' + levels[node.level + 1],
            icon: <PlusOutlined />,
            onClick: () => editOrg(item, 'create'),
          },
      { label: '成员管理', icon: <TeamOutlined />, onClick: () => editOrg(item, 'members') },
      {
        label: '编辑' + levels[node.level],
        icon: <EditOutlined />,
        onClick: () => editOrg(item, 'edit'),
      },
      { label: '组织信息', icon: <InfoCircleOutlined />, onClick: () => select(key, 'info') },
      devices,
      sensors,
      { ...bind, icon: <RadarChartOutlined /> },
      {
        label: hasChildren
          ? node.level === 4
            ? '删除（请先移走设备）'
            : '删除（请先移除下级组织）'
          : '删除' + levels[node.level],
        disabled: hasChildren,
        icon: <DeleteOutlined />,
        danger: true,
        onClick: () =>
          Modal.confirm({
            title: '确认删除' + levels[node.level],
            content: `删除“${item.title}”及其人员关联？员工资料会保留。`,
            okText: '删除',
            cancelText: '取消',
            okButtonProps: { danger: true },
            onOk: async () => {
              try {
                await deleteTreeNode(key);
                message.success('已删除');
                refresh();
              } catch (error) {
                reportError(error);
              }
            },
          }),
      },
    ];
  }
  return [
    create,
    sensors,
    devices,
    bind,
    ...(key === ALL
      ? [{ label: '新增集团', icon: <ApartmentOutlined />, onClick: () => editOrg(item, 'create') }]
      : []),
  ];
}
