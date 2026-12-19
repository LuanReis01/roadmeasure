/** Secções próprias do diário: equipa, meios, materiais, qualidade, segurança e alterações. */
import type { Save } from './DocEditor';
import { CONFORMITY, EQUIP_LABEL, TEXT_SECTIONS, fmt, parseQty, workedHours, type DocData, type EquipKind, type TextSection } from './model';
import { Field, Section, btn, input } from './ui';

const show = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
const COLORS = ['Branco', 'Amarelo', 'Vermelho', 'Azul', 'Verde', 'Preto'];

type Rows = { equipa: DocData['equipa'][number]; meios: DocData['meios'][number]; materiais: DocData['materiais'][number] };

export default function DiarySections({ data: d, editable, save }: { data: DocData; editable: boolean; save: Save }) {
  const ro = !editable;
  const patch = <K extends keyof Rows>(k: K, id: string, p: Partial<Rows[K]>) => void save((x) => ({ ...x, [k]: (x[k] as Rows[K][]).map((r) => (r.id === id ? { ...r, ...p } : r)) }));
  const push = <K extends keyof Rows>(k: K, row: Rows[K]) => void save((x) => ({ ...x, [k]: [...x[k], row] }));
  const del = (k: keyof Rows, id: string) =>
    editable && (
      <button className="text-xs text-red-300 underline pointer-coarse:min-h-8" onClick={() => void save((x) => ({ ...x, [k]: (x[k] as { id: string }[]).filter((r) => r.id !== id) }))}>
        Retirar
      </button>
    );
  const hours = d.equipa.reduce((a, e) => a + (workedHours(e) ?? 0), 0);
  const last = d.equipa.at(-1);

  return (
    <>
      <Section title="Trabalhadores" info={`${d.equipa.length} pessoa(s) · ${fmt(hours, 0)} h`}>
        {d.equipa.map((e) => (
          <div key={e.id} className="space-y-2 rounded-lg bg-slate-800/50 p-2">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Trabalhador" value={e.nome} disabled={ro} onSave={(nome) => patch('equipa', e.id, { nome })} />
              <Field label="Função" value={e.funcao} disabled={ro} onSave={(funcao) => patch('equipa', e.id, { funcao })} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Entrada" type="time" value={e.entrada} disabled={ro} onSave={(entrada) => patch('equipa', e.id, { entrada })} />
              <Field label="Saída" type="time" value={e.saida} disabled={ro} onSave={(saida) => patch('equipa', e.id, { saida })} />
              <Field label="Pausas (min)" inputMode="numeric" value={String(e.pausaMin)} disabled={ro} onSave={(v) => patch('equipa', e.id, { pausaMin: Math.max(0, Math.round(Number(v.replace(',', '.')) || 0)) })} />
            </div>
            <Field label="Observações" value={e.obs ?? ''} disabled={ro} onSave={(obs) => patch('equipa', e.id, { obs })} />
            <div className="flex justify-between text-xs text-slate-400">
              <span>Total: {workedHours(e) === null ? 'indique a entrada e a saída' : `${fmt(workedHours(e), 0)} h`}</span>
              {del('equipa', e.id)}
            </div>
          </div>
        ))}
        {editable && (
          <div className="flex gap-2">
            <button className={`${btn} flex-1`} onClick={() => push('equipa', { id: crypto.randomUUID(), nome: '', funcao: '', entrada: last?.entrada ?? '', saida: last?.saida ?? '', pausaMin: last?.pausaMin ?? 0 })}>
              + Trabalhador
            </button>
            {d.equipa.length > 1 && d.equipa[0].entrada && (
              <button className={`${btn} flex-1`} onClick={() => void save((x) => ({ ...x, equipa: x.equipa.map((r) => ({ ...r, entrada: x.equipa[0].entrada, saida: x.equipa[0].saida, pausaMin: x.equipa[0].pausaMin })) }))}>
                Mesmo horário para todos
              </button>
            )}
          </div>
        )}
      </Section>

      <Section title="Viaturas e equipamentos" info={d.meios.length || 'nenhum'}>
        {d.meios.map((e) => (
          <div key={e.id} className="space-y-2 rounded-lg bg-slate-800/50 p-2">
            <div className="grid grid-cols-[1fr_5rem] gap-2">
              <Field label={EQUIP_LABEL[e.tipo]} value={e.nome} disabled={ro} onSave={(nome) => patch('meios', e.id, { nome })} placeholder={e.tipo === 'viatura' ? 'Matrícula ou nome' : 'Nome'} />
              <Field label="Horas" inputMode="decimal" value={show(e.horas)} disabled={ro} onSave={(v) => patch('meios', e.id, { horas: parseQty(v) })} />
            </div>
            <Field label="Avarias ou indisponibilidades" value={e.avaria} disabled={ro} onSave={(avaria) => patch('meios', e.id, { avaria })} />
            <Field label="Observações" value={e.obs ?? ''} disabled={ro} onSave={(obs) => patch('meios', e.id, { obs })} />
            {del('meios', e.id)}
          </div>
        ))}
        {editable && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(EQUIP_LABEL) as EquipKind[]).map((t) => (
              <button key={t} className={btn} onClick={() => push('meios', { id: crypto.randomUUID(), tipo: t, nome: '', horas: null, avaria: '' })}>
                + {EQUIP_LABEL[t]}
              </button>
            ))}
          </div>
        )}
      </Section>

      <Section title="Materiais" info={d.materiais.length || 'nenhum'}>
        {d.materiais.map((m) => (
          <div key={m.id} className="space-y-2 rounded-lg bg-slate-800/50 p-2">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Tipo de tinta / material" value={m.tipo} disabled={ro} onSave={(tipo) => patch('materiais', m.id, { tipo })} />
              <Field label="Cor" value={m.cor} disabled={ro} onSave={(cor) => patch('materiais', m.id, { cor })} list={COLORS} />
              <Field label="Lote" value={m.lote} disabled={ro} onSave={(lote) => patch('materiais', m.id, { lote })} />
              <div className="grid grid-cols-[1fr_4.5rem] gap-2">
                <Field label="Quantidade" inputMode="decimal" value={show(m.qtd)} disabled={ro} onSave={(v) => patch('materiais', m.id, { qtd: parseQty(v) })} />
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-400">Un.</span>
                  <select className={input} value={m.unidade} disabled={ro} onChange={(e) => patch('materiais', m.id, { unidade: e.target.value })}>
                    {['kg', 'L', 'un', 'sacos', 'm'].map((u) => <option key={u}>{u}</option>)}
                  </select>
                </label>
              </div>
            </div>
            <Field label="Observações" value={m.obs} disabled={ro} onSave={(obs) => patch('materiais', m.id, { obs })} />
            {del('materiais', m.id)}
          </div>
        ))}
        {editable && (
          <button className={`${btn} w-full`} onClick={() => push('materiais', { id: crypto.randomUUID(), tipo: '', cor: '', lote: '', qtd: null, unidade: 'kg', obs: '' })}>
            + Material
          </button>
        )}
      </Section>

      {(Object.keys(TEXT_SECTIONS) as TextSection[]).map((k) => {
        const s = TEXT_SECTIONS[k];
        const filled = s.fields.filter(([n]) => d.textos[k]?.[n]).length;
        return (
          <Section key={k} title={s.title} info={filled ? `${filled} de ${s.fields.length}` : 'por preencher'}>
            {s.fields.map(([n, label]) => (
              <Field
                key={n}
                area={n !== 'conformidade'}
                list={n === 'conformidade' ? CONFORMITY : undefined}
                label={label}
                value={d.textos[k]?.[n] ?? ''}
                disabled={ro}
                onSave={(v) => void save((x) => ({ ...x, textos: { ...x.textos, [k]: { ...x.textos[k], [n]: v } } }))}
              />
            ))}
          </Section>
        );
      })}
    </>
  );
}
