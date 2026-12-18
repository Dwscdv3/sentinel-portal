import { useEffect, useMemo, useState } from 'react';
import {
  ApartmentOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useActionColumn } from '@/components/RowActions';
import {
  deleteTreeNode,
  getProductionOrganizations,
  type ProductionData,
} from '@/services/deviceTree';
import { levelColors, levels } from '@/utils/productionTree';
import { filterOrganizations, organizationRows, type OrganizationRow } from './organization';
import './index.less';

import OrganizationEditor, { reportError, type Editor } from './OrganizationEditor';

export default function Production() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [focus, setFocus] = useState(params.get('node'));
  const [data, setData] = useState<ProductionData>({ nodes: [], employees: [] });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [unassigned, setUnassigned] = useState(false);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [editor, setEditor] = useState<Editor>();
  const { rows, expandable, people } = useMemo(() => organizationRows(data), [data]);
  const visible = useMemo(
    () => filterOrganizations(rows, keyword, unassigned),
    [rows, keyword, unassigned],
  );
  const expanded = expandable.filter((id) => !collapsed.includes(id));
  const refresh = () => setVersion((v) => v + 1);
  const clearFilters = () => {
    setKeyword('');
    setUnassigned(false);
    setCollapsed([]);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    getProductionOrganizations()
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
  }, [version]);

  useEffect(() => {
    if (focus && !loading) {
      document
        .querySelector('.production-table .org-focused')
        ?.scrollIntoView({ block: 'nearest' });
    }
  }, [focus, loading]);

  const actions = useActionColumn<OrganizationRow>((row) => [
    { label: '编辑', icon: <EditOutlined />, onClick: () => setEditor({ node: row }) },
    ...(row.level < 4
      ? [
          {
            label: `新增${levels[row.level + 1]}`,
            icon: <PlusOutlined />,
            onClick: () => setEditor({ parent: row }),
          },
        ]
      : []),
    {
      label: '查看设备',
      icon: <ToolOutlined />,
      more: row.level < 4,
      onClick: () => navigate(`/device/list?node=${row.id}`),
    },
    {
      label: '成员管理',
      icon: <TeamOutlined />,
      onClick: () => setEditor({ node: row, peopleOnly: true }),
    },
    {
      label: expandable.includes(row.id)
        ? '删除（请先移除下级组织）'
        : row.device_count > 0
          ? '删除（请先移走设备）'
          : '删除',
      icon: <DeleteOutlined />,
      more: true,
      danger: true,
      disabled: expandable.includes(row.id) || row.device_count > 0,
      confirm: `删除“${row.name}”及其人员关联？员工资料会保留。`,
      onClick: async () => {
        try {
          await deleteTreeNode(row.id);
          setFocus(row.parent_id);
          message.success('已删除');
          refresh();
        } catch (error) {
          reportError(error);
        }
      },
    },
  ]);

  const columns: ColumnsType<OrganizationRow> = [
    {
      title: '组织名称',
      dataIndex: 'name',
      width: 280,
      className: 'org-name-cell',
      render: (name, row) => (
        <Link className="org-name" title={row.path} to={`/device/list?node=${row.id}&view=info`}>
          {name}
        </Link>
      ),
    },
    {
      title: '层级',
      dataIndex: 'level',
      width: 92,
      render: (level) => (
        <Tag color={levelColors[level]} bordered={false}>
          {levels[level]}
        </Tag>
      ),
    },
    {
      title: '负责人',
      dataIndex: 'leader_name',
      width: 164,
      render: (name, row) =>
        row.leader_id ? (
          <Tooltip title={people.get(row.leader_id)?.code}>{name}</Tooltip>
        ) : (
          <Typography.Text type="secondary">未设置</Typography.Text>
        ),
    },
    {
      title: '本级成员',
      dataIndex: 'employee_ids',
      width: 112,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => setEditor({ node: row, peopleOnly: true })}>
          {row.employee_ids.length} 人
        </Button>
      ),
    },
    {
      title: '下属设备',
      dataIndex: 'device_count',
      width: 112,
      render: (count, row) => (
        <Link to={`/device/list?node=${row.id}`} title={`查看${row.name}的设备`}>
          <ToolOutlined /> {count} 台
        </Link>
      ),
    },
    actions,
  ];

  return (
    <PageContainer title="生产组织" ghost>
      <Card className="production-table" bordered={false}>
        <div className="org-toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            value={keyword}
            placeholder="搜索组织名称或负责人"
            onChange={(e) => {
              setKeyword(e.target.value);
              setCollapsed([]);
            }}
          />
          <Checkbox
            checked={unassigned}
            onChange={(e) => {
              setUnassigned(e.target.checked);
              setCollapsed([]);
            }}
          >
            仅看未设负责人
          </Checkbox>
          <div className="org-tools">
            <Button
              type="text"
              disabled={!expandable.length}
              onClick={() => setCollapsed(expanded.length ? expandable : [])}
            >
              {expanded.length ? '全部收起' : '全部展开'}
            </Button>
            <Tooltip title="刷新">
              <Button type="text" aria-label="刷新" icon={<ReloadOutlined />} onClick={refresh} />
            </Tooltip>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({})}>
              新增集团
            </Button>
          </div>
        </div>
        {failed && <Alert type="error" message="生产组织加载失败，请刷新重试" showIcon />}
        <Table<OrganizationRow>
          rowKey="id"
          columns={columns}
          dataSource={visible}
          loading={loading}
          scroll={{ x: 940 }}
          pagination={false}
          size="middle"
          rowClassName={(row) => (row.id === focus ? 'org-focused' : '')}
          expandable={{
            indentSize: 20,
            expandedRowKeys: expanded,
            onExpand: (open, row) =>
              setCollapsed((prev) =>
                open ? prev.filter((id) => id !== row.id) : [...prev, row.id],
              ),
          }}
          locale={{
            emptyText:
              failed || loading ? null : data.nodes.length ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的组织">
                  <Button onClick={clearFilters}>清除筛选</Button>
                </Empty>
              ) : (
                <Empty
                  image={<ApartmentOutlined />}
                  description={
                    <div>
                      <strong>从第一个集团开始</strong>
                      <p>按集团、公司、工厂、车间逐级添加，再到设备树分配设备。</p>
                    </div>
                  }
                />
              ),
          }}
        />
      </Card>
      {editor && (
        <OrganizationEditor
          editor={editor}
          employees={data.employees}
          onSaved={(id) => {
            setEditor(undefined);
            if (!editor.node) {
              setKeyword('');
              setUnassigned(false);
              setCollapsed((prev) => prev.filter((key) => key !== editor.parent?.id));
            }
            setFocus(id);
            refresh();
          }}
          onCancel={() => setEditor(undefined)}
        />
      )}
    </PageContainer>
  );
}
