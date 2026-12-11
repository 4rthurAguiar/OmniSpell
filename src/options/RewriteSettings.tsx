import { useEffect, useRef, useState } from 'react';
import { REWRITE_PRESETS, migrateRewriteConfig, originPattern, resolveRewriteConfig, rewriteConfigProblem } from '../providers/rewrite/presets';
import { streamRewrite } from '../shared/rewrite-client';
import { getRewriteConfig, saveRewriteConfig } from '../shared/storage';
import type { RewriteConfig, RewritePreset } from '../shared/types';

const TEST_TEXT = 'oi, eu queria saber se voce pode me mandar o relatorio ate amanha.';

/** Validates the form and asks for the provider origin only (on demand, never in the manifest). */
async function prepare(config: RewriteConfig): Promise<string | null> {
  const problem = rewriteConfigProblem(config);
  if (problem) return problem;
  const pattern = originPattern(resolveRewriteConfig(config).url);
  const granted = await chrome.permissions.request({ origins: [pattern] });
  return granted ? null : `Permissão negada para ${pattern}.`;
}

export function RewriteSettings() {
  const [config, setConfig] = useState<RewriteConfig | null>(null);
  const [status, setStatus] = useState('');
  const [testOutput, setTestOutput] = useState('');
  const cancelTest = useRef<(() => void) | null>(null);

  useEffect(() => {
    getRewriteConfig().then((c) => setConfig(migrateRewriteConfig(c)));
    return () => cancelTest.current?.();
  }, []);
  if (!config) return null;

  const preset = REWRITE_PRESETS[config.preset];
  const update = (patch: Partial<RewriteConfig>) => {
    setConfig({ ...config, ...patch });
    setStatus('');
  };
  const choosePreset = (p: RewritePreset) => update({ preset: p, url: '', model: '', apiKey: '' });

  const save = async () => {
    const problem = await prepare(config);
    if (problem) return setStatus(problem);
    await saveRewriteConfig(config);
    setStatus('Salvo.');
  };

  const test = async () => {
    const problem = await prepare(config);
    if (problem) return setStatus(problem);
    cancelTest.current?.();
    setTestOutput('');
    setStatus('Testando…');
    cancelTest.current = streamRewrite(TEST_TEXT, 'formal', {
      onChunk: (d) => setTestOutput((o) => o + d),
      onDone: () => setStatus('Funcionou! O provedor respondeu em streaming.'),
      onError: (m) => setStatus(`Falhou: ${m}`),
    }, config);
  };

  return (
    <section>
      <h2>Reescrita com IA (Provedores Gratuitos)</h2>
      <p className="muted">Usado por “Reformular com IA” e pela aba “Reescrever (IA)” do painel lateral. Só provedores gratuitos; a chave fica salva apenas neste navegador.</p>
      <form className="grid" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label htmlFor="rw-preset">Provedor</label>
        <select id="rw-preset" value={config.preset} onChange={(e) => choosePreset(e.target.value as RewritePreset)}>
          {(Object.keys(REWRITE_PRESETS) as RewritePreset[]).map((p) => (
            <option key={p} value={p}>{REWRITE_PRESETS[p].label}</option>
          ))}
        </select>
        <label htmlFor="rw-url">URL</label>
        <input id="rw-url" type="url" value={config.url} placeholder={preset.url} onChange={(e) => update({ url: e.target.value })} />
        <label htmlFor="rw-model">Modelo</label>
        <input id="rw-model" type="text" value={config.model} placeholder={preset.model} onChange={(e) => update({ model: e.target.value })} />
        <label htmlFor="rw-key">API key{preset.needsKey ? '' : ' (opcional)'}</label>
        <input id="rw-key" type="password" autoComplete="off" value={config.apiKey} placeholder={preset.needsKey ? 'obrigatória' : 'não necessária no Ollama local'} onChange={(e) => update({ apiKey: e.target.value })} />
        <p className="muted span">{preset.help}</p>
        <div className="span buttons">
          <button type="button" onClick={() => void test()}>Testar</button>
          <button type="submit" className="primary">Salvar</button>
        </div>
      </form>
      {status && <p className="muted" role="status">{status}</p>}
      {testOutput && <pre className="test-output">{testOutput}</pre>}
    </section>
  );
}
