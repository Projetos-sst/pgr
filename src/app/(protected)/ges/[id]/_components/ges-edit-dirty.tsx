"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import { GesForm } from "../../_components/ges-form";

export const GES_DIRTY_HINT = "Salve as alterações do GES para a IA usar o texto novo.";

type GesEditDirty = { dirty: boolean; setDirty: (dirty: boolean) => void };

const GesEditDirtyContext = createContext<GesEditDirty>({
  dirty: false,
  setDirty: () => undefined,
});

export function GesEditDirtyProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  const value = useMemo(() => ({ dirty, setDirty }), [dirty]);
  return (
    <GesEditDirtyContext.Provider value={value}>{children}</GesEditDirtyContext.Provider>
  );
}

export function useGesEditDirty(): GesEditDirty {
  return useContext(GesEditDirtyContext);
}

type GesFormProps = Omit<Parameters<typeof GesForm>[0], "onDirtyChange">;

export function GesFormWithDirty(props: GesFormProps) {
  const { setDirty } = useGesEditDirty();
  return <GesForm {...props} onDirtyChange={setDirty} />;
}
