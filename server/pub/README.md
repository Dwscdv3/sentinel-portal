# 设备图片部署

图片保存在私有 MinIO 桶，MySQL 表 `device_inst_image` 只保存归属、对象位置和文件元数据。已有库先备份再升级。使用本次发布的 `pub` 包，显式设置目标库的 `MYSQL_URL`，将下列 `DB_NAME` 替换为实际库名。

```shell
python -m pub.migrate_device_images check --database DB_NAME
python -m pub.migrate_device_images apply --database DB_NAME
python -m pub.migrate_device_images check --database DB_NAME
```

- 检查返回 0 表示已就绪，1 表示缺表，2 表示配置错误、连接失败或结构冲突。仅在缺表时执行 `apply`。脚本不读取版本号，不覆盖同名表，不改动其他业务表。
- 先完成迁移再发布 API 与 Portal。删除设备也会访问图片表。新库按应用现有初始化流程建表即可。
- 默认桶为 `device-images`，可通过 `MINIO_DEVICE_IMAGE_BUCKET` 指定。允许 API 检查桶并读写、删除对象。若未授予建桶权限，请提前创建私有桶。
- 上传接口每次接收一张图片，文件上限 10 MiB。外层代理需留出 multipart 开销，仓库中的 Nginx 对该路径允许 11 MiB。预览链接在一小时内有效，请勿公开分享。
- 回滚应用时保留表和桶。删除图片或设备后，若对象存储不可用，需核对并清理无对应记录的对象。
