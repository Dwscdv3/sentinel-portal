import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowLeftOutlined,
  DisconnectOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Grid,
  Input,
  Modal,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import { useActionColumn } from '@/components/RowActions';
import {
  disableSensorMonitoring,
  listAllSensorMonitorings,
  type SensorMonitoring,
} from '@/services/sensorMonitoring';
import type { TreeBinding } from '@/services/deviceTree';
import { directions } from './SensorBindingDialog';
import { resourceLink, type DeviceTreeModel } from './tree';

const PointTrendCard = lazy(() => import('../HealthArchive/PointTrendCard'));
const directionName = (value?: string | null) =>
  directions.find((d) => d.value === value)?.label || value || '未设置';
const formatTime = (time: string) =>
  dayjs(/[zZ]|[+-]\d\d:\d\d$/.test(time) ? time : time + 'Z').format('YYYY-MM-DD HH:mm');

export function sensorHistoryUrl(binding: TreeBinding) {
  return `/monitoring/sensors/${encodeURIComponent(binding.sn)}/history?location=${encodeURIComponent(binding.location_name)}`;
}

export function confirmUnbind(
  tree: DeviceTreeModel,
  row: TreeBinding,
  onUnbound: () => void,
  onRefresh: () => void,
) {
  Modal.confirm({
    title: '确认解绑传感器？',
    content: (
      <div className="tree-unbind">
        <p>
          {tree.items.get('device:' + row.device_inst_id)?.title} · {row.location_name}
        </p>
        <strong>{row.sn}</strong>
        <p>解绑后此测点将停止接收该传感器的新数据，历史记录保留。</p>
      </div>
    ),
    okText: '确认解绑',
    okButtonProps: { danger: true },
    cancelText: '取消',
    onOk: async () => {
      try {
        await disableSensorMonitoring(row.id);
        message.success('已解除绑定');
        onUnbound();
      } catch (error) {
        if (!(error as { businessErrorShown?: boolean }).businessErrorShown)
          message.error('解绑失败，请刷新后重试');
        onRefresh();
      }
    },
  });
}

function Status({ anomaly }: { anomaly: number }) {
  return (
    <Tag color={anomaly ? 'orange' : 'green'}>
      {['无异常', '振动异常', '温度异常', '振动及温度异常'][anomaly] || '未知'}
    </Tag>
  );
}

