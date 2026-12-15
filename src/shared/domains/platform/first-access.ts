/**
 * Primeiro acesso (F8 · P1, U-08/G-05) derivado só de fatos do Clerk — sem flag
 * persistida nem `localStorage`. O cadastro cria a conta e a sessão juntos, então o
 * login que acompanha o cadastro fica a poucos minutos da criação. Um login posterior
 * (o usuário voltou) passa da janela.
 */
export const FIRST_ACCESS_WINDOW_MS = 10 * 60 * 1000;

export type ClerkAccessFacts = {
  /** `User.createdAt` do Clerk (epoch ms). */
  createdAt: number | null | undefined;
  /** `User.lastSignInAt` do Clerk (epoch ms); nulo antes do primeiro login. */
  lastSignInAt: number | null | undefined;
};

export function isFirstAccess({ createdAt, lastSignInAt }: ClerkAccessFacts): boolean {
  if (createdAt == null) return false;
  if (lastSignInAt == null) return true;
  return lastSignInAt - createdAt <= FIRST_ACCESS_WINDOW_MS;
}
