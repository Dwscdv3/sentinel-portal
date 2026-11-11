import { useRef, useState } from 'react';
import {
  ActionType,
  ModalForm,
  PageContainer,
  ProColumns,
  ProFormDigit,
  ProFormInstance,
  ProFormSelect,
  ProFormSwitch,
  ProFormText,
  ProTable,
} from '@ant-design/pro-components';
import { Button, Col, Divider, Popconfirm, Row, Space, Tag, Typography, message } from 'antd';
import {
  BearingModel,
  BearingModelPayload,
  BEARING_TYPE_OPTIONS,
  calculateBearingOrders,
  createBearing,
  deleteBearing,
  getBearingTypeLabel,
  queryBearings,
  updateBearing,
} from '@/services/bearing';
import { OPERATION_COL_WIDTH, renderRefSafeTableOptions } from '@/utils/proTableOptions';

type BearingFormValues = BearingModelPayload;

const GEOMETRY_FIELD_KEYS = [
  'rows',
  'rolling_element_count',
  'rolling_element_diameter_mm',
  'pitch_diameter_mm',
  'contact_angle_deg',
] as const;

const toErrorMessage = (error: unknown): string => {
  const e = error as
    | { data?: { detail?: string }; info?: { errorMessage?: string }; message?: string }
    | undefined;
  return e?.data?.detail || e?.info?.errorMessage || e?.message || '请求失败，请稍后重试';
};

