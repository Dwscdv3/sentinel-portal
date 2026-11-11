import { request } from '@umijs/max';
import {
  requestAllListItems,
  requestPagedList,
  type PagedResult,
  type SortParams,
} from '@/utils/proTableRequest';

export const BEARING_TYPE_OPTIONS = [
  { label: '深沟球轴承', value: 'DEEP_GROOVE_BALL' },
  { label: '角接触球轴承', value: 'ANGULAR_CONTACT_BALL' },
  { label: '调心球轴承', value: 'SELF_ALIGNING_BALL' },
  { label: '圆柱滚子轴承', value: 'CYLINDRICAL_ROLLER' },
  { label: '圆锥滚子轴承', value: 'TAPERED_ROLLER' },
  { label: '调心滚子轴承', value: 'SPHERICAL_ROLLER' },
  { label: '滚针轴承', value: 'NEEDLE_ROLLER' },
  { label: '推力球轴承', value: 'THRUST_BALL' },
  { label: '推力滚子轴承', value: 'THRUST_ROLLER' },
  { label: '其他', value: 'OTHER' },
] as const;

export type BearingType = (typeof BEARING_TYPE_OPTIONS)[number]['value'];

export const getBearingTypeLabel = (bearingType?: string | null) =>
  BEARING_TYPE_OPTIONS.find((option) => option.value === bearingType)?.label ||
  bearingType ||
  '-';

export type BearingModel = {
  id: string;
  tenant_id: string;
  brand: string;
  model: string;
  bearing_type?: BearingType | null;
  rows: number;
  rolling_element_count: number;
  rolling_element_diameter_mm: number;
  pitch_diameter_mm: number;
  contact_angle_deg: number;
  bpfo: number;
  bpfi: number;
  bsf: number;
  ftf: number;
  description?: string | null;
  active: boolean;
};

export type BearingModelPayload = {
  brand: string;
  model: string;
  bearing_type?: BearingType | null;
  rows: number;
  rolling_element_count: number;
  rolling_element_diameter_mm: number;
  pitch_diameter_mm: number;
  contact_angle_deg: number;
  bpfo?: number;
  bpfi?: number;
  bsf?: number;
  ftf?: number;
  description?: string;
  active: boolean;
};

export type BearingFaultOrders = {
  bpfo: number;
  bpfi: number;
  bsf: number;
  ftf: number;
};

export const calculateBearingOrders = (params: {
  rows?: number | null;
  rolling_element_count?: number | null;
  rolling_element_diameter_mm?: number | null;
  pitch_diameter_mm?: number | null;
  contact_angle_deg?: number | null;
}): BearingFaultOrders | null => {
  const rows = Number(params.rows ?? 1);
  const count = Number(params.rolling_element_count);
  const elementDia = Number(params.rolling_element_diameter_mm);
  const pitchDia = Number(params.pitch_diameter_mm);
  const angleDeg = Number(params.contact_angle_deg ?? 0);

  if (
    !Number.isFinite(rows) ||
    rows < 1 ||
    !Number.isInteger(rows) ||
    !Number.isFinite(count) ||
    count < 3 ||
    !Number.isInteger(count) ||
    !Number.isFinite(elementDia) ||
    elementDia <= 0 ||
    !Number.isFinite(pitchDia) ||
    pitchDia <= elementDia ||
    !Number.isFinite(angleDeg) ||
    angleDeg < 0 ||
    angleDeg > 90
  ) {
    return null;
  }

  const ratioCos = (elementDia / pitchDia) * Math.cos((angleDeg * Math.PI) / 180);
  if (!Number.isFinite(ratioCos) || ratioCos < 0 || ratioCos >= 1) {
    return null;
  }

  const elementsPerRow = count / rows;
  const round4 = (val: number) => Number(val.toFixed(4));
  return {
    bpfo: round4((elementsPerRow / 2) * (1 - ratioCos)),
    bpfi: round4((elementsPerRow / 2) * (1 + ratioCos)),
    bsf: round4((pitchDia / (2 * elementDia)) * (1 - ratioCos * ratioCos)),
    ftf: round4(0.5 * (1 - ratioCos)),
  };
};

export type BearingQueryParams = {
  current?: number;
  pageSize?: number;
  keyword?: string;
  activeOnly?: boolean;
  brand?: string;
  model?: string;
};

export type BearingPagedResult = PagedResult<BearingModel>;

export async function listAllBearings(activeOnly = false) {
  return requestAllListItems<BearingModel>(
    '/api/v1/bearings',
    { active: activeOnly || undefined },
    100,
  );
}

export async function queryBearings(
  params: BearingQueryParams = {},
  sort: SortParams = {},
): Promise<BearingPagedResult> {
  const { activeOnly, ...rest } = params;
  return requestPagedList<BearingModel>('/api/v1/bearings', {
    params: {
      ...rest,
      active: activeOnly,
    },
    sort,
    defaultPageSize: 20,
  });
}

export async function createBearing(payload: BearingModelPayload) {
  return request<BearingModel>('/api/v1/bearings', {
    method: 'POST',
    data: payload,
  });
}

export async function updateBearing(id: string, payload: Partial<BearingModelPayload>) {
  return request<BearingModel>(`/api/v1/bearings/${id}`, {
    method: 'PUT',
    data: payload,
  });
}

export async function deleteBearing(id: string) {
  return request<{ message: string }>(`/api/v1/bearings/${id}`, {
    method: 'DELETE',
  });
}
