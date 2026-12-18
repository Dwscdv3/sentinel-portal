import {
  lazy,
  Suspense,
  useRef,
  useLayoutEffect,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Alert, Button, Skeleton, Space, Tabs, Tag, Tooltip } from 'antd';
import { CloseOutlined, ExportOutlined, FileTextOutlined, EditOutlined } from '@ant-design/icons';
import { Link, useLocation } from 'react-router-dom';
import { getProductionOrganizations, type ProductionData } from '@/services/deviceTree';
import { queryDeviceInsts, type DeviceInst } from '@/services/deviceInst';
import { levels, levelColors } from '@/utils/productionTree';
import OrganizationOverview from '../Profile/OrganizationOverview';
import DeviceFacts from '../Profile/DeviceFacts';
import {
  UNBOUND,
  archiveLink,
  organizationAncestors,
  resourceLink,
  type DeviceTreeModel,
  type TreeItem,
  type ResourceTab,
} from './tree';
import '../Profile/index.less';

const HealthArchive = lazy(() =>
  import('../HealthArchive').then(({ HealthArchive }) => ({ default: HealthArchive })),
);

function InlineArchive({ deviceId }: { deviceId: string }) {
  const section = useRef<HTMLElement>(null);
  const location = useLocation();
  useLayoutEffect(() => {
    const anchor = section.current;
    const body = anchor?.closest<HTMLElement>('.resource-body');
    if (!anchor || !body) return;
    body.scrollTop =
      location.hash === '#health-archive'
        ? body.scrollTop + anchor.getBoundingClientRect().top - body.getBoundingClientRect().top
        : 0;
  }, [location.key, location.hash]);
  return (
    <section className="resource-archive" aria-label="设备健康档案" ref={section}>
      <Suspense fallback={<Skeleton active />}>
        <HealthArchive deviceId={deviceId} embedded />
      </Suspense>
    </section>
  );
}

type Props = {
  tree: DeviceTreeModel;
  current?: TreeItem;
  point?: TreeItem;
  tab: ResourceTab;
  deviceCount: number;
  sensorCount: number;
  onTab: (tab: ResourceTab) => void;
  onClose: () => void;
  onEdit: (device: DeviceInst) => void;
  onDiagnose: (device: DeviceInst) => void;
  children: ReactNode;
};

function Info({
  tree,
  item,
  onEdit,
  onDiagnose,
}: Pick<Props, 'tree' | 'onEdit' | 'onDiagnose'> & { item: TreeItem }) {
  const [data, setData] = useState<{ device?: DeviceInst; production?: ProductionData }>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    setData(undefined);
    const load = async () => {
      if (item.deviceId) {
        const result = await queryDeviceInsts({ device_id: item.deviceId, pageSize: 1 });
        return { device: result.data.find((device) => device.id === item.deviceId) };
      }
      return { production: await getProductionOrganizations() };
    };
    load()
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [item, attempt]);
  const device = data?.device;
  const org = data?.production?.nodes.find((n) => n.id === item.key);
  if (error || (data && !device && !org))
    return (
      <Alert
        showIcon
        type="warning"
        message="资料暂时不可用"
        action={
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
            重试
          </Button>
        }
      />
    );
  if (!data) return <Skeleton active />;
  return (
    <div className="profile-page resource-info">
      {org && data.production && (
        <>
          <div className="info-tools">
            <span>
              负责人　<strong>{org.leader_name || '未设置'}</strong>
            </span>
            <Link to={'/org/production?node=' + org.id}>管理组织</Link>
          </div>
          <OrganizationOverview
            organization={org}
            employees={data.production.employees}
            tree={tree}
            item={item}
            inPanel
          />
        </>
      )}
      {device && (
        <>
          <div className="info-tools">
            <Space>
              <Tag color={Number(device.status) === 1 ? 'green' : 'default'}>
                {Number(device.status) === 1 ? '启用' : '停用'}
              </Tag>
              {device.code}
            </Space>
            <Space size={6} wrap>
              <Button icon={<EditOutlined />} onClick={() => onEdit(device)}>
                编辑
              </Button>
              <Button disabled={!item.sensorCount} onClick={() => onDiagnose(device)}>
                诊断
              </Button>
              <Link to={archiveLink(device.id)} replace>
                <FileTextOutlined /> 健康档案
              </Link>
            </Space>
          </div>
          <DeviceFacts tree={tree} device={device} item={item} />
          <InlineArchive deviceId={device.id} />
        </>
      )}
    </div>
  );
}

