import { useEffect, useState } from 'react';
import {
  ApartmentOutlined,
  FileTextOutlined,
  ReloadOutlined,
  SettingOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-components';
import { Alert, Breadcrumb, Button, Card, Result, Skeleton, Space, Tag, Tooltip } from 'antd';
import DeviceFacts from './DeviceFacts';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  getDeviceTree,
  getProductionOrganizations,
  type ProductionData,
  type TreeBinding,
} from '@/services/deviceTree';
import { queryDeviceInsts, type DeviceInst } from '@/services/deviceInst';
import { levelColors, levels } from '@/utils/productionTree';
import SensorBindingDialog from '../List/SensorBindingDialog';
import SensorView from '../List/SensorView';
import {
  buildDeviceTree,
  deviceScope,
  organizationAncestors,
  pointKey,
  type DeviceTreeModel,
  type TreeItem,
} from '../List/tree';
import OrganizationOverview from './OrganizationOverview';
import '../List/index.less';
import './index.less';

type ProfileData = {
  tree: DeviceTreeModel;
  device?: DeviceInst;
  production?: ProductionData;
};

async function loadProfile(id: string, isDevice: boolean): Promise<ProfileData> {
  if (isDevice) {
    // The filtered list also includes the device specification and diagnosis task totals.
    const [tree, result] = await Promise.all([
      getDeviceTree(),
      queryDeviceInsts({ device_id: id, pageSize: 1 }),
    ]);
    return { tree: buildDeviceTree(tree), device: result.data.find((row) => row.id === id) };
  }
  const [tree, production] = await Promise.all([getDeviceTree(), getProductionOrganizations()]);
  return { tree: buildDeviceTree(tree), production };
}