function BindingHistory({ binding }: { binding: TreeBinding }) {
  const [items, setItems] = useState<SensorMonitoring[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    listAllSensorMonitorings({
      device_inst_id: binding.device_inst_id,
      location_id: binding.location_id,
      sort_by: 'bound_at',
      sort_order: 'descend',
    })
      .then((data) => {
        if (active) setItems(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [binding.id]);
  if (failed) return <Alert type="error" message="换绑记录加载失败，请刷新后重试" showIcon />;
  return (
    <Table<SensorMonitoring>
      rowKey="id"
      loading={!items}
      dataSource={items}
      size="middle"
      scroll={{ x: 610 }}
      pagination={{ pageSize: 10, hideOnSinglePage: true }}
      columns={[
        { title: '传感器 SN', render: (_, row) => row.sensor?.sn || '—' },
        { title: '安装方向', dataIndex: 'direction', render: directionName },
        { title: '绑定时间', dataIndex: 'bound_at', render: formatTime },
        {
          title: '解绑时间',
          render: (_, row) =>
            row.unbound_at ? (
              formatTime(row.unbound_at)
            ) : row.status === 1 ? (
              <Tag color="blue">当前绑定</Tag>
            ) : (
              '—'
            ),
        },
      ]}
    />
  );
}

type Props = {
  tree: DeviceTreeModel;
  singleDevice?: boolean;
  inPanel?: boolean;
  bindings: TreeBinding[];
  binding?: TreeBinding;
  canBind: boolean;
  loading: boolean;
  revision: number;
  onView: (row: TreeBinding) => void;
  onBack: () => void;
  onEdit: (row?: TreeBinding) => void;
  onUnbound: (row: TreeBinding) => void;
  onRefresh: () => void;
};

export default function SensorView({
  tree,
  singleDevice,
  inPanel,
  bindings,
  binding,
  canBind,
  loading,
  revision,
  onView,
  onBack,
  onEdit,
  onUnbound,
  onRefresh,
}: Props) {
  const [filter, setFilter] = useState('');
  const { xs, xl, xxl } = Grid.useBreakpoint();
  const compact = !singleDevice && xl && !xxl;
  const deviceHref = (id: string) =>
    inPanel ? resourceLink('device:' + id, 'info') : `/device/${id}/profile`;
  const device = (b: TreeBinding) => tree.items.get(`device:${b.device_inst_id}`);
  const matches = bindings.filter((b) =>
    [b.sn, b.location_name, device(b)?.title, device(b)?.code].some((value) =>
      value?.toLowerCase().includes(filter.trim().toLowerCase()),
    ),
  );
  const unbind = (row: TreeBinding) => confirmUnbind(tree, row, () => onUnbound(row), onRefresh);
  const actions = useActionColumn<TreeBinding>(
    (row) => [
      { label: '查看测点', icon: <EyeOutlined />, onClick: () => onView(row) },
      {
        label: '更换传感器',
        icon: <SwapOutlined />,
        disabled: loading || !canBind,
        onClick: () => onEdit(row),
      },
      {
        label: '解绑',
        icon: <DisconnectOutlined />,
        more: true,
        disabled: loading || !canBind,
        danger: true,
        onClick: () => unbind(row),
      },
    ],
    140,
  );
  const columns: ColumnsType<TreeBinding> = [
    {
      title: compact ? '传感器 SN / 绑定时间' : '传感器 SN',
      dataIndex: 'sn',
      width: xs || compact ? 164 : 140,
      ellipsis: true,
      render: (v, row) => (
        <div className="binding-sn">
          <Button type="link" onClick={() => onView(row)} title={v}>
            {v}
          </Button>
          {compact && (
            <Typography.Text type="secondary">{formatTime(row.bound_at)}</Typography.Text>
          )}
          {xs && (
            <Typography.Text type="secondary" ellipsis={{ tooltip: true }}>
              {device(row)?.title} · {row.location_name}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '所属设备',
      hidden: singleDevice,
      responsive: ['sm'],
      width: 116,
      ellipsis: true,
      render: (_, row) => (
        <Tooltip title={tree.paths.get(`device:${row.device_inst_id}`)}>
          <Link to={deviceHref(row.device_inst_id)}>{device(row)?.title}</Link>
        </Tooltip>
      ),
    },
    { title: '测点', dataIndex: 'location_name', width: 84, ellipsis: true, responsive: ['sm'] },
    { title: '测点状态', dataIndex: 'anomaly', width: 128, render: (v) => <Status anomaly={v} /> },
    { title: '方向', dataIndex: 'direction', width: 68, render: directionName },
    { title: '绑定时间', dataIndex: 'bound_at', width: 158, render: formatTime, hidden: compact },
    actions,
  ];
  const refresh = (
    <Tooltip title="刷新">
      <Button type="text" aria-label="刷新传感器" icon={<ReloadOutlined />} onClick={onRefresh} />
    </Tooltip>
  );
  if (binding)
    return (
      <Card className="binding-panel">
        <div className="binding-toolbar">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label="返回列表" onClick={onBack}>
            {!xs && '返回列表'}
          </Button>
          <Space size={4}>
            <Button
              icon={<SwapOutlined />}
              aria-label="更换传感器"
              disabled={loading || !canBind}
              onClick={() => onEdit(binding)}
            >
              {xs ? '更换' : '更换传感器'}
            </Button>
            <Button
              danger
              type="text"
              disabled={loading || !canBind}
              onClick={() => unbind(binding)}
            >
              解绑
            </Button>
            {refresh}
          </Space>
        </div>
        <Space wrap>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {binding.location_name}
          </Typography.Title>
          <Status anomaly={binding.anomaly} />
        </Space>
        <Descriptions size="small" column={xs ? 1 : 2} className="binding-info">
          <Descriptions.Item label="所属设备">
            {singleDevice ? (
              device(binding)?.title
            ) : (
              <Link to={deviceHref(binding.device_inst_id)}>{device(binding)?.title}</Link>
            )}{' '}
            · {device(binding)?.code}
          </Descriptions.Item>
          <Descriptions.Item label="传感器 SN">
            <Typography.Text copyable>{binding.sn}</Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="安装方向">{directionName(binding.direction)}</Descriptions.Item>
          <Descriptions.Item label="本次绑定">{formatTime(binding.bound_at)}</Descriptions.Item>
        </Descriptions>
        <Tabs
          key={binding.id}
          destroyOnHidden
          items={[
            {
              key: 'trend',
              label: '测点趋势',
              children: (
                <Suspense fallback={<Spin />}>
                  <PointTrendCard
                    key={revision}
                    deviceId={binding.device_inst_id}
                    locationId={binding.location_id}
                    locationName={binding.location_name}
                  />
                </Suspense>
              ),
            },
            {
              key: 'history',
              label: '换绑记录',
              children: <BindingHistory key={revision} binding={binding} />,
            },
          ]}
        />
        <Link to={sensorHistoryUrl(binding)}>查看此传感器的历史趋势</Link>
      </Card>
    );

  return (
    <Card className="binding-panel">
      <div className="binding-toolbar">
        {singleDevice ? (
          <Typography.Title level={5} style={{ margin: 0 }}>
            当前传感器（{bindings.length} 个）
          </Typography.Title>
        ) : (
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="在当前范围搜索设备、测点或 SN"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <Space size={4}>
          {refresh}
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canBind || loading}
            onClick={() => onEdit()}
          >
            绑定传感器
          </Button>
        </Space>
      </div>
      <Table<TreeBinding>
        size="middle"
        rowKey="id"
        columns={columns}
        loading={loading}
        dataSource={matches}
        scroll={{ x: xs ? 590 : singleDevice ? 718 : compact ? 700 : 834 }}
        pagination={{ defaultPageSize: 20, showTotal: (n) => `共 ${n} 个传感器` }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                filter
                  ? '没有匹配的传感器'
                  : canBind
                    ? '当前范围内暂无绑定传感器'
                    : '当前范围内暂无设备，请先分配设备'
              }
            />
          ),
        }}
      />
    </Card>
  );
}
