import { useState } from 'react';
import { Form, Input, Modal, Select, message } from 'antd';
import { Link } from 'react-router-dom';
import { createTreeNode, updateTreeNode, type ProductionData } from '@/services/deviceTree';
import { levels } from '@/utils/productionTree';
import type { OrganizationRow } from './organization';
import './index.less';

export type Editor = { parent?: OrganizationRow; node?: OrganizationRow; peopleOnly?: boolean };
type Values = { name?: string; leader_id?: string; employee_ids: string[] };

export function reportError(error: unknown) {
  if (!(error as { businessErrorShown?: boolean })?.businessErrorShown) {
    message.error('操作失败，请稍后重试');
  }
}

type EditorProps = {
  editor: Editor;
  employees: ProductionData['employees'];
  onSaved: (id: string) => void;
  onCancel: () => void;
};
export default function OrganizationEditor({ editor, employees, onSaved, onCancel }: EditorProps) {
  const [saving, setSaving] = useState(false);
  const save = async (values: Values) => {
    const name = values.name?.trim() || '';
    const leader = values.leader_id || null;
    const members = values.employee_ids;
    const node = editor.node;
    const changes = {
      ...(name && name !== node?.name ? { name } : {}),
      ...(leader !== (node?.leader_id || null) ? { leader_id: leader } : {}),
      ...(node && members.join() !== node.employee_ids.join() ? { employee_ids: members } : {}),
    };
    if (node && !Object.keys(changes).length) {
      onCancel();
      return;
    }
    setSaving(true);
    try {
      const saved = node
        ? await updateTreeNode(node.id, changes)
        : await createTreeNode(
            { name, leader_id: leader, employee_ids: members },
            editor.parent?.id,
          );
      onSaved(saved.id);
      message.success('已保存');
    } catch (error) {
      reportError(error);
    } finally {
      setSaving(false);
    }
  };

  const [form] = Form.useForm<Values>();
  const leader = Form.useWatch('leader_id', form);
  const level = editor.node?.level || (editor.parent?.level || 0) + 1;
  const options = employees.map((e) => ({ value: e.id, label: `${e.name} · ${e.code}` }));
  return (
    <Modal
      open
      title={editor.peopleOnly ? '成员管理' : `${editor.node ? '编辑' : '新增'}${levels[level]}`}
      okText="保存"
      cancelText="取消"
      confirmLoading={saving}
      onOk={() => form.submit()}
      onCancel={onCancel}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={save}
        initialValues={{
          name: editor.node?.name,
          leader_id: editor.node?.leader_id || undefined,
          employee_ids: editor.node?.employee_ids || [],
        }}
      >
        {(editor.node || editor.parent) && (
          <p className="org-path">{editor.node?.path || editor.parent?.path}</p>
        )}
        {!editor.peopleOnly && (
          <Form.Item
            name="name"
            label={`${levels[level]}名称`}
            rules={[{ required: true, whitespace: true, message: '请输入名称' }]}
          >
            <Input maxLength={64} autoFocus />
          </Form.Item>
        )}
        {!options.length && (
          <p>
            暂无可选员工，请先到<Link to="/org/employees">员工资料</Link>添加。
          </p>
        )}
        <Form.Item name="leader_id" label="负责人">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="按姓名或工号选择一位负责人"
            options={options}
            onChange={(id) => {
              const ids = form.getFieldValue('employee_ids') || [];
              if (id && !ids.includes(id)) form.setFieldValue('employee_ids', [...ids, id]);
            }}
          />
        </Form.Item>
        <Form.Item
          name="employee_ids"
          label="本级成员"
          extra="负责人自动加入本级成员。更换后，原负责人仍是成员，可手动移除。"
        >
          <Select
            mode="multiple"
            optionFilterProp="label"
            placeholder="按姓名或工号添加成员"
            options={options.map((option) => ({ ...option, disabled: option.value === leader }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
