export const GES_ALREADY_VERSIONED_MESSAGE =
  "Este GES já tem uma versão nova. Continue pela versão nova.";

export type GesLineageMember = {
  id: string;
  lineageId: string | null;
  versionNumber: number;
};

export function gesLineageKey(member: GesLineageMember): string {
  return member.lineageId ?? member.id;
}

function newest(members: readonly GesLineageMember[]): GesLineageMember {
  return members.reduce((best, member) =>
    member.versionNumber > best.versionNumber ? member : best,
  );
}

export function groupByLineage(
  members: readonly GesLineageMember[],
): Map<string, GesLineageMember[]> {
  const groups = new Map<string, GesLineageMember[]>();
  for (const member of members) {
    const key = gesLineageKey(member);
    const group = groups.get(key);
    if (group) group.push(member);
    else groups.set(key, [member]);
  }
  return groups;
}

export function resolveEffectiveGes(
  members: readonly GesLineageMember[],
  issuedGesIds: ReadonlySet<string>,
): Map<string, string> {
  const effective = new Map<string, string>();
  for (const group of groupByLineage(members).values()) {
    const issued = group.filter((member) => issuedGesIds.has(member.id));
    const chosen = newest(issued.length > 0 ? issued : group);
    for (const member of group) effective.set(member.id, chosen.id);
  }
  return effective;
}

export function alignToLineage(
  gesId: string | null,
  lineageKey: string | null,
  targets: readonly { gesId: string; lineageKey: string | null }[],
): string | null {
  if (gesId === null || targets.some((target) => target.gesId === gesId)) return gesId;
  const sameLineage = targets.find(
    (target) => lineageKey !== null && target.lineageKey === lineageKey,
  );
  return sameLineage?.gesId ?? gesId;
}

export function lineageGesIds(
  effective: ReadonlyMap<string, string>,
  gesIds: readonly string[],
): string[] {
  const current = new Set(gesIds.map((id) => effective.get(id) ?? id));
  const members = [...effective]
    .filter(([, currentId]) => current.has(currentId))
    .map(([id]) => id);
  return [...new Set([...gesIds, ...members])];
}
