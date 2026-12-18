import type { ReactNode } from 'react';
import { MoreOutlined } from '@ant-design/icons';
import { Button, Dropdown, Grid, Modal, Tooltip } from 'antd';
import './index.less';

type Action = {
  label: string;
  icon?: ReactNode;
  onClick: () => void | Promise<void>;
  more?: boolean;
  danger?: boolean;
  confirm?: string;
  disabled?: boolean;
};

function run(action: Action) {
  if (!action.confirm) return action.onClick();
  Modal.confirm({
    title: `确认${action.label}`,
    content: action.confirm,
    okText: action.label,
    okButtonProps: { danger: action.danger },
    cancelText: '取消',
    onOk: () => action.onClick(),
  });
}

function RowActions({ actions, compact }: { actions: Action[]; compact: boolean }) {
  const inline = compact ? [] : actions.filter((action) => !action.more);
  const menu = compact ? actions : actions.filter((action) => action.more);
  return (
    <span className="portal-row-actions">
      {inline.map((action) => (
        <Tooltip key={action.label} title={action.icon ? action.label : undefined}>
          <Button
            type={action.icon ? 'text' : 'link'}
            icon={action.icon}
            aria-label={action.label}
            disabled={action.disabled}
            onClick={() => run(action)}
          >
            {action.icon ? null : action.label}
          </Button>
        </Tooltip>
      ))}
      {!!menu.length && (
        <Dropdown
          trigger={['click']}
          placement="bottomRight"
          menu={{
            items: menu.map((action) => ({
              key: action.label,
              label: action.label,
              icon: action.icon,
              disabled: action.disabled,
              danger: action.danger,
              onClick: () => run(action),
            })),
          }}
        >
          <Button type="text" icon={<MoreOutlined />} aria-label="更多操作" title="更多操作" />
        </Dropdown>
      )}
    </span>
  );
}

export function useActionColumn<T>(getActions: (record: T) => Action[], width = 172) {
  const { xs } = Grid.useBreakpoint();
  return {
    title: '操作',
    key: 'actions',
    valueType: 'option',
    fixed: 'right',
    align: 'center',
    width: xs ? 64 : width,
    render: (_: unknown, record: T) => <RowActions actions={getActions(record)} compact={!!xs} />,
  } as const;
}
