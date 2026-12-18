import { Card, Descriptions, Grid } from 'antd';
import dayjs from 'dayjs';
import type { DeviceInst } from '@/services/deviceInst';
import type { DeviceTreeModel, TreeItem } from '../List/tree';

export default function DeviceFacts({
  device,
  tree,
  item,
}: {
  device: DeviceInst;
  tree: DeviceTreeModel;
  item: TreeItem;
}) {
  const { xs, lg } = Grid.useBreakpoint();
  const spec = device.device_spec;
  const tasks = device.diagnosis_task_total || 0;
  const workshop = item.workshopId ? tree.items.get(item.workshopId)?.node : undefined;

  return (
    <Card title="设备资料" className="profile-details" bordered={false}>
      <Descriptions column={xs ? 1 : lg ? 3 : 2} size="small">
        <Descriptions.Item label="设备规格">{spec?.name || '—'}</Descriptions.Item>
        <Descriptions.Item label="型号">{spec?.model || '—'}</Descriptions.Item>
        <Descriptions.Item label="品牌">{spec?.brand || '—'}</Descriptions.Item>
        <Descriptions.Item label="服役日期">
          {device.purchase_date ? dayjs(device.purchase_date).format('YYYY-MM-DD') : '未设置'}
        </Descriptions.Item>
        <Descriptions.Item label="使用年限">
          {device.life_span > 0 ? `${device.life_span} 个月` : '未设置'}
        </Descriptions.Item>
        <Descriptions.Item label="车间负责人">
          {workshop?.leader_name || (workshop ? '未设置' : '未分配车间')}
        </Descriptions.Item>
        <Descriptions.Item label="诊断任务">
          {tasks ? `已完成 ${device.diagnosis_task_completed || 0} / ${tasks}` : '暂无任务'}
        </Descriptions.Item>
        <Descriptions.Item label="描述" span={2}>
          {device.desc || '—'}
        </Descriptions.Item>
      </Descriptions>
    </Card>
  );
}
