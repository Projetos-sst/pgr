import { PageSkeleton } from "../_ui/page-skeleton";

/** Esqueleto da rota enquanto o servidor lê (F8 · P10, §6 "Carregamento"). */
export default function GettingStartedLoading() {
  return <PageSkeleton label="Carregando a Trilha de Sucesso" variant="detail" />;
}