export default function ResourcePanel({
  tree,
  current,
  point,
  tab,
  deviceCount,
  sensorCount,
  onClose,
  onTab,
  onEdit,
  onDiagnose,
  children,
}: Props) {
  const item = point || current;
  const ancestors = item ? organizationAncestors(tree, item) : [];
  const device = point ? tree.items.get('device:' + point.deviceId) : undefined;
  const title = point?.binding?.sn || item?.title || '全部设备';
  const org = current?.node;
  const idle = !!current?.idleSensor || current?.key === UNBOUND;
  const isDevice = !!current?.deviceId;
  const url = item?.deviceId
    ? '/device/' +
      item.deviceId +
      '/profile' +
      (point ? '?point=' + encodeURIComponent(point.key) : '')
    : org
      ? '/org/production/' + org.id
      : undefined;
  const tabs = [
    ...(org || isDevice ? [{ key: 'info', label: isDevice ? '设备信息' : '组织信息' }] : []),
    ...(!isDevice && !idle ? [{ key: 'devices', label: `设备 ${deviceCount} 台` }] : []),
    { key: 'sensors', label: `传感器 ${sensorCount} 个` },
  ];
  return (
    <section aria-label="资源详情" className="resource-panel">
      <div className="resource-header">
        <div className="resource-heading">
          <div className="resource-title">
            <Tag color={point ? 'purple' : org ? levelColors[org.level] : 'blue'} bordered={false}>
              {point || item?.idleSensor
                ? '传感器'
                : org
                  ? levels[org.level]
                  : isDevice
                    ? '设备'
                    : '范围'}
            </Tag>
            <h2 title={title}>{title}</h2>
          </div>
          <Space size={2}>
            {url && (
              <Tooltip title="独立打开">
                <Link
                  className="resource-popout"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="独立打开"
                  to={url}
                >
                  <ExportOutlined />
                </Link>
              </Tooltip>
            )}
            <Tooltip title="关闭详情 (Esc)">
              <Button
                type="text"
                aria-label="关闭详情"
                icon={<CloseOutlined />}
                onClick={onClose}
              />
            </Tooltip>
          </Space>
        </div>
        {item?.idleSensor && (
          <nav aria-label="上级路径" className="resource-parents">
            <Link to={resourceLink(UNBOUND, 'sensors')}>未分配传感器</Link>
          </nav>
        )}
        {(ancestors.length > 0 || item?.deviceId) && (
          <nav aria-label="上级路径" className="resource-parents">
            {ancestors.length ? (
              ancestors.map((n) => (
                <Link key={n.id} to={resourceLink(n.id, 'devices')}>
                  {n.name}
                </Link>
              ))
            ) : (
              <Link to={resourceLink('unassigned', 'devices')}>未分配设备</Link>
            )}
            {device && <Link to={resourceLink(device.key, 'info')}>{device.title}</Link>}
          </nav>
        )}
        {!point && (
          <Tabs
            className="resource-tabs"
            activeKey={tab}
            onChange={(key) => onTab(key as ResourceTab)}
            items={tabs}
          />
        )}
      </div>
      <div key={item?.key + ':' + tab} className="resource-body">
        {tab === 'info' && current ? (
          <Info
            key={current.key}
            tree={tree}
            item={current}
            onEdit={onEdit}
            onDiagnose={onDiagnose}
          />
        ) : (
          children
        )}
      </div>
    </section>
  );
}
