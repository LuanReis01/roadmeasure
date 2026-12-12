import { useRefUi } from './refUiStore';

/** Botão permanente no mapa: abre a janela "Registar referência PK". */
export default function RegisterRefButton() {
  const open = useRefUi((s) => s.open);
  if (open) return null;
  return (
    <button
      onClick={() => useRefUi.getState().openRegister()}
      className="absolute bottom-10 right-3 z-20 flex items-center gap-1.5 rounded-full border-2 border-white/80 bg-cyan-700 px-3 py-2 text-sm font-semibold text-white shadow-xl hover:bg-cyan-600"
      title="Registar o PK observado (ex.: na app IPKm) na posição atual"
    >
      <span aria-hidden>◆</span> Registar referência PK
    </button>
  );
}
