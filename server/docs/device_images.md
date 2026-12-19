# 设备图片部署与迁移

## 启动行为

四个后端通过公共数据库管理器初始化。启动时在同一条 MySQL 连接上获取当前库的命名锁，再按实际表结构检查，多个进程可以同时启动。等待锁超过 30 秒或检查失败时，当前进程启动失败。

- 新库和已有库均由 SQLAlchemy 的 `Base.metadata.create_all()` 按依赖顺序创建缺表，包含 `device_inst_image`。无需回填设备数据。首次建表需要相应的 DDL 权限。
- 已存在的图片表会检查必需列、主键、索引、对象名唯一约束及设备级联删除外键。兼容的额外字段和索引保留。遇到冲突时保留原表，核对分支差异并修复后再启动。
- 自动迁移仅处理图片表缺失。MinIO 文件转移、改名和数据转换仍需单独安排。应用回滚时保留图片表及原图。

## 可选的发布前检查

需要预检或运行账号没有建表权限时，可使用本次发布的 `pub` 包单独检查已有业务库。显式设置目标库的 `MYSQL_URL`，将 `DB_NAME` 替换为核对过的库名。

```sh
python -m pub.migrate_device_images check --database DB_NAME
```

返回 0 表示结构兼容，1 表示缺表，2 表示配置、连接或结构异常。仅在缺表时，由有权限的部署账号备份后执行以下命令。手动建表和自动初始化使用同一把锁。

```sh
python -m pub.migrate_device_images apply --database DB_NAME
python -m pub.migrate_device_images check --database DB_NAME
```

## 对象存储与代理

API 复用 `server/.env` 注入的 MinIO 连接。私有桶由 `MINIO_DEVICE_IMAGE_BUCKET` 指定，默认使用 `device-images`。服务账号需要检查桶以及读写、删除对象的权限。没有建桶权限时请预先建桶。预览链接一小时内有效。

更换 MinIO 实例时，保留原桶名和对象路径，切换前暂停写入并同步增量。若同时迁移 MySQL，需保留图片记录及关联的设备和租户 ID。更换默认桶只影响新上传。切换后验证旧图预览与新图上传。删除图片或设备时若存储不可用，需核对并清理残留对象。

每个上传请求接收一张不超过 10 MiB 的图片。前端 Nginx 为该路径允许 11 MiB，外层代理也需留出 multipart 开销。
