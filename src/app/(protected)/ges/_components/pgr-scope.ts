export function scopeCompaniesToPgr<T extends { id: string }>(
  companies: T[],
  pgrCompanyId: string | null,
): T[] {
  if (!pgrCompanyId) return companies;
  return companies.filter((company) => company.id === pgrCompanyId);
}
