import { PageSkeleton } from "../_ui/page-skeleton";

/** Esqueleto da rota enquanto o servidor lê (F8 · P10, §6 "Carregamento"). */
export default function DashboardLoading() {
  return <PageSkeleton label="Carregando o painel" variant="detail" />;
}
