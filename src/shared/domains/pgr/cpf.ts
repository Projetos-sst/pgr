/** CPF com 11 dígitos e dígitos verificadores corretos (o eSocial recusa CPF inválido). */
export function isValidCpf(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  const dv = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(value[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return dv(9) === Number(value[9]) && dv(10) === Number(value[10]);
}
