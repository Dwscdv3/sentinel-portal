import { useEffect, useState } from 'react';
import {
  DeleteOutlined,
  PictureOutlined,
  ReloadOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Empty,
  Flex,
  Image,
  Popconfirm,
  Skeleton,
  Space,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import type { UploadProps } from 'antd';
import {
  deleteDeviceInstImage,
  listDeviceInstImages,
  uploadDeviceInstImage,
  type DeviceInstImage,
} from '@/services/deviceInst';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_DEVICE = 20;
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ACCEPTED_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

function isAcceptedImage(file: File): boolean {
  if (file.type && ACCEPTED_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  const lower = file.name.toLowerCase();
  return ACCEPTED_EXTS.some((ext) => lower.endsWith(ext));
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toErrorMessage(error: unknown): string {
  const err = error as
    | {
        data?: { detail?: string };
        info?: { errorMessage?: string };
        message?: string;
      }
    | undefined;
  return err?.data?.detail || err?.info?.errorMessage || err?.message || '操作失败，请稍后重试';
}

type DeviceImagesProps = {
  deviceId: string;
  onPreviewChange: (visible: boolean) => void;
};

export default function DeviceImages({ deviceId, onPreviewChange }: DeviceImagesProps) {
  const [images, setImages] = useState<DeviceInstImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    listDeviceInstImages(deviceId)
      .then((items) => {
        if (!active) return;
        setImages(Array.isArray(items) ? items : []);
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
  }, [deviceId, attempt]);

  const uploading = uploadingCount > 0;
  const reachedLimit = images.length >= MAX_IMAGES_PER_DEVICE;

  const busy = loading || uploading || deletingId !== null;
  const beforeUpload: UploadProps['beforeUpload'] = (file, files) => {
    if (files.length > MAX_IMAGES_PER_DEVICE - images.length) {
      if (file.uid === files[0].uid) {
        message.warning('当前设备还可上传 ' + (MAX_IMAGES_PER_DEVICE - images.length) + ' 张图片');
      }
      return Upload.LIST_IGNORE;
    }
    if (!file.size) {
      message.error('不能上传空文件');
      return Upload.LIST_IGNORE;
    }
    if (!isAcceptedImage(file)) {
      message.error(`不支持的文件格式：${file.name}，仅支持 JPG、PNG、WebP 或 GIF`);
      return Upload.LIST_IGNORE;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      message.error(`图片过大：${file.name} 超过 10 MB 限制`);
      return Upload.LIST_IGNORE;
    }
    return true;
  };

  const customRequest: UploadProps['customRequest'] = async (options) => {
    const file = options.file as File;
    setUploadingCount((count) => count + 1);
    try {
      const created = await uploadDeviceInstImage(deviceId, file);
      setImages((prev) =>
        prev.some((item) => item.id === created.id) ? prev : [...prev, created],
      );
      setFailed(false);
      message.success(`已上传：${created.file_name}`);
      options.onSuccess?.(created);
    } catch (error) {
      if (!(error as { businessErrorShown?: boolean })?.businessErrorShown) {
        message.error(toErrorMessage(error));
      }
      options.onError?.(error as Error);
    } finally {
      setUploadingCount((count) => Math.max(0, count - 1));
    }
  };

  const handleDelete = async (item: DeviceInstImage) => {
    setDeletingId(item.id);
    try {
      await deleteDeviceInstImage(deviceId, item.id);
      setImages((prev) => prev.filter((img) => img.id !== item.id));
      message.success('图片已删除');
    } catch (error) {
      if (!(error as { businessErrorShown?: boolean })?.businessErrorShown) {
        message.error(toErrorMessage(error));
      }
    } finally {
      setDeletingId(null);
    }
  };

  const headerTitle = (
    <Space size={8}>
      <PictureOutlined />
      <span>设备图片</span>
      <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
        {`${images.length} / ${MAX_IMAGES_PER_DEVICE}`}
      </Typography.Text>
    </Space>
  );

  const headerExtra = (
    <Space size={6}>
      <Tooltip title="刷新图片">
        <Button
          type="text"
          size="small"
          aria-label="刷新设备图片"
          icon={<ReloadOutlined />}
          disabled={busy}
          loading={loading}
          onClick={() => setAttempt((n) => n + 1)}
        />
      </Tooltip>
      <Upload
        multiple
        accept=".jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif"
        showUploadList={false}
        beforeUpload={beforeUpload}
        customRequest={customRequest}
        disabled={busy || reachedLimit || failed}
      >
        <Button
          type="primary"
          size="small"
          icon={<UploadOutlined />}
          loading={uploading}
          disabled={busy || reachedLimit || failed}
        >
          {uploading ? '上传中...' : '上传图片'}
        </Button>
      </Upload>
    </Space>
  );

  const content = loading && images.length === 0 ? (
    <Skeleton active paragraph={{ rows: 2 }} />
  ) : failed ? (
    <Alert
      type="warning"
      showIcon
      message="设备图片加载失败"
      action={
        <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
          重试
        </Button>
      }
    />
  ) : images.length === 0 ? (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="暂无设备图片，支持 JPG / PNG / WebP / GIF（单张不超过 10 MB）"
    />
  ) : (
    <Image.PreviewGroup preview={{ onVisibleChange: onPreviewChange }}>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(136px, 100%), 1fr))',
        gap: 10,
      }}>
        {images.map((item) => (
          <div key={item.id} style={{ border: '1px solid #e6eaf0', borderRadius: 8, overflow: 'hidden' }}>
            {/* Clip at the frame so Chrome can downsample the full image before cropping. */}
            <div style={{ aspectRatio: '4 / 3', overflow: 'hidden', background: '#f1f5f9' }}>
              <Image
                src={item.url}
                alt={item.file_name}
                loading="lazy"
                width="100%"
                height="100%"
                style={{ objectFit: 'cover', overflow: 'visible', display: 'block' }}
              />
            </div>
            <Flex align="center" gap={6} style={{ padding: '6px 8px' }}>
              <Flex vertical style={{ minWidth: 0, flex: 1 }}>
                <Typography.Text ellipsis={{ tooltip: item.file_name }}>
                  {item.file_name}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {formatFileSize(item.file_size)}
                </Typography.Text>
              </Flex>
              <Popconfirm
                title="确认删除该图片？"
                okText="删除"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleDelete(item)}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  aria-label={`删除图片 ${item.file_name}`}
                  icon={<DeleteOutlined />}
                  disabled={busy}
                  loading={deletingId === item.id}
                />
              </Popconfirm>
            </Flex>
          </div>
        ))}
      </div>
    </Image.PreviewGroup>
  );

  return (
    <section aria-label="设备图片" style={{ borderTop: '1px solid #f0f0f0', paddingTop: 14 }}>
      <Flex align="center" justify="space-between" gap={8} wrap style={{ marginBottom: 8 }}>
        {headerTitle}
        {headerExtra}
      </Flex>
      <Typography.Paragraph type="secondary">
        图片上传和删除立即生效，取消编辑不会撤销。
      </Typography.Paragraph>
      {content}
    </section>
  );
}