function DeviceOverview({
  device,
  tree,
  item,
  loading,
  revision,
  refresh,
}: {
  device: DeviceInst;
  tree: DeviceTreeModel;
  item: TreeItem;
  loading: boolean;
  revision: number;
  refresh: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const [editor, setEditor] = useState<{ binding?: TreeBinding }>();
  const { bindings } = deviceScope(tree, item.key);
  const point = params.get('point');
  const binding = bindings.find((row) => pointKey(row) === point);
  const showList = () => setParams({}, { replace: true });
  return (
    <>
      {!point && <DeviceFacts device={device} tree={tree} item={item} />}
      {point && !binding && !loading && (
        <Alert
          type="info"
          showIcon
          message="该测点当前没有绑定传感器"
          action={<Button onClick={showList}>返回设备资料</Button>}
        />
      )}
      <SensorView
        singleDevice
        tree={tree}
        bindings={bindings}
        binding={binding}
        loading={loading}
        canBind={!loading}
        revision={revision}
        onView={(row) => setParams({ point: pointKey(row) })}
        onBack={showList}
        onEdit={(row) => setEditor({ binding: row })}
        onUnbound={() => {
          showList();
          refresh();
        }}
        onRefresh={refresh}
      />
      {editor && (
        <SensorBindingDialog
          devices={[item]}
          binding={editor.binding}
          onCancel={() => setEditor(undefined)}
          onConflict={refresh}
          onSaved={({ locationId }) => {
            setEditor(undefined);
            refresh();
            setParams(
              { point: pointKey({ device_inst_id: device.id, location_id: locationId }) },
              { replace: !!point },
            );
          }}
        />
      )}
    </>
  );
}

function ProfileContent({ id, isDevice }: { id: string; isDevice: boolean }) {
  const navigate = useNavigate();
  const [data, setData] = useState<ProfileData>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = () => {
    setLoading(true);
    setRevision((v) => v + 1);
  };
  useEffect(() => {
    let active = true;
    loadProfile(id, isDevice)
      .then((result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, isDevice, revision]);

  const key = isDevice ? 'device:' + id : id;
  const item = data?.tree.items.get(key);
  const org = data?.production?.nodes.find((n) => n.id === id);
  const directory = isDevice ? '/device/list' : '/org/production';
  const directoryName = isDevice ? '设备树' : '生产组织';
  if (failed)
    return (
      <Result
        status="error"
        title="信息加载失败"
        extra={
          <Space>
            <Button onClick={refresh} loading={loading}>
              重试
            </Button>
            <Link to={directory}>返回{directoryName}</Link>
          </Space>
        }
      />
    );
  if (!data && loading)
    return (
      <Card>
        <Skeleton active paragraph={{ rows: 6 }} />
      </Card>
    );
  if (!data || !item || (isDevice ? !data.device : !org)) {
    return (
      <Result
        status="404"
        title={isDevice ? '设备不存在或无权查看' : '组织不存在或无权查看'}
        extra={<Link to={directory}>返回{directoryName}</Link>}
      />
    );
  }
  const ancestors = organizationAncestors(data.tree, item);
  const manage = isDevice ? '/device/list?node=' + key : '/org/production?node=' + id;
  return (
    <div className="profile-page">
      <Card bordered={false} className="profile-summary">
        <div className="profile-heading">
          <div className="profile-identity">
            <div className="profile-symbol">
              {isDevice ? <SettingOutlined /> : <ApartmentOutlined />}
            </div>
            <div className="profile-name">
              <div className="profile-title">
                <h2>{item.title}</h2>
                {org && (
                  <Tag bordered={false} color={levelColors[org.level]}>
                    {levels[org.level]}
                  </Tag>
                )}
                {data.device && (
                  <Tag color={Number(data.device.status) === 1 ? 'green' : 'default'}>
                    {Number(data.device.status) === 1 ? '启用' : '停用'}
                  </Tag>
                )}
              </div>
              {data.device ? (
                <span>设备编号　{data.device.code}</span>
              ) : (
                <span>负责人　{org?.leader_name || '未设置'}</span>
              )}
            </div>
          </div>
          <Space size={8} className="profile-tools">
            <Tooltip title="刷新">
              <Button
                type="text"
                aria-label="刷新信息"
                icon={<ReloadOutlined />}
                loading={loading}
                onClick={refresh}
              />
            </Tooltip>
            <Button icon={<UnorderedListOutlined />} onClick={() => navigate(manage)}>
              {isDevice ? '设备树' : '管理组织'}
            </Button>
            {isDevice ? (
              <Button
                type="primary"
                icon={<FileTextOutlined />}
                onClick={() => navigate('/device/' + id + '/health-archive')}
              >
                健康档案
              </Button>
            ) : (
              <Button
                type="primary"
                onClick={() => navigate('/device/list?node=' + id + '&view=sensors')}
              >
                查看传感器
              </Button>
            )}
          </Space>
        </div>
        {(ancestors.length > 0 || isDevice) && (
          <div className="profile-lineage">
            <span>{isDevice ? '所属组织' : '上级组织'}</span>
            {ancestors.length ? (
              <Breadcrumb
                items={ancestors.map((node) => ({
                  title: <Link to={'/org/production/' + node.id}>{node.name}</Link>,
                }))}
              />
            ) : (
              <Link to="/device/list?node=unassigned">未分配设备</Link>
            )}
          </div>
        )}
        {org && data.production && (
          <OrganizationOverview
            organization={org}
            employees={data.production.employees}
            tree={data.tree}
            item={item}
          />
        )}
      </Card>
      {data.device && (
        <DeviceOverview
          device={data.device}
          tree={data.tree}
          item={item}
          loading={loading}
          revision={revision}
          refresh={refresh}
        />
      )}
    </div>
  );
}

export default function Profile() {
  const { nodeId, deviceId } = useParams();
  const id = deviceId || nodeId || '';
  return (
    <PageContainer title={deviceId ? '设备信息' : '组织信息'} ghost>
      <ProfileContent key={(deviceId ? 'device:' : 'org:') + id} id={id} isDevice={!!deviceId} />
    </PageContainer>
  );
}
