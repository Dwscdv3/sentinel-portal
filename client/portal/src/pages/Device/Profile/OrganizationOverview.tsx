import { Link } from 'react-router-dom';
import { Avatar, Empty, Grid, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { ProductionData, ProductionNode } from '@/services/deviceTree';
import { levels } from '@/utils/productionTree';
import { deviceScope, resourceLink, type DeviceTreeModel, type TreeItem } from '../List/tree';

type Props = {
  organization: ProductionNode;
  employees: ProductionData['employees'];
  tree: DeviceTreeModel;
  item: TreeItem;
  inPanel?: boolean;
};

export default function OrganizationOverview({
  organization,
  employees,
  tree,
  item,
  inPanel,
}: Props) {
  const { xs } = Grid.useBreakpoint();
  const workshop = organization.level === 4;
  const next = levels[organization.level + 1];
  const { devices, bindings } = deviceScope(tree, item.key);
  const people = new Map(employees.map((person) => [person.id, person]));
  const members = organization.employee_ids
    .flatMap((id) => {
      const employee = people.get(id);
      return employee ? [employee] : [];
    })
    .sort(
      (a, b) => Number(b.id === organization.leader_id) - Number(a.id === organization.leader_id),
    );
  const rows = (item.children || []).map((child) => {
    const scope = deviceScope(tree, child.key);
    return {
      key: child.key,
      name: child.title,
      href: inPanel
        ? resourceLink(child.key, 'info')
        : child.deviceId
          ? '/device/' + child.deviceId + '/profile'
          : '/org/production/' + child.key,
      secondary: child.deviceId ? child.code : child.node?.leader_name || '未设置',
      devices: scope.devices.length,
      bindings: scope.bindings.length,
      anomalies: scope.bindings.filter((b) => b.anomaly > 0).length,
    };
  });
  const columns: ColumnsType<(typeof rows)[number]> = [
    {
      title: next + '名称',
      dataIndex: 'name',
      ellipsis: true,
      render: (name, row) => (
        <>
          <Link to={row.href} title={name}>
            {name}
          </Link>
          {xs && (
            <div>
              <Typography.Text type="secondary">{row.secondary}</Typography.Text>
            </div>
          )}
        </>
      ),
    },
    {
      title: workshop ? '设备编号' : '负责人',
      dataIndex: 'secondary',
      ellipsis: true,
      responsive: ['sm'],
    },
    {
      title: '设备',
      dataIndex: 'devices',
      width: 76,
      align: 'right',
      hidden: workshop,
      responsive: ['sm'],
      render: (n, row) => <Link to={'/device/list?node=' + row.key}>{n} 台</Link>,
    },
    {
      title: '传感器',
      dataIndex: 'bindings',
      width: xs ? 78 : 96,
      align: 'right',
      render: (n, row) => <Link to={'/device/list?node=' + row.key + '&view=sensors'}>{n} 个</Link>,
    },
    {
      title: '异常测点',
      dataIndex: 'anomalies',
      width: xs ? 90 : 104,
      align: 'right',
      render: (n) => (n ? <Typography.Text type="warning">{n} 个</Typography.Text> : '0 个'),
    },
  ];
  const scopeLink = '/device/list?node=' + item.key;
  const stats = [
    { label: '本级成员', value: members.length, unit: '人' },
    { label: '下属设备', value: devices.length, unit: '台', href: scopeLink },
    { label: '当前传感器', value: bindings.length, unit: '个', href: scopeLink + '&view=sensors' },
    { label: '异常测点', value: bindings.filter((b) => b.anomaly > 0).length, unit: '个' },
  ];
  return (
    <>
      <div className="profile-stats">
        {stats.map(({ label, value, href, unit }) => (
          <div key={label}>
            <div>{label}</div>
            {href ? (
              <Link aria-label={`查看${label} ${value} ${unit}`} to={href}>
                {value}
              </Link>
            ) : (
              <strong>{value}</strong>
            )}
            <span className="profile-unit"> {unit}</span>
          </div>
        ))}
      </div>
      <div className="profile-sections">
        <section>
          <h3>
            {workshop ? '车间设备' : '直属' + next}（{rows.length}{' '}
            {workshop ? '台' : organization.level === 3 ? '个' : '家'}）
          </h3>
          <Table
            size="middle"
            columns={columns}
            dataSource={rows}
            pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={workshop ? '车间暂无设备' : '暂未设置下级' + next}
                />
              ),
            }}
          />
        </section>
        <section>
          <h3>本级成员（{members.length} 人）</h3>
          <Table
            rowKey="id"
            size="middle"
            showHeader={false}
            dataSource={members}
            pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
            locale={{
              emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无本级成员" />,
            }}
            columns={[
              {
                title: '员工',
                render: (_, person) => (
                  <div className="profile-member">
                    <Avatar>{person.name.slice(0, 1)}</Avatar>
                    <div>
                      <div>{person.name}</div>
                      <Typography.Text type="secondary">{person.code}</Typography.Text>
                    </div>
                    {person.id === organization.leader_id && (
                      <Tag color="blue" bordered={false}>
                        负责人
                      </Tag>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </section>
      </div>
    </>
  );
}
