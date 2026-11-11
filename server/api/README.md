# Device monitoring configuration

`GET /api/v1/sensors/monitoring-config/by-sn/{sn}` returns the current configuration under `data`.
Use it on initial setup and whenever the device needs to check for changes without uploading a report.
An unrecognized SN returns HTTP 404.

The snapshot contains `schema_version` (currently 1), a SHA-256 `revision`, `status`,
`monitoring_id` (the monitoring assignment), `device_id`, `location_id`, `rpm`,
`bearing`, and `rules`. The rules contain `patrol` and `diagnosis` in whole minutes,
and `report` as the configured report batch size. A zero patrol period disables
periodic patrol.

- `ready` supplies a complete assignment and rules from the current frequency template.
- `pending` indicates an assignment with incomplete or invalid configuration.
- `unbound` indicates that the sensor has no current assignment.

A device that supports this protocol can send `monitoring_config_revision` in its
normal `POST /api/v1/sensors/data` payload. Send the revision of the snapshot
currently in use, or JSON null for the initial sync. When that revision differs
from the current one, the response includes the complete snapshot in the top-level
`monitoring_config` field. The task list stays in `data`. Reports using this field
receive configuration through the snapshot. Reports without the field use the
legacy configuration and binding tasks.
