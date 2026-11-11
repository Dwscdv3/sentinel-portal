import { useRef } from 'react';
import {
  ActionType,
  PageContainer,
  ProColumns,
  ProTable,
} from '@ant-design/pro-components';
import { message } from 'antd';

import {
  SensorTask,
  listSensorTasks,
} from '@/services/sensorTask';

const toErrorMessage = (error: unknown): string => {
  const e = error as
    | { data?: { detail?: string }; info?: { errorMessage?: string }; message?: string }
    | undefined;
  return e?.data?.detail || e?.info?.errorMessage || e?.message || '请求失败，请稍后重试';
};

const statusValueEnum = {
  0: { text: '待下发', status: 'Default' },
  2: { text: '执行中', status: 'Processing' },
  1: { text: '已完成', status: 'Success' },
  3: { text: '执行失败', status: 'Error' },
};

const taskTypeValueEnum = {
  firmware_upgrade: { text: '固件升级' },
  config_update: { text: '配置更新' },
  status_report: { text: '状态上报' },
  update_binding: { text: '绑定更新' },
  dense_collection: { text: '密集采集' },
  resampling: { text: '振动复采' },
  fft_collection: { text: 'FFT 诊断采集' },
};

const formatActionTaskType = (action: number): string => {
  if (action === 0) return '固件升级';
  if (action === 1) return '配置更新';
  if (action === 2) return '状态上报';
  if (action === 3) return '绑定更新';
  if (action === 53) return '振动复采';
  if (action === 99) return 'FFT 诊断采集';
  if (action >= 11 && action <= 98) return '密集采集';
  return `未知(${action})`;
};

const MonitoringTasksPage = () => {
  const actionRef = useRef<ActionType>();

  const columns: ProColumns<SensorTask>[] = [
    {
      title: '序号',
      valueType: 'indexBorder',
      width: 68,
      hideInSearch: true,
      fixed: 'left',
    },
    {
      title: '任务名称 / 传感器',
      dataIndex: 'keyword',
      hideInTable: true,
      ellipsis: true,
      width: 80,
    },
    {
      title: '任务名称',
      dataIndex: 'name',
      hideInSearch: true,
      ellipsis: true,
      width: 120,
    },
    {
      title: '任务类型',
      dataIndex: 'task_type',
      valueType: 'select',
      width: 110,
      valueEnum: taskTypeValueEnum,
      render: (_, row) => formatActionTaskType(row.action),
    },
    {
      title: 'SN',
      dataIndex: 'sn',
      hideInSearch: true,
      ellipsis: true,
      width: 120,
    },
    {
      title: '创建时间',
      dataIndex: 'create_time',
      valueType: 'dateTime',
      ellipsis: true,
      hideInSearch: true,
      width: 160,
    },
    {
      title: '下发时间',
      dataIndex: 'dispatched_at',
      valueType: 'dateTime',
      hideInSearch: true,
      ellipsis: true,
      width: 160,
      render: (_, row) => row.dispatched_at || '-',
    },
    {
      title: '完成时间',
      dataIndex: 'complete_time',
      valueType: 'dateTime',
      hideInSearch: true,
      ellipsis: true,
      width: 160,
      render: (_, row) => row.complete_time || '-',
    },
    {
      title: '动作',
      dataIndex: 'action',
      width: 60,
      hideInSearch: true,
    },
    {
      title: '次数',
      dataIndex: 'val',
      width: 60,
      hideInSearch: true,
    },
    {
      title: '状态',
      dataIndex: 'status',
      valueType: 'select',
      width: 80,
      valueEnum: statusValueEnum,
    },
    {
      title: '任务说明',
      dataIndex: 'remark',
      hideInSearch: true,
      ellipsis: true,
      render: (_, row) => row.remark || '-',
    },
  ];

  return (
    <PageContainer title="任务列表" subTitle="查看传感器任务的下发与执行状态">
      <ProTable<SensorTask>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        search={{ labelWidth: 'auto' }}
        request={async (params) => {
          try {
            const result = await listSensorTasks({
              current: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              status: params.status === undefined ? undefined : Number(params.status),
              task_type: params.task_type || undefined,
            });
            return { data: result.items, total: result.total, success: true };
          } catch (error) {
            message.error(toErrorMessage(error));
            return { data: [], total: 0, success: false };
          }
        }}
      />
    </PageContainer>
  );
};

export default MonitoringTasksPage;