const BearingPage = () => {
  const actionRef = useRef<ActionType>();
  const formRef = useRef<ProFormInstance<BearingFormValues>>();
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BearingModel | null>(null);
  const [manualOrderEdit, setManualOrderEdit] = useState(false);

  const columns: ProColumns<BearingModel>[] = [
    { title: '序号', valueType: 'indexBorder', width: 68, hideInSearch: true, fixed: 'left' },
    {
      title: '轴承类型',
      dataIndex: 'bearing_type',
      width: 140,
      valueType: 'select',
      valueEnum: Object.fromEntries(BEARING_TYPE_OPTIONS.map((option) => [option.value, { text: option.label }])),
      render: (_, row) => getBearingTypeLabel(row.bearing_type),
    },
    { title: '品牌', dataIndex: 'brand', width: 140, sorter: true },
    { title: '型号', dataIndex: 'model', width: 160, sorter: true },
    {
      title: '列数',
      dataIndex: 'rows',
      width: 80,
      hideInSearch: true,
      render: (_, row) => row.rows ?? 1,
    },
    { title: '滚动体总数(Z)', dataIndex: 'rolling_element_count', width: 120, hideInSearch: true },
    { title: '滚动体直径(mm)', dataIndex: 'rolling_element_diameter_mm', width: 140, hideInSearch: true },
    { title: '节圆直径(mm)', dataIndex: 'pitch_diameter_mm', width: 130, hideInSearch: true },
    { title: '接触角(°)', dataIndex: 'contact_angle_deg', width: 100, hideInSearch: true },
    { title: 'BPFO', dataIndex: 'bpfo', width: 100, hideInSearch: true },
    { title: 'BPFI', dataIndex: 'bpfi', width: 100, hideInSearch: true },
    { title: 'BSF', dataIndex: 'bsf', width: 100, hideInSearch: true },
    { title: 'FTF', dataIndex: 'ftf', width: 100, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'active',
      width: 90,
      valueType: 'select',
      valueEnum: {
        true: { text: '启用' },
        false: { text: '停用' },
      },
      render: (_, row) => (row.active ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>),
    },
    { title: '备注', dataIndex: 'description', ellipsis: true, hideInSearch: true, render: (_, row) => row.description || '-' },
    {
      title: '操作',
      valueType: 'option',
      width: OPERATION_COL_WIDTH,
      fixed: 'right',
      align: 'center',
      render: (_, row) => (
        <Space size="middle">
          <a
            onClick={() => {
              setEditing(row);
              setManualOrderEdit(false);
              setModalOpen(true);
            }}
          >
            编辑
          </a>
          <Popconfirm
            title="确认删除该轴承型号吗？"
            onConfirm={async () => {
              try {
                await deleteBearing(row.id);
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
    <PageContainer title="轴承型号">
      <ProTable<BearingModel>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        request={queryBearings}
        scroll={{ x: 'max-content' }}
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20, showSizeChanger: true }}
        optionsRender={renderRefSafeTableOptions}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            onClick={() => {
              setEditing(null);
              setManualOrderEdit(false);
              setModalOpen(true);
            }}
          >
            新建轴承型号
          </Button>,
        ]}
      />

      <ModalForm<BearingFormValues>
        title={editing ? '编辑轴承型号' : '新建轴承型号'}
        formRef={formRef}
        open={modalOpen}
        modalProps={{
          destroyOnHidden: true,
          onCancel: () => {
            setModalOpen(false);
            setEditing(null);
            setManualOrderEdit(false);
          },
        }}
        submitter={{
          submitButtonProps: { loading: saving },
          searchConfig: { submitText: '保存' },
        }}
        initialValues={
          editing
            ? {
                brand: editing.brand,
                model: editing.model,
                bearing_type: editing.bearing_type,
                rows: editing.rows ?? 1,
                rolling_element_count: editing.rolling_element_count,
                rolling_element_diameter_mm: editing.rolling_element_diameter_mm,
                pitch_diameter_mm: editing.pitch_diameter_mm,
                contact_angle_deg: editing.contact_angle_deg,
                bpfo: editing.bpfo,
                bpfi: editing.bpfi,
                bsf: editing.bsf,
                ftf: editing.ftf,
                description: editing.description || undefined,
                active: editing.active,
              }
            : { rows: 1, contact_angle_deg: 0, active: true }
        }
        onValuesChange={(changedValues, allValues) => {
          if (manualOrderEdit) {
            return;
          }
          const hasGeometryChange = GEOMETRY_FIELD_KEYS.some((key) => key in changedValues);
          if (!hasGeometryChange) {
            return;
          }
          const computed = calculateBearingOrders(allValues);
          if (computed) {
            formRef.current?.setFieldsValue(computed);
          } else {
            formRef.current?.setFieldsValue({
              bpfo: undefined,
              bpfi: undefined,
              bsf: undefined,
              ftf: undefined,
            });
          }
        }}
        onFinish={async (values) => {
          if (values.rolling_element_diameter_mm >= values.pitch_diameter_mm) {
            message.error('滚动体直径必须小于节圆直径');
            return false;
          }
          const computed = calculateBearingOrders(values);
          if (!computed) {
            message.error('轴承几何参数无效，无法计算特征频率阶次');
            return false;
          }
          const payload: BearingModelPayload = {
            brand: values.brand.trim(),
            model: values.model.trim(),
            bearing_type: values.bearing_type || null,
            rows: values.rows ?? 1,
            rolling_element_count: values.rolling_element_count,
            rolling_element_diameter_mm: values.rolling_element_diameter_mm,
            pitch_diameter_mm: values.pitch_diameter_mm,
            contact_angle_deg: values.contact_angle_deg,
            bpfo: values.bpfo ?? computed.bpfo,
            bpfi: values.bpfi ?? computed.bpfi,
            bsf: values.bsf ?? computed.bsf,
            ftf: values.ftf ?? computed.ftf,
            description: values.description?.trim() || undefined,
            active: values.active ?? true,
          };
          setSaving(true);
          try {
            if (editing) {
              await updateBearing(editing.id, payload);
            } else {
              await createBearing(payload);
            }
            message.success('保存成功');
            setModalOpen(false);
            setEditing(null);
            setManualOrderEdit(false);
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
        <ProFormSelect name="bearing_type" label="轴承类型" options={BEARING_TYPE_OPTIONS as any} rules={[{ required: true, message: '请选择轴承类型' }]} />
        <ProFormText name="brand" label="品牌" rules={[{ required: true, message: '请输入品牌' }]} />
        <ProFormText name="model" label="型号" rules={[{ required: true, message: '请输入型号' }]} />
        <Row gutter={16}>
          <Col span={12}>
            <ProFormDigit
              name="rows"
              label="列数(rows)"
              min={1}
              max={100}
              fieldProps={{ precision: 0 }}
              extra="单列轴承填 1，双列填 2"
              rules={[{ required: true, message: '请输入轴承列数' }]}
            />
          </Col>
          <Col span={12}>
            <ProFormDigit
              name="rolling_element_count"
              label="滚动体总数(Z)"
              min={3}
              max={1000}
              fieldProps={{ precision: 0 }}
              extra="填写所有列的滚动体总数量（单列数 = 总数 ÷ 列数）"
              rules={[{ required: true, message: '请输入滚动体总数' }]}
            />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={8}>
            <ProFormDigit name="rolling_element_diameter_mm" label="滚动体直径(mm)" min={0.0001} fieldProps={{ precision: 4 }} rules={[{ required: true, message: '请输入滚动体直径' }]} />
          </Col>
          <Col span={8}>
            <ProFormDigit name="pitch_diameter_mm" label="节圆直径(mm)" min={0.0001} fieldProps={{ precision: 4 }} rules={[{ required: true, message: '请输入节圆直径' }]} />
          </Col>
          <Col span={8}>
            <ProFormDigit name="contact_angle_deg" label="接触角(°)" min={0} max={90} fieldProps={{ precision: 4 }} rules={[{ required: true, message: '请输入接触角' }]} />
          </Col>
        </Row>

        <Divider style={{ margin: '8px 0 16px' }} />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <Space size={8}>
            <Typography.Text strong>故障特征阶次 (倍频系数)</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {manualOrderEdit ? '当前为手动编辑模式' : '默认根据几何参数与列数自动计算'}
            </Typography.Text>
          </Space>
          <Button
            size="small"
            type={manualOrderEdit ? 'default' : 'dashed'}
            onClick={() => {
              if (manualOrderEdit) {
                setManualOrderEdit(false);
                const currentValues = formRef.current?.getFieldsValue();
                const computed = currentValues ? calculateBearingOrders(currentValues) : null;
                if (computed) {
                  formRef.current?.setFieldsValue(computed);
                }
              } else {
                setManualOrderEdit(true);
              }
            }}
          >
            {manualOrderEdit ? '恢复自动计算' : '手动修改特征值'}
          </Button>
        </div>
        <Row gutter={16}>
          <Col span={6}>
            <ProFormDigit
              name="bpfo"
              label="BPFO (外圈)"
              min={0.0001}
              disabled={!manualOrderEdit}
              fieldProps={{ precision: 4 }}
              rules={[{ required: true, message: '请填写或计算 BPFO' }]}
            />
          </Col>
          <Col span={6}>
            <ProFormDigit
              name="bpfi"
              label="BPFI (内圈)"
              min={0.0001}
              disabled={!manualOrderEdit}
              fieldProps={{ precision: 4 }}
              rules={[{ required: true, message: '请填写或计算 BPFI' }]}
            />
          </Col>
          <Col span={6}>
            <ProFormDigit
              name="bsf"
              label="BSF (滚动体)"
              min={0.0001}
              disabled={!manualOrderEdit}
              fieldProps={{ precision: 4 }}
              rules={[{ required: true, message: '请填写或计算 BSF' }]}
            />
          </Col>
          <Col span={6}>
            <ProFormDigit
              name="ftf"
              label="FTF (保持架)"
              min={0.0001}
              disabled={!manualOrderEdit}
              fieldProps={{ precision: 4 }}
              rules={[{ required: true, message: '请填写或计算 FTF' }]}
            />
          </Col>
        </Row>

        <ProFormText name="description" label="备注" />
        <ProFormSwitch name="active" label="启用状态" />
      </ModalForm>
    </PageContainer>
  );
};

export default BearingPage;
