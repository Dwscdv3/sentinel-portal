import { useEffect, useState } from 'react';
import { CheckCircleFilled, SearchOutlined } from '@ant-design/icons';
import {
  Alert,
  Empty,
  Form,
  Input,
  Modal,
  Pagination,
  Radio,
  Select,
  Spin,
  Typography,
  message,
} from 'antd';
import {
  createSensorMonitoring,
  queryAvailableSensors,
  updateSensorMonitoring,
  type AvailableSensor,
} from '@/services/sensorMonitoring';
import { requestAllListItems } from '@/utils/proTableRequest';
import type { Location } from '@/services/location';
import type { TreeBinding } from '@/services/deviceTree';
import type { TreeItem } from './tree';

export const directions = [
  { label: '水平', value: 'horizontal' },
  { label: '垂直', value: 'vertical' },
  { label: '轴向', value: 'axial' },
];

const pageSize = 5;

type Selection = { device: TreeItem; locationId: string };

type Props = {
  devices: TreeItem[];
  binding?: TreeBinding;
  preset?: AvailableSensor;
  moveFrom?: TreeBinding;
  sourcePath?: string;
  onCancel: () => void;
  onSaved: (selection: Selection) => void;
  onConflict: () => void;
};

export default function SensorBindingDialog({
  devices,
  binding,
  preset,
  moveFrom,
  sourcePath,
  onCancel,
  onSaved,
  onConflict,
}: Props) {
  const [deviceId, setDeviceId] = useState(devices.length === 1 ? devices[0].deviceId : undefined);
  const device = devices.find((item) => item.deviceId === deviceId);
  const occupied = new Set(device?.children?.map((point) => point.binding?.location_id));
  const [locationId, setLocationId] = useState(binding?.location_id);
  const [direction, setDirection] = useState(
    binding?.direction || moveFrom?.direction || undefined,
  );
  const [locations, setLocations] = useState<Location[]>([]);
  const [sensor, setSensor] = useState<AvailableSensor | undefined>(preset);
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [choices, setChoices] = useState<{ items: AvailableSensor[]; total: number }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (binding) return;
    let active = true;
    requestAllListItems<Location>('/api/v1/locations', { active_only: true, sort_by: 'name' })
      .then((items) => {
        if (active) setLocations(items);
      })
      .catch(() => {
        if (active) setError('测点加载失败，请重试');
      });
    return () => {
      active = false;
    };
  }, [binding, revision]);

  useEffect(() => {
    let active = true;
    if (preset) return;
    setChoices(undefined);
    const timer = setTimeout(() => {
      queryAvailableSensors({ current: page, pageSize, keyword: keyword.trim() })
        .then((result) => {
          if (active) setChoices(result);
        })
        .catch(() => {
          if (!active) return;
          setChoices({ items: [], total: 0 });
          setError('可用传感器加载失败，请重试');
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [keyword, page, revision]);

  const save = async () => {
    if (!device?.deviceId || !sensor || !locationId || saving) return;
    const payload = {
      device_inst_id: device.deviceId,
      location_id: locationId,
      sensor_id: sensor.id,
      direction: direction || null,
      status: 1,
    };
    setSaving(true);
    try {
      if (moveFrom) await updateSensorMonitoring(moveFrom.id, payload);
      else if (binding) await updateSensorMonitoring(binding.id, payload);
      else await createSensorMonitoring(payload);
      message.success(moveFrom ? '传感器已移动' : binding ? '已更换传感器' : '已绑定传感器');
      onSaved({ device, locationId });
    } catch (err) {
      setError((err as Error)?.message || '保存失败，请核对绑定后重试');
      if (!preset) setSensor(undefined);
      setRevision((v) => v + 1);
      onConflict();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      width={488}
      title={moveFrom ? '移动传感器' : binding ? '更换传感器' : '绑定传感器'}
      okText={moveFrom ? '确认移动' : binding ? '确认更换' : '确认绑定'}
      cancelText="取消"
      okButtonProps={{ disabled: !sensor || !locationId || !device || (!preset && !choices) }}
      confirmLoading={saving}
      onOk={save}
      onCancel={() => {
        if (!saving) onCancel();
      }}
    >
      <Form layout="vertical" className="tree-binding-form" disabled={saving}>
        {preset && (
          <div className="binding-context">
            <strong>传感器 {preset.sn}</strong>
            <div>原位置　{sourcePath || '未分配传感器'}</div>
            {moveFrom && <div>确认移动后，原测点停止接收该传感器的数据，历史记录保留。</div>}
          </div>
        )}
        {devices.length === 1 ? (
          <div className="binding-context">
            {preset && '目标设备　'}
            <strong>{device?.title}</strong> · {device?.code}
            {binding && (
              <div>
                {binding.location_name}　原传感器 {binding.sn}
              </div>
            )}
          </div>
        ) : (
          <Form.Item label="所属设备" required>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="按设备名称或编号查找"
              value={deviceId}
              onChange={(id) => {
                setDeviceId(id);
                setLocationId(undefined);
              }}
              options={devices.map((d) => ({ label: `${d.title} · ${d.code}`, value: d.deviceId }))}
            />
          </Form.Item>
        )}
        {!binding && (
          <Form.Item label="安装测点" required>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择空闲测点"
              value={locationId}
              disabled={!device || saving}
              onChange={setLocationId}
              notFoundContent="没有可选测点"
              options={locations.map((l) => ({
                label: occupied.has(l.id) ? `${l.name}（已绑定）` : l.name,
                value: l.id,
                disabled: occupied.has(l.id),
              }))}
            />
          </Form.Item>
        )}
        <Form.Item label="安装方向">
          <Radio.Group
            optionType="button"
            options={directions}
            value={direction}
            onChange={(event) => setDirection(event.target.value)}
          />
        </Form.Item>
        {!preset && (
          <Form.Item label="空闲传感器" required>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="输入传感器 SN 或尾号"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setPage(1);
                setSensor(undefined);
              }}
            />
            <Spin spinning={!choices}>
              <div className="binding-choices">
                {choices?.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={sensor?.id === item.id}
                    disabled={saving}
                    onClick={() => setSensor(item)}
                  >
                    <span>{item.sn}</span>
                    {sensor?.id === item.id && <CheckCircleFilled />}
                  </button>
                ))}
                {choices?.total === 0 && !error && (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={keyword.trim() ? '没有匹配的空闲传感器' : '当前租户暂无空闲传感器'}
                  />
                )}
              </div>
            </Spin>
            <Pagination
              simple
              hideOnSinglePage
              current={page}
              total={choices?.total}
              pageSize={pageSize}
              onChange={(n) => {
                setPage(n);
                setSensor(undefined);
              }}
            />
          </Form.Item>
        )}
        {binding && (
          <Typography.Text type="secondary">
            原传感器将在确认更换后解除绑定，测点历史记录保留。
          </Typography.Text>
        )}
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              <a
                onClick={() => {
                  setError('');
                  setRevision((v) => v + 1);
                }}
              >
                重试
              </a>
            }
          />
        )}
      </Form>
    </Modal>
  );
}
