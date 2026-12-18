import type { ProductionData, ProductionNode } from '@/services/deviceTree';

export type OrganizationRow = ProductionNode & {
  path: string;
  children?: OrganizationRow[];
};

export function organizationRows({ nodes, employees }: ProductionData) {
  const groups = new Map<string | null, ProductionNode[]>();
  for (const node of nodes) {
    const siblings = groups.get(node.parent_id) || [];
    siblings.push(node);
    groups.set(node.parent_id, siblings);
  }
  const people = new Map(employees.map((person) => [person.id, person]));
  const expandable: string[] = [];
  function build(parent: string | null, path: string): OrganizationRow[] {
    return (groups.get(parent) || []).map((node) => {
      const fullPath = path ? `${path} / ${node.name}` : node.name;
      const children = build(node.id, fullPath);
      if (children.length) expandable.push(node.id);
      return { ...node, path: fullPath, children: children.length ? children : undefined };
    });
  }
  const rows = build(null, '');
  return { rows, expandable, people };
}

export function filterOrganizations(
  rows: OrganizationRow[],
  keyword: string,
  unassignedOnly: boolean,
): OrganizationRow[] {
  const query = keyword.trim().toLowerCase();
  if (!query && !unassignedOnly) return rows;
  return rows.flatMap((row) => {
    const matches =
      (!unassignedOnly || !row.leader_id) &&
      [row.name, row.leader_name].some((value) => value?.toLowerCase().includes(query));
    const children = filterOrganizations(row.children || [], keyword, unassignedOnly);
    if (!matches && !children.length) return [];
    return [{ ...row, children: children.length ? children : undefined }];
  });
}
