import { useRef, useState } from 'react';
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
import { Button, Checkbox, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';

import DeviceImages from './DeviceImages';
import EntityPicker from '@/components/EntityPicker';
import {
  createDeviceDiagnosisTasks,
  createDeviceInst,
  deleteDeviceInst,
  DeviceInst,
  DeviceInstPayload,
  updateDeviceInst,
} from '@/services/deviceInst';
import { DeviceSpec, queryDeviceSpecs } from '@/services/deviceSpec';
import { OPERATION_COL_WIDTH, renderRefSafeTableOptions } from '@/utils/proTableOptions';
import { requestPagedList } from '@/utils/proTableRequest';

type DeviceInstFormValues = {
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
  const navigate = useNavigate();
  const [modalOpen, setModalOpen] = useState(false);
  const [previewingImage, setPreviewingImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<DeviceInstRecord | null>(null);
  const [copyMode, setCopyMode] = useState(false);
  const [diagnoseModalOpen, setDiagnoseModalOpen] = useState(false);
  const [diagnosingDevice, setDiagnosingDevice] = useState<DeviceInstRecord | null>(null);
  const [selectedPointIds, setSelectedPointIds] = useState<string[]>([]);
  const [diagnosing, setDiagnosing] = useState(false);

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
        actionRef.current?.reload();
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

  const columns: ProColumns<DeviceInstRecord>[] = [
    {
      title: '序号',
      valueType: 'indexBorder',
      width: 68,
      hideInSearch: true,
      fixed: 'left',
    },
    {
      title: '编号',
      dataIndex: 'code',
      width: 180,
      sorter: true,
    },
    {
      title: '名称',
      dataIndex: 'name',
      width: 120,
      ellipsis: true,
      sorter: true,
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
    {
      title: '操作',
      valueType: 'option',
      width: 210,
      fixed: 'right',
      align: 'center',
      render: (_, row) => (
        <Space size="small">
          <a key="diagnose" onClick={() => void handleDiagnoseClick(row)}>
            诊断
          </a>
          <a key="health-archive" onClick={() => navigate(`/device/${row.id}/health-archive`)}>
            档案
          </a>
          <a
            key="edit"
            onClick={() => {
              setEditing(row);
              setCopyMode(false);
              setModalOpen(true);
            }}
          >
            编辑
          </a>
          <a
            key="copy"
            onClick={() => {
              setEditing(row);
              setCopyMode(true);
              setModalOpen(true);
            }}
          >
            复制
          </a>
          <Popconfirm
            key="delete"
            title="确认删除该设备实例吗？"
            onConfirm={async () => {
              try {
                await deleteDeviceInst(row.id);
                message.success('删除成功');
                actionRef.current?.reload();
              } catch (error) {
                message.error(toErrorMessage(error));
              }
            }}
          >
            <a style={{ color: '#ff4d4f' }}>删除</a>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer title="设备列表">
      <ProTable<DeviceInstRecord>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        scroll={{ x: 'max-content' }}
        request={(params, sort) =>
          requestPagedList<DeviceInstRecord>('/api/v1/device-insts', {
            params,
            sort: sort as any,
            defaultPageSize: 20,
          })
        }
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20, showSizeChanger: true }}
        options={{ reload: () => actionRef.current?.reload() }}
        optionsRender={renderRefSafeTableOptions}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            onClick={() => {
              setEditing(null);
              setCopyMode(false);
              setModalOpen(true);
            }}
          >
            新建设备实例
          </Button>,
        ]}
      />

      <ModalForm<DeviceInstFormValues>
        title={copyMode ? '复制设备实例' : editing ? '编辑设备实例' : '新建设备实例'}
        open={modalOpen}
        modalProps={{
          destroyOnHidden: true,
          keyboard: !previewingImage,
          afterClose: () => setPreviewingImage(false),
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
            actionRef.current?.reload();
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
        <ProFormDatePicker
          name="purchase_date"
          label="服役日期"
          fieldProps={{ format: 'YYYY-MM-DD' }}
        />
        <ProFormDigit
          name="life_span"
          label="可用年限(月)"
          min={0}
          fieldProps={{ precision: 0 }}
        />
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
        {editing && !copyMode && (
          <DeviceImages key={editing.id} deviceId={editing.id} onPreviewChange={setPreviewingImage} />
        )}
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
            actionRef.current?.reload();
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
