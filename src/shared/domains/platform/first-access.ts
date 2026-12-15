/**
 * Primeira sessão (F8 · P1, U-08/G-05) derivada só de fatos do Clerk — sem flag
 * persistida nem `localStorage`. O cadastro cria a conta e a sessão juntos, então o
 * login que acompanha o cadastro fica a poucos minutos da criação. Um login posterior
 * (o usuário voltou) passa da janela.
 *
 * Comportamento escolhido: vale a PRIMEIRA SESSÃO inteira, não só o primeiro
 * carregamento. Enquanto o usuário não fizer um novo login, `lastSignInAt` não muda e a
 * `/welcome` continua dizendo "Bem-vindo" — o que é verdade: ele ainda não "voltou".
 * Não somamos a condição "Trilha com 0 passos concluídos" porque o progresso da Trilha é
 * da organização inteira: um membro convidado para um escritório já em andamento
 * entraria pela primeira vez lendo "Bem-vindo de volta", e o dono que cadastra a
 * primeira empresa passaria a lê-lo minutos depois, na mesma sessão.
 */
export const FIRST_SESSION_WINDOW_MS = 10 * 60 * 1000;

export type ClerkAccessFacts = {
  /** `User.createdAt` do Clerk (epoch ms). */
  createdAt: number | null | undefined;
  /** `User.lastSignInAt` do Clerk (epoch ms); nulo antes do primeiro login. */
  lastSignInAt: number | null | undefined;
};

export function isFirstSession({ createdAt, lastSignInAt }: ClerkAccessFacts): boolean {
  if (createdAt == null) return false;
  if (lastSignInAt == null) return true;
  return lastSignInAt - createdAt <= FIRST_SESSION_WINDOW_MS;
}
