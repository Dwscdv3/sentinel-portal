import { useState } from 'react';
import { Button, Empty, Input, Table, Tag } from 'antd';
import { SearchOutlined, PlusOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { resourceLink, type TreeItem } from './tree';

export default function IdleSensors({
  items,
  disabled,
  onBind,
}: {
  items: TreeItem[];
  disabled: boolean;
  onBind: (item: TreeItem) => void;
}) {
  const [keyword, setKeyword] = useState('');
  const matches = items.filter((item) =>
    item.title.toLowerCase().includes(keyword.trim().toLowerCase()),
  );
  return (
    <div className="binding-panel idle-sensors">
      {items.length > 1 && (
        <div className="binding-toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            value={keyword}
            placeholder="搜索未分配传感器 SN"
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
      )}
      <Table<TreeItem>
        rowKey="key"
        size="middle"
        scroll={{ x: 410 }}
        dataSource={matches}
        pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={keyword ? '未找到匹配的传感器' : '暂无未分配传感器'}
            />
          ),
        }}
        columns={[
          {
            title: '传感器 SN',
            dataIndex: 'title',
            ellipsis: true,
            render: (sn, row) => (
              <Link title={sn} to={resourceLink(row.key, 'sensors')}>
                {sn}
              </Link>
            ),
          },
          { title: '状态', width: 84, render: () => <Tag>未绑定</Tag> },
          {
            title: '操作',
            width: 172,
            render: (_, row) => (
              <span>
                <Button
                  type="link"
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => onBind(row)}
                  disabled={disabled}
                >
                  绑定到设备
                </Button>{' '}
                <Link to={'/monitoring/sensors/' + encodeURIComponent(row.title) + '/history'}>
                  历史趋势
                </Link>
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}
