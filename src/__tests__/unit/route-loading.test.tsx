/**
 * F8 · P10 (§6, "Carregamento"): as rotas pesadas fora da Medicina têm `loading.tsx`
 * com esqueleto; a espera é anunciada por `role="status"` com texto para o leitor
 * de tela, e os blocos são decorativos.
 */
import { render, screen } from "@testing-library/react";

import DashboardLoading from "@/app/(protected)/dashboard/loading";
import EmployeeLoading from "@/app/(protected)/employees/[id]/loading";
import GettingStartedLoading from "@/app/(protected)/getting-started/loading";
import PendingItemsLoading from "@/app/(protected)/pending-items/loading";
import PgrEditorLoading from "@/app/(protected)/pgr/[id]/loading";

it.each([
  ["editor do PGR", PgrEditorLoading, "Carregando o PGR"],
  ["Trilha de Sucesso", GettingStartedLoading, "Carregando a Trilha de Sucesso"],
  ["Pendências", PendingItemsLoading, "Carregando as pendências"],
  ["ficha do funcionário", EmployeeLoading, "Carregando o funcionário"],
  ["painel", DashboardLoading, "Carregando o painel"],
] as const)("%s: esqueleto anuncia a espera", (_name, Loading, label) => {
  const { container } = render(<Loading />);
  expect(screen.getByRole("status")).toHaveTextContent(label);
  const blocks = container.querySelectorAll(".skeleton-block");
  expect(blocks.length).toBeGreaterThan(3);
  blocks.forEach((block) => expect(block).toHaveAttribute("aria-hidden", "true"));
});
