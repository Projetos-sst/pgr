import PerfilPage from "@/app/(protected)/profile/page";
import { getProfile } from "@/shared/server/actions/platform/profile";

class MockRedirect extends Error {
  constructor(readonly path: string) {
    super(path);
  }
}

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new MockRedirect(path);
  },
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: null }),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/platform/profile", () => ({
  getProfile: jest.fn(),
  updateProfile: jest.fn(),
}));

describe("Perfil sem a aba Equipe (F8 · P8, G-29)", () => {
  it("o link antigo ?tab=team vai para a tela única /team", async () => {
    await expect(
      PerfilPage({ searchParams: Promise.resolve({ tab: "team" }) }),
    ).rejects.toMatchObject({ path: "/team" });
    expect(getProfile).not.toHaveBeenCalled();
  });
});
