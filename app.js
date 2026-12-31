// Conferência de Entrada — UI. Vanilla ES modules, no build.
import { api, DEMO, norm, statusItem } from './data.js?v=41';
import { cstEntrada, chaveValida, lerChave, soDigitos, parseNFe } from './nfe.js?v=6';
import { startScanner, feedback, lerFoto } from './scanner.js?v=3';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const fq = (n) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const fdata = (s) => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? s : d.toLocaleDateString('pt-BR'); };

const fdia = (d) => String(d).split('-').reverse().join('/'); // date only: new Date() would show the day before

const S = { tela: 'fila', aba: 'deposito', filtro: 'todos', notas: null, nota: null, sheet: null, leitor: null, leitorModo: 'produto', leitorItemId: null, leitorOcupado: false, foraSeguidos: 0 };
const recentesKey = () => api.usuarioId() ? 'conf-notas-abertas-' + api.usuarioId() : null;
function lerRecentes() {
  try { const key = recentesKey(); if (!key) return []; const ids = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(ids) ? ids.slice(0, 20) : []; }
  catch { return []; }
}
function guardarRecente(id) {
  if (S.escritorio || S.xml || !id || !recentesKey()) return;
  localStorage.setItem(recentesKey(), JSON.stringify([id, ...lerRecentes().filter((v) => v !== id)].slice(0, 20)));
}
const VINC = { vinculado: 'Vinculado', pendente: 'Sem vínculo', novo: 'Produto novo' };
const qtdTxt = (i) => { const d = Number(i.qtd_conferida) - Number(i.qtd_xml); const st = statusItem(i).qtd; return st === 'ok' ? 'Conferido' : st === 'zero' ? 'Não conferido' : st === 'falta' ? 'Falta ' + fq(-d) : 'Sobra ' + fq(d); };

/* ---------- toast ---------- */
let toastT = 0;
function toast(msg, tipo = 'ok') {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + tipo; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, tipo === 'erro' ? 5000 : 2600);
}
async function tentar(fn) { try { return await fn(); } catch (e) { console.error(e); toast(e.message || String(e), 'erro'); return undefined; } }

/* ---------- routing ---------- */
async function rota() {
  pararLeitor(); fecharSheet();
  if (!DEMO && !api.logado()) { abrirTrava(); return telaLogin(); }
  conferirTrava();
  // send-only login (owner's mother): paste/attach XML and see the notes sent, nothing else
  S.xml = (await tentar(() => api.ehXml())) === true;
  if (S.xml) { S.acesso = true; S.escritorio = false; location.hash = ''; S.tela = 'fila'; S.nota = null; $('#rodape').hidden = true; $('#voltar').hidden = true; S.enviadas = (await tentar(() => api.listarEnviadas())) || []; return render(); }
  if (S.acesso !== true) {
    S.acesso = await tentar(() => api.temAcesso());
    if (S.acesso !== true) {
      $('#voltar').hidden = true; $('#rodape').hidden = true;
      $('#main').innerHTML = '<div class="login"><h2>Sem acesso</h2><p>Este login não está liberado para a Conferência de Entrada. Peça a liberação ao Joabe.</p><button type="button" class="btn grande" data-act="sair">Entrar com outro login</button></div>';
      return;
    }
  }
  S.escritorio = (await tentar(() => api.ehEscritorio())) === true;
  S.aba = S.escritorio ? 'escritorio' : 'deposito';
  const m = location.hash.match(/^#nota=(.+)$/);
  if (m) {
    S.tela = 'nota'; S.nota = null; S.foraSeguidos = 0; render();
    S.nota = await tentar(() => api.carregarNota(decodeURIComponent(m[1])));
    if (!S.nota) { location.hash = ''; return; }
    guardarRecente(S.nota.id);
  } else if (location.hash === '#repetidos' && S.escritorio) {
    S.tela = 'repetidos'; S.nota = null; S.repetidos = null; render();
    return carregarRepetidos();
  } else if (location.hash === '#vencendo' && S.escritorio) {
    S.tela = 'vencendo'; S.nota = null; S.vencendo = null; render();
    return carregarVencendo();
  } else {
    S.tela = 'fila'; S.nota = null; S.notas = null; render();
    S.notas = (await tentar(() => api.listarNotas())) || [];
  }
  render(); carregarGrupos(); carregarValidades();
  if (S.tela === 'fila' && S.escritorio) { carregarRepetidos(); carregarChegando(); carregarVencendo(); }
  if (S.tela === 'fila' && S.lerNotaDepois) { S.lerNotaDepois = false; abrirLeitor('nota'); }
}
async function recarregarNota() { if (S.nota) { const n = await tentar(() => api.carregarNota(S.nota.id)); if (n) { n.grupos = S.nota.grupos; n.validades = S.nota.validades; S.nota = n; } render(); carregarGrupos(); carregarValidades(); } }
// office only; loaded after the note so the depot screen never waits for it
async function carregarGrupos() {
  const n = S.nota;
  if (!n || !S.escritorio || S.aba !== 'escritorio') return;
  const [linhas, regras] = await Promise.all([tentar(() => api.gruposDaNota(n.id)), tentar(() => api.regrasFiscais())]);
  if (regras) S.regras = new Map(regras.map((r) => [r.ncm, r]));
  if (linhas && S.nota === n) n.grupos = new Map(linhas.map((l) => [l.item_id, l]));
  if (S.nota === n) render();
}

// office only; the queue never waits for it. undefined = failed to load
async function carregarRepetidos() {
  S.repetidos = await tentar(() => api.listarRepetidos());
  if (S.tela === 'fila' || S.tela === 'repetidos') render();
}

// loaded after the note: counting never waits for it
async function carregarValidades() {
  const n = S.nota; if (!n) return;
  const vs = await tentar(() => api.validadesDaNota(n.id));
  if (!vs || S.nota !== n) return;
  const novo = new Map(vs.map((v) => [v.item_id, v]));
  const igual = n.validades && JSON.stringify([...novo]) === JSON.stringify([...n.validades]);
  n.validades = novo; if (!igual) render();
}
async function carregarVencendo() {
  S.vencendo = await tentar(() => api.listarVencendo());
  if (S.tela === 'fila' || S.tela === 'vencendo') render();
}

// XMLs HighSoft already downloaded, not opened yet (robo_xml_highsoft)
async function carregarChegando() {
  S.chegando = await tentar(() => api.listarChegando());
  if (S.tela === 'fila') render();
}

/* ---------- render ---------- */
function render() {
  if (S.xml) { $('#titulo').textContent = 'Enviar XML da nota'; $('#sub').textContent = 'Só envio de notas'; $('#rodape').hidden = true; $('#voltar').hidden = true; $('#main').innerHTML = htmlEnviar(); return; }
  $('#voltar').hidden = S.tela === 'fila';
  $('#titulo').textContent = S.tela === 'nota' && S.nota ? (S.nota.fornecedor || 'Nota') : S.tela === 'repetidos' ? 'Códigos repetidos' : S.tela === 'vencendo' ? 'Produtos vencendo' : 'Conferência de Entrada';
  $('#sub').textContent = S.tela === 'nota' && S.nota ? 'NF ' + S.nota.numero + (S.nota.serie ? ' · série ' + S.nota.serie : '') + ' · ' + fdata(S.nota.emitida_em) : S.tela === 'repetidos' ? 'Mesmo código de barras em mais de um produto' : S.tela === 'vencendo' ? 'Para vender antes de perder' : (S.escritorio ? 'Notas a receber' : 'Receber mercadoria');
  $('#rodape').hidden = true;
  const main = $('#main');
  const anchor = S.preserveItemId && document.getElementById('item-' + S.preserveItemId);
  const oldTop = anchor ? anchor.getBoundingClientRect().top : null;
  if (S.tela === 'fila') main.innerHTML = htmlFila();
  else if (S.tela === 'repetidos') main.innerHTML = htmlRepetidos();
  else if (S.tela === 'vencendo') main.innerHTML = htmlVencendo();
  else if (!S.nota) main.innerHTML = '<p class="vazio">Carregando…</p>';
  else main.innerHTML = htmlCabecalhoNota() + (S.aba === 'deposito' ? htmlDeposito() : htmlEscritorio());
  if (oldTop !== null) { const next = document.getElementById('item-' + S.preserveItemId); if (next) window.scrollBy(0, next.getBoundingClientRect().top - oldTop); }
  S.preserveItemId = null;
}

function htmlEnviar() {
  const ok = S.enviada ? `<div class="enviada">✔ Nota enviada: <b>NF ${esc(S.enviada.numero)}</b> · ${esc(S.enviada.fornecedor)}</div>` : '';
  const lista = (S.enviadas || []).map((n) => `<li><b>NF ${esc(n.numero)}</b> · ${esc(n.fornecedor || n.cnpj_fornecedor)}<br><span class="meta">${esc(fdata(n.emitida_em))} · enviada ${esc(fdata(n.criado_em))}</span></li>`).join('');
  return `${ok}<section class="acoes">
    <button type="button" class="btn grande primario" data-act="colar">📋 Colar XML da nota</button>
    <label class="btn grande">📄 Anexar arquivo .xml<input type="file" id="arquivo" accept=".xml,text/xml,application/xml" hidden></label>
  </section><h3>Notas enviadas</h3>${lista ? `<ul class="enviadas">${lista}</ul>` : '<p class="vazio">Nenhuma nota enviada ainda.</p>'}`;
}
// Depot opens a note only by its access key (DANFE barcode), never from a list: with 5-6 notes loaded it can't pick the wrong one.
const BOTAO_RELATO = '<button type="button" class="btn grande" data-act="report-open">Relatar problema ou melhoria</button>';
function htmlReceber() {
  return `<section class="receber">
    <h2>Chegou mercadoria?</h2>
    <p>Leia o código de barras grande da nota (DANFE), o que fica embaixo de <b>CHAVE DE ACESSO</b>.</p>
    <button type="button" class="btn grande scan" data-act="ler-nota">📷 Ler código da nota</button>
    <button type="button" class="btn grande" data-act="digitar-nota">O código não lê? Digitar número da nota</button>
  </section>`;
}
const notaCard = (n) => {
  const vOk = n.vinculados === n.total_itens, cOk = n.conferidos === n.total_itens;
  return `<button type="button" class="nota-card" data-act="abrir" data-id="${esc(n.id)}">
      <span class="nc-forn">${esc(n.fornecedor || n.cnpj_fornecedor)}</span>
      <span class="nc-nf">NF ${esc(n.numero)} · ${esc(fdata(n.emitida_em))} · ${n.volumes != null ? esc(fq(n.volumes)) + ' volume(s) · ' : ''}${n.status === 'conferida' ? '<b class="c-conferida">✔ conferida</b>' : n.status === 'pendente' ? 'aguardando conferência' : esc(n.status)}</span>
      <span class="badges"><span class="badge ${vOk ? 'b-ok' : 'b-pend'}">${n.vinculados}/${n.total_itens} vinculados</span><span class="badge ${cOk ? 'b-ok' : 'b-neutro'}">${n.conferidos}/${n.total_itens} conferidos</span></span>
    </button>`;
};
const GRUPOS_FILA = [['conferindo', 'Em conferência'], ['conferida', 'Conferidas, falta lançar no HighSoft'], ['pendente', 'Aguardando conferência']];
function htmlFila() {
  if (!S.escritorio) {
    const notas = new Map((S.notas || []).map((n) => [n.id, n]));
    const recentes = lerRecentes().map((id) => notas.get(id)).filter(Boolean);
    return htmlReceber() + BOTAO_RELATO + '<h2 class="secao">Notas já abertas neste aparelho</h2>' +
      (!S.notas ? '<p class="vazio">Carregando…</p>' : recentes.length ? recentes.map(notaCard).join('') : '<p class="vazio">Nenhuma nota aberta ainda.</p>');
  }
  const colar = `<section class="acoes">
    <button type="button" class="btn grande ${S.escritorio ? 'primario' : ''}" data-act="colar">📋 Colar XML da nota</button>
    <label class="btn grande">📄 Abrir arquivo .xml<input type="file" id="arquivo" accept=".xml,text/xml,application/xml" hidden></label>
    <label class="btn grande">📷 Notinha sem XML<input type="file" id="notinha" accept="image/*" capture="environment" hidden></label>
  </section>`;
  const topo = (S.importada ? `<div class="enviada" role="status">✔ NF ${esc(S.importada.numero)} · ${esc(S.importada.fornecedor)} importada com sucesso.</div>` : '') + colar + htmlChegando() + botaoVencendo() + botaoRepetidos() + BOTAO_RELATO;
  if (!S.notas) return topo + '<p class="vazio">Carregando…</p>';
  if (!S.notas.length) return topo + '<p class="vazio">Nenhuma nota pendente. Cole o XML assim que a nota aparecer no HighSoft.</p>';
  return topo + GRUPOS_FILA.map(([st, nome]) => {
    const ns = S.notas.filter((n) => n.status === st);
    return ns.length ? `<h2 class="secao">${nome} (${ns.length})</h2>` + ns.map(notaCard).join('') : '';
  }).join('');
}

function htmlChegando() {
  const ns = S.chegando;
  if (!ns || !ns.length) return '';
  const ultima = ns.reduce((m, n) => (n.criado_em > m ? n.criado_em : m), '');
  return `<details class="rep-cad chegando"><summary>Chegando pelo HighSoft (${ns.length})</summary>
    <p class="meta">Notas que o HighSoft já baixou. Toque em uma para trazer para a conferência. Última recebida: ${esc(new Date(ultima).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}.</p>
    <label>Procurar<input id="chegando-q" autocomplete="off" placeholder="Fornecedor ou número da nota"></label>
    ${ns.map((n) => `<button type="button" class="nota-card" data-act="abrir-chegando" data-chave="${esc(n.chave_nfe)}" data-busca="${esc(norm([n.fornecedor, n.numero, n.cnpj_fornecedor].join(' ')))}"><span class="nc-forn">${esc(n.fornecedor || n.cnpj_fornecedor)}</span><span class="nc-nf">NF ${esc(n.numero)} · ${esc(fdata(n.emitida_em))}</span></button>`).join('')}
  </details>`;
}

/* ---------- repeated barcodes (office) ---------- */
const repBipados = () => (S.repetidos || []).filter((c) => c.status === 'aberto' && c.nota_numero);
const repHighsoft = () => (S.repetidos || []).filter((c) => c.status === 'highsoft');
function botaoRepetidos() {
  const n = repBipados().length + repHighsoft().length;
  return `<button type="button" class="btn grande ${n ? 'aviso' : ''}" data-act="repetidos">Códigos repetidos${n ? ` (${n})` : ''}</button>`;
}
const btCodigo = (c) => `<button type="button" class="copiar" data-act="copiar" data-cod="${esc(c)}" aria-label="Copiar código ${esc(c)}">${esc(c)} <span aria-hidden="true">⧉</span></button>`;
const repCab = (c) => `<p class="meta">Código de barras <b class="ean">${esc(c.ean)}</b>${c.nota_numero ? ` · bipado na NF ${esc(c.nota_numero)} · ${esc(c.fornecedor || '')}` : ''}</p>`;
function htmlRepetido(c) {
  const ativos = c.produtos.filter((p) => p.ativo);
  return `<article class="repetido">${repCab(c)}
    <div class="rep-prods">${ativos.map((p) => `<div class="rep-prod">${btCodigo(p.codigo_interno)}<b>${esc(p.descricao)}</b><small>${esc([p.marca, p.unidade].filter(Boolean).join(' · '))}</small><button type="button" class="btn perigo" data-act="rep-inativar" data-ean="${esc(c.ean)}" data-cod="${esc(p.codigo_interno)}">Inativar este</button></div>`).join('')}</div>
    <button type="button" class="btn" data-act="rep-diferentes" data-ean="${esc(c.ean)}">São produtos diferentes</button>
  </article>`;
}
function htmlRepHighsoft(c) {
  const linha = (p, extra) => `<li>${btCodigo(p.codigo_interno)} ${esc(p.descricao)}${extra}</li>`;
  const inat = c.produtos.filter((p) => !p.ativo), ativos = c.produtos.filter((p) => p.ativo);
  return `<article class="repetido">${repCab(c)}
    ${inat.length ? `<b>Inativar no HighSoft:</b><ul>${inat.map((p) => linha(p, ` <small>(ficou o ${esc(p.ficou)})</small>`)).join('')}</ul>` : ''}
    ${c.diferentes ? `<b>Corrigir o código de barras no HighSoft:</b><ul>${ativos.map((p) => linha(p, '')).join('')}</ul>` : ''}
    <button type="button" class="btn primario" data-act="rep-feito" data-ean="${esc(c.ean)}">✔ Já fiz no HighSoft</button>
  </article>`;
}
function htmlRepetidos() {
  if (S.repetidos === null) return '<p class="vazio">Carregando…</p>';
  if (!S.repetidos) return '<p class="vazio">Não consegui carregar a lista.</p><button type="button" class="btn grande" data-act="rep-recarregar">Tentar de novo</button>';
  const bip = repBipados(), hs = repHighsoft(), cad = S.repetidos.filter((c) => c.status === 'aberto' && !c.nota_numero);
  return `<h2 class="secao">Para decidir (${bip.length})</h2>${bip.map(htmlRepetido).join('') || '<p class="vazio">Nenhum código repetido vindo do depósito.</p>'}
    ${hs.length ? `<h2 class="secao">Falta fazer no HighSoft (${hs.length})</h2>${hs.map(htmlRepHighsoft).join('')}` : ''}
    ${cad.length ? `<details class="rep-cad" ${S.repCadAberto ? 'open' : ''}><summary>Outros repetidos no cadastro (${cad.length})</summary>${cad.map(htmlRepetido).join('')}</details>` : ''}`;
}
/* ---------- expiry dates ---------- */
function botaoVencendo() {
  const n = (S.vencendo || []).length;
  return `<button type="button" class="btn grande ${n ? 'aviso' : ''}" data-act="vencendo">Produtos vencendo${n ? ` (${n})` : ''}</button>`;
}
const prazo = (d) => d < 0 ? 'Venceu há ' + (d === -1 ? '1 dia' : -d + ' dias') : d === 0 ? 'Vence hoje' : d === 1 ? 'Vence amanhã' : 'Faltam ' + d + ' dias';
function htmlVence(v) {
  return `<article class="repetido">
    <p class="vence-top"><span class="badge ${v.dias <= 30 ? 'b-pend' : 'b-atencao'}">${prazo(v.dias)}</span> Validade <b>${fdia(v.validade)}</b></p>
    <p>${v.codigo_interno ? btCodigo(v.codigo_interno) : '<span class="c-sem tag">Sem código</span>'} <b>${esc(v.descricao)}</b></p>
    <p class="meta">Chegaram ${fq(v.qtd)} ${esc(v.unidade || '')} em ${esc(fdata(v.recebido_em))} · NF ${esc(v.numero)} · ${esc(v.fornecedor || '')}</p>
    <p class="meta">${v.estoque == null ? 'Estoque: sem informação' : `Estoque total da loja: <b>${fq(v.estoque)}</b>${v.estoque_data ? ' em ' + fdia(v.estoque_data) : ''}. Pode incluir outras chegadas.`}</p>
    ${v.visto_em ? `<p class="meta">✔ Em ${esc(fdata(v.visto_em))} ainda tinha.</p>` : ''}
    <p><b>Ainda tem deste na loja?</b></p>
    <div class="vence-acoes"><button type="button" class="btn" data-act="vence-tem" data-item="${esc(v.item_id)}">Ainda tem</button><button type="button" class="btn" data-act="vence-acabou" data-item="${esc(v.item_id)}">Já acabou</button></div>
  </article>`;
}
function htmlVencendo() {
  if (S.vencendo === null) return '<p class="vazio">Carregando…</p>';
  if (!S.vencendo) return '<p class="vazio">Não consegui carregar a lista.</p><button type="button" class="btn grande" data-act="vence-recarregar">Tentar de novo</button>';
  const parte = (nome, vs) => vs.length ? `<h2 class="secao">${nome} (${vs.length})</h2>${vs.map(htmlVence).join('')}` : '';
  return `<p class="meta">O aviso começa 3 meses antes de vencer. Produto que já chega com menos de 6 meses, como cimento, avisa na metade do prazo.</p>` +
    (parte('Já venceu: tirar da venda', S.vencendo.filter((v) => v.dias < 0)) + parte('Fazer promoção', S.vencendo.filter((v) => v.dias >= 0)) || '<p class="vazio">Nenhum produto perto de vencer.</p>');
}
async function responderVence(b, aindaTem) {
  if (!aindaTem && !confirm('Já acabou este produto desta chegada? Ele sai da lista.')) return;
  b.disabled = true;
  const ok = await tentar(async () => { await api.responderValidade(b.dataset.item, aindaTem); return true; });
  if (!ok) { b.disabled = false; return; }
  toast(aindaTem ? 'Anotado: ainda tem. Continua na lista.' : 'Pronto, saiu da lista.'); await carregarVencendo();
}
function htmlValidade(i) { // optional: most products have none, so it is highlighted only when this product already had a date before
  const v = S.nota.validades?.get(i.id); if (!v) return '';
  const pedir = v.costuma_ter && !v.validade;
  return `<button type="button" class="btn validade ${pedir ? 'pedir' : ''}" data-act="validade" data-id="${i.id}">${v.validade ? `Validade: ${fdia(v.validade)} · mudar` : pedir ? 'Este produto costuma ter validade. Colocar' : 'Colocar validade (se tiver)'}</button>`;
}
function sheetValidade(itemId) {
  const i = S.nota.itens.find((x) => x.id === itemId), v = S.nota.validades.get(itemId);
  S.sheet = { modo: 'validade', itemId };
  abrirSheet(`<div class="sheet-cab"><h2>Validade do produto</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    <div class="item-ref"><b>Item ${i.n_item}:</b> ${esc(i.descricao)}</div>
    <form id="form-validade"><label>Data de validade<input type="date" id="val-data" value="${esc(v.validade || '')}" required></label>
      <p class="meta">Se tiver só mês e ano, coloque o último dia do mês. Se vieram datas diferentes, coloque a que vence primeiro.</p>
      <button type="submit" class="btn grande primario">Salvar validade</button></form>
    <div class="sheet-rodape">${v.validade ? '<button type="button" class="btn" data-act="tirar-validade">Tirar a validade</button>' : ''}<button type="button" class="btn" data-act="fechar">Cancelar</button></div>`);
  $('#val-data').focus();
}
async function salvarValidade(data, b) {
  const id = S.sheet.itemId;
  if (data && data < new Date().toLocaleDateString('sv') && !confirm('A data ' + fdia(data) + ' já passou. O produto chegou vencido?')) return;
  b.disabled = true;
  const ok = await tentar(async () => { await api.salvarValidade(id, data); return true; });
  if (!ok) { b.disabled = false; return; }
  fecharSheet(); toast(data ? 'Validade salva: ' + fdia(data) + '.' : 'Validade retirada.'); S.preserveItemId = id; await carregarValidades();
}

function sheetInativar(ean, cod) {
  const c = S.repetidos.find((x) => x.ean === ean), p = c.produtos.find((x) => x.codigo_interno === cod);
  S.sheet = { modo: 'inativar' };
  abrirSheet(`<div class="sheet-cab"><h2>Inativar o ${esc(cod)}?</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    <div class="item-ref"><b>${esc(cod)}</b> ${esc(p.descricao)}</div>
    <p>O app para de usar este código, e os vínculos dele passam para o produto que ficar. No HighSoft, você inativa depois.</p>
    <p><b>Qual fica no lugar dele?</b></p>
    ${c.produtos.filter((x) => x.ativo && x.codigo_interno !== cod).map((x) => `<button type="button" class="btn grande rep-fica" data-act="rep-fica" data-ean="${esc(ean)}" data-cod="${esc(cod)}" data-fica="${esc(x.codigo_interno)}">Fica o ${esc(x.codigo_interno)} · ${esc(x.descricao)}</button>`).join('')}
    <div class="sheet-rodape"><button type="button" class="btn" data-act="fechar">Cancelar</button></div>`);
}
async function mudarRepetido(b, fn, msg) {
  S.repCadAberto = !!$('.rep-cad')?.open;
  b.disabled = true;
  const ok = await tentar(async () => { await fn(); return true; });
  if (!ok) { b.disabled = false; return; }
  fecharSheet(); toast(msg); await carregarRepetidos();
}
// Depot scan: tells the office. The text only says "avisei" after the server confirmed.
async function avisarRepetido(code) {
  const r = await api.avisarRepetido(code, S.nota.id).catch((e) => { console.error(e); return 'erro'; });
  return r === 'avisado' ? ' Avisei o escritório.' : r === 'ja_visto' ? ' O escritório já sabe.' : r === 'erro' ? ' Não consegui avisar o escritório.' : '';
}

function contagem(itens) {
  return { total: itens.length, vinc: itens.filter((i) => i.codigo_interno || i.produto_novo).length, conf: itens.filter((i) => statusItem(i).qtd === 'ok').length };
}
function htmlCabecalhoNota() {
  const c = contagem(S.nota.itens);
  const n = S.nota;
  const feita = n.status === 'conferida' ? `<p class="c-conferida">✔ Conferida${n.conferida_por ? ' por ' + esc(n.conferida_por) : ''}${n.conferida_em ? ' em ' + esc(new Date(n.conferida_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })) : ''}</p>` : '';
  return feita + `
  <div class="placar"><span class="badge ${c.vinc === c.total ? 'b-ok' : 'b-pend'}">${c.vinc}/${c.total} vinculados</span><span class="badge ${c.conf === c.total ? 'b-ok' : 'b-neutro'}">${c.conf}/${c.total} conferidos</span></div>`;
}

const FILTROS = { todos: 'Todos', semvinc: 'Sem vínculo', falta: 'Faltando', ok: 'Conferidos' };
function passaFiltro(i) {
  const st = statusItem(i);
  if (S.filtro === 'semvinc') return st.vinc === 'pendente';
  if (S.filtro === 'falta') return st.qtd === 'zero' || st.qtd === 'falta' || st.qtd === 'sobra';
  if (S.filtro === 'ok') return st.qtd === 'ok';
  return true;
}
function htmlDeposito() {
  const chips = '<div class="chips">' + Object.keys(FILTROS).map((k) => `<button type="button" class="chip ${S.filtro === k ? 'on' : ''}" data-act="filtro" data-f="${k}">${FILTROS[k]}</button>`).join('') + '</div>';
  const itens = S.nota.itens.filter(passaFiltro);
  const fim = S.nota.status === 'conferida' ? '' : '<button type="button" class="btn grande primario" data-act="terminar">✔ Terminei de conferir</button>';
  return chips + (itens.length ? itens.map(htmlItem).join('') : '<p class="vazio">Nenhum item neste filtro.</p>') + fim;
}
const htmlFoto = (i) => (i.foto_url ? `<a href="${esc(i.foto_url)}" target="_blank" rel="noopener"><img class="foto" src="${esc(i.foto_url)}" alt="Foto do item ${i.n_item}"></a>` : '');
function htmlItem(i) {
  const st = statusItem(i);
  const cod = i.codigo_interno ? `<span class="codigo">${esc(i.codigo_interno)}</span>` : st.vinc === 'novo' ? '<span class="codigo c-novo">PRODUTO NOVO</span>' : '<span class="codigo c-sem">SEM CÓDIGO</span>';
  const p = i.produto;
  return `<article class="item v-${st.vinc} q-${st.qtd}" id="item-${i.id}">
    <div class="item-top"><span class="nitem">Item ${i.n_item}</span>${cod}</div>
    <p class="xml-desc">${esc(i.descricao)}</p>
    <p class="meta">Cód. fornecedor <b>${esc(i.codigo_produto_fornecedor)}</b> · EAN <b class="ean">${esc(i.ean || '—')}</b></p>
    ${p ? `<p class="interno">HighSoft: ${esc(p.descricao)}${p.marca ? ' · ' + esc(p.marca) : ''}</p>` : ''}
    <div class="qtd-row">
      <button type="button" class="btn-q" data-act="qtd" data-id="${i.id}" data-d="-1" aria-label="Tirar 1">−1</button>
      <div class="qtd"><b>${fq(i.qtd_conferida)}</b><span> / ${fq(i.qtd_xml)} ${esc(i.unidade)}</span><small>${qtdTxt(i)}</small></div>
      <button type="button" class="btn-q mais" data-act="qtd" data-id="${i.id}" data-d="1" aria-label="Somar 1">+1</button>
    </div>
    ${i.produto_novo ? `<div class="foto-row">${htmlFoto(i)}<label class="btn">📷 ${i.foto_url ? 'Trocar foto' : 'Tirar foto'}<input type="file" accept="image/*" capture="environment" data-foto="${i.id}" hidden></label></div>` : ''}
    <div class="item-acoes">
      <button type="button" class="btn" data-act="ler-item" data-id="${i.id}">📷 Ler código deste item</button>
      <button type="button" class="btn" data-act="tudo" data-id="${i.id}">Chegou tudo (${fq(i.qtd_xml)})</button>
      <button type="button" class="btn ${i.codigo_interno ? '' : 'primario'}" data-act="vincular" data-id="${i.id}">${i.codigo_interno ? 'Trocar vínculo' : 'Vincular'}</button>
    </div>
    ${htmlValidade(i)}
  </article>`;
}

const ORIGEM = { cadastro: 'do cadastro', escolhido: 'escolhido', aprendido: 'aprendido, confira', sugerido: 'sugestão, confira', palpite: 'palpite, confira bem', criar: 'não existe ainda: criar no HighSoft' };
function htmlGrupo(i) {
  const g = S.nota.grupos && S.nota.grupos.get(i.id);
  const linha = (cod, nome) => !cod ? `<b>CRIAR:</b> ${esc(nome)}` : `<button type="button" class="copiar" data-act="copiar" data-cod="${esc(cod)}" title="Copiar código">${esc(cod)} <span aria-hidden="true">⧉</span></button> ${esc(nome)}`;
  const trocar = i.codigo_interno ? '' : `<br><button type="button" class="link" data-act="grupo" data-id="${i.id}">${g && g.grupo ? 'Trocar' : 'Escolher'}</button>`;
  if (!g) return '<small>carregando…</small>';
  if (!g.grupo) return '—' + trocar;
  return `${linha(g.cod_grupo, g.grupo)}<br>${linha(g.cod_subgrupo, g.subgrupo)}<br><small>${ORIGEM[g.origem]}</small>${trocar}`;
}
async function sheetGrupo(itemId) {
  const lista = await tentar(() => api.listarGrupos());
  if (!lista) return;
  if (!lista.length) return toast('A lista de grupos ainda não foi carregada.', 'erro');
  let html = '', atual = '';
  lista.forEach((g, n) => {
    if (g.grupo !== atual) { html += (atual ? '</optgroup>' : '') + `<optgroup label="${esc(g.cod_grupo + ' · ' + g.grupo)}">`; atual = g.grupo; }
    html += `<option value="${n}">${esc(g.cod_subgrupo + ' · ' + g.subgrupo)}</option>`;
  });
  const i = S.nota.itens.find((x) => x.id === itemId);
  S.sheet = { modo: 'grupo', itemId, lista };
  abrirSheet(`<h2>Grupo e subgrupo</h2><p class="meta">${esc(i.descricao)}</p>
    <label>Escolha<select id="grupo-sel" class="grupo-sel"><option value="">Selecione…</option>${html}</optgroup></select></label>
    <div class="sheet-rodape"><button type="button" class="btn" data-act="fechar">Cancelar</button></div>`);
}
async function escolherGrupo(n) {
  const sheet = S.sheet;
  if (!sheet || sheet.modo !== 'grupo' || sheet.salvando) return;
  const { itemId, lista } = sheet, g = lista[n];
  if (!g) return;
  const input = $('#grupo-sel');
  sheet.salvando = true;
  input.disabled = true;
  let status = sheet.status;
  if (!status) {
    status = document.createElement('p');
    status.className = 'meta'; status.setAttribute('role', 'status');
    input.after(status); sheet.status = status;
  }
  status.textContent = 'Salvando grupo…';
  const ok = await tentar(async () => { await api.escolherGrupo(itemId, g.cod_grupo, g.cod_subgrupo); return true; });
  if (S.sheet !== sheet) return;
  if (!ok) { sheet.salvando = false; input.disabled = false; input.value = ''; status.textContent = 'Não foi possível salvar. Escolha novamente para tentar.'; return; }
  fecharSheet(); S.preserveItemId = itemId; await recarregarNota();
}

// sale CST for registering a new product, from the accountant's NCM rule (only for imported goods bought in Brazil)
function htmlRegra(i) {
  const r = !i.codigo_interno && S.regras && S.regras.get(i.ncm);
  return r && /^[12]/.test(i.cst_xml || '') ? `<br><small>No cadastro do produto: CST <b>2${esc(r.cst_icms)}</b></small>` : '';
}

function htmlEntrada(i) {
  if (!i.cst_xml) return S.nota.chave_nfe ? '<small>envie o XML de novo</small>' : '<span class="c-sem">perguntar ao contador</span>'; // paper note: no XML, so no CST to read
  const c = cstEntrada(i.cst_xml);
  return c ? `<button type="button" class="copiar" data-act="copiar" data-cod="${esc(c)}" title="Copiar código">${esc(c)} <span aria-hidden="true">⧉</span></button>` : '<span class="c-sem">perguntar</span>';
}

const btCopiar = (v, nome) => `<button type="button" class="copiar" data-act="copiar" data-cod="${esc(v)}" aria-label="Copiar ${nome}" title="Copiar ${nome}">⧉</button>`;

function htmlEscritorio() {
  const linhas = S.nota.itens.map((i) => {
    const st = statusItem(i);
    const cod = i.codigo_interno ? `<button type="button" class="copiar" data-act="copiar" data-cod="${esc(i.codigo_interno)}" title="Copiar código">${esc(i.codigo_interno)} <span aria-hidden="true">⧉</span></button>` : `<span class="c-${st.vinc === 'novo' ? 'novo' : 'sem'} tag">${VINC[st.vinc]}</span><br><button type="button" class="btn ja-existe" data-act="vincular" data-id="${i.id}">Já existe</button>`;
    return `<tr class="q-${st.qtd}">
      <td><b>${i.n_item}.</b> ${esc(i.descricao)}<span class="refs"><span>Forn. ${esc(i.codigo_produto_fornecedor)} ${btCopiar(i.codigo_produto_fornecedor, 'código do fornecedor')}</span><br><span>EAN ${esc(i.ean || '—')} ${i.ean ? btCopiar(i.ean, 'código de barras') : ''}</span></span>${htmlRegra(i)}${i.foto_url ? '<br>' + htmlFoto(i) : ''}</td>
      <td>${cod}</td>
      <td>${htmlGrupo(i)}</td>
      <td>${htmlEntrada(i)}</td>
      <td class="num">${fq(i.qtd_xml)} × <b>${fq(i.qtd_conferida)}</b> ${esc(i.unidade)}</td>
      <td><span class="st st-${st.qtd}">${qtdTxt(i)}</span><br><small>${VINC[st.vinc]}</small></td>
    </tr>`;
  }).join('');
  return `<div class="escr-acoes">
      <button type="button" class="btn" data-act="copiar-todos">Copiar todos os códigos</button>
      <button type="button" class="btn" data-act="recarregar">↻ Atualizar</button>
      <button type="button" class="btn perigo" data-act="lancada">Marcar nota como lançada</button>
    </div>
    <div class="tabela-wrap"><table class="tabela">
      <thead><tr><th>Item XML</th><th>Cód. Interno HighSoft</th><th>Grupo / Subgrupo</th><th>CST a colocar</th><th>Qtd XML × Conferida</th><th>Status</th></tr></thead>
      <tbody>${linhas}</tbody></table></div>`;
}

/* ---------- login ---------- */
const MK = 'conf-ultimo-metodo'; // 'apple' | 'google' | 'email'
const ARTE_LOGIN = `<svg viewBox="0 0 240 150" aria-hidden="true" class="entrada-arte"><rect x="20" y="64" width="120" height="70" rx="6" fill="#c62828" stroke="#2b292a" stroke-width="4"/><path d="M20 64l60-34 60 34" fill="none" stroke="#2b292a" stroke-width="4" stroke-linejoin="round"/><rect x="62" y="96" width="36" height="38" fill="#fff" stroke="#2b292a" stroke-width="4"/><rect x="150" y="88" width="64" height="46" rx="4" fill="#fff" stroke="#2b292a" stroke-width="4"/><path d="M162 112l10 10 22-22" fill="none" stroke="#126b3c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 134h220" stroke="#2b292a" stroke-width="4" stroke-linecap="round"/></svg>`;
const ICONE_LOGIN = { apple: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>', google: 'G', email: '✉' };
function telaLogin(modo) {
  $('#voltar').hidden = true; $('#rodape').hidden = true;
  const ult = localStorage.getItem(MK);
  const botao = (m, txt) => `<button type="button" class="btn grande entrada-btn ${m === 'email' ? '' : 'primario'}" data-act="login-${m}"><span class="ic" aria-hidden="true">${ICONE_LOGIN[m]}</span>${txt}${ult === m ? '<span class="ultimo">Último usado</span>' : ''}</button>`;
  const corpo = modo === 'email'
    ? `<form class="login" id="form-login">
        <label>E-mail<input type="email" name="email" autocomplete="username" required></label>
        <label>Senha<input type="password" name="senha" autocomplete="current-password" required></label>
        <button class="btn grande primario" type="submit">Entrar</button>
        <button type="button" class="btn grande" data-act="login-voltar">Voltar</button></form>`
    : `<div class="entrada-opcoes">${botao('apple', 'Continuar com a Apple')}${botao('google', 'Continuar com o Google')}${botao('email', 'Continuar com e-mail')}</div>`;
  const L = (window.TALENTO_CFG || {});
  $('#main').innerHTML = `<div class="entrada">${ARTE_LOGIN}<div class="entrada-baixo">${corpo}
    <p class="entrada-legal"><a href="${esc(L.privacidadeUrl || '#')}">Política de privacidade</a> · <a href="${esc(L.termosUrl || '#')}">Termos de uso</a></p></div></div>`;
}

/* ---------- PIN lock: same rules as the Entregas app, every 30 min. Screen lock only, the session stays stored. ---------- */
const PIN_MIN = 30, PIN_TENTATIVAS = 5, PK = 'conf-pin';
const lerPin = () => { try { return JSON.parse(localStorage.getItem(PK)); } catch (_) { return null; } };
const gravarPin = (p) => localStorage.setItem(PK, JSON.stringify(p));
async function hashPin(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new Uint8Array(salt), iterations: 150000, hash: 'SHA-256' }, k, 256);
  return Array.from(new Uint8Array(b)).join();
}
function telaPin(criar, msg) {
  const campo = (nome, rot) => `<label>${rot}<input name="${nome}" type="password" inputmode="numeric" maxlength="4" autocomplete="off" required></label>`;
  $('#pin').innerHTML = `<form class="login" id="form-pin" data-criar="${criar ? 1 : ''}">
    <h2>${criar ? 'Crie seu PIN' : 'Digite seu PIN'}</h2>
    ${criar ? `<p class="meta">4 números para abrir o app. Ele será pedido a cada ${PIN_MIN} minutos.</p>` : ''}
    ${msg ? `<p class="erro-app" role="alert">${esc(msg)}</p>` : ''}
    ${criar ? campo('p1', 'PIN (4 números)') + campo('p2', 'Repita o PIN') : campo('p1', 'PIN')}
    <button class="btn grande primario" type="submit">${criar ? 'Salvar PIN' : 'Abrir'}</button>
    ${criar ? '' : '<button type="button" class="link" data-act="esqueci-pin">Esqueci o PIN</button>'}</form>`;
  $('#pin').hidden = false;
  $('#pin input').focus();
}
function conferirTrava() {
  if (DEMO || !api.logado() || !$('#pin').hidden) return;
  const p = lerPin();
  if (p && Date.now() - p.em < PIN_MIN * 60000) return;
  pararLeitor(); telaPin(!p);
}
function sairDoCelular(msg) {
  localStorage.removeItem(PK); const fim = api.sair(); S.acesso = undefined; $('#pin').hidden = true;
  rota(); if (msg) toast(msg, 'erro');
  fim.then((ok) => { if (!ok) toast('Você saiu neste aparelho. Não foi possível confirmar a saída no servidor.', 'erro'); });
}
const abrirTrava = () => { $('#pin').hidden = true; $('#pin').innerHTML = ''; };
async function enviarPin(form) {
  const fd = new FormData(form), a = String(fd.get('p1'));
  if (form.dataset.criar) {
    if (!/^\d{4}$/.test(a)) return telaPin(true, 'O PIN precisa ter 4 números.');
    if (a !== fd.get('p2')) return telaPin(true, 'Os dois PINs não são iguais.');
    if (/^(\d)\1{3}$/.test(a) || '0123456789'.includes(a) || '9876543210'.includes(a)) return telaPin(true, 'Escolha um PIN menos óbvio (nada de 1111 ou 1234).');
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
    gravarPin({ salt, hash: await hashPin(a, salt), erros: 0, em: Date.now() });
    return abrirTrava();
  }
  const p = lerPin();
  if (!p) return telaPin(true);
  if ((await hashPin(a, p.salt)) === p.hash) { gravarPin(Object.assign(p, { erros: 0, em: Date.now() })); return abrirTrava(); }
  p.erros += 1; gravarPin(p);
  if (p.erros >= PIN_TENTATIVAS) return sairDoCelular('PIN errado 5 vezes. Entre de novo com e-mail e senha.');
  telaPin(false, `PIN errado. Restam ${PIN_TENTATIVAS - p.erros} tentativa(s).`);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') conferirTrava(); });
setInterval(conferirTrava, 30000);

/* ---------- XML intake ---------- */
/* ---------- paper note (no XML): photo -> reader -> person confirms each product -> saved like any note ---------- */
async function fotoParaBase64(file) { // phone photos are 4-12 MB: shrink before upload
  const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
const termoNotinha = (d) => String(d || '').split(/\s+/).filter((w) => w.length > 3).slice(0, 3).join(' '); // short words (PARA, P/) only add noise
async function lerNotinha(file) {
  abrirSheet('<div class="sheet-cab"><h2>Notinha sem XML</h2></div><p class="meta">Lendo a notinha… leva alguns segundos.</p>');
  const r = await tentar(async () => api.lerNotinha(DEMO ? null : await fotoParaBase64(file)));
  if (!r) return fecharSheet();
  const sug = await Promise.all(r.itens.map((i) => api.buscar(termoNotinha(i.descricao)).then((x) => x.slice(0, 4)).catch(() => [])));
  S.notinha = r;
  const itens = r.itens.map((i, k) => `<fieldset class="nt-item"><legend><b>${k + 1}.</b> ${esc(i.descricao)}</legend>
      <small>${fq(i.qtd)} ${esc(i.unidade || '')} × R$ ${esc(i.preco_unit)}${i.codigo_fornecedor ? ' · cód. do fornecedor ' + esc(i.codigo_fornecedor) : ''}</small>
      ${sug[k].map((p) => `<label class="opcao"><input type="radio" name="nt-${k}" value="${esc(p.codigo_interno)}"><span><b>${esc(p.codigo_interno)}</b> ${esc(p.descricao)}</span></label>`).join('')}
      <label class="opcao"><input type="radio" name="nt-${k}" value="" checked><span>Nenhum destes: deixar sem vínculo</span></label></fieldset>`).join('');
  abrirSheet(`<div class="sheet-cab"><h2>Conferir a notinha</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    ${r.soma_conferida === false ? '<p class="alerta">A soma dos itens não bate com o total da notinha. Confira os valores com a foto.</p>' : ''}
    <form id="form-notinha"><label>Fornecedor<input name="fornecedor" value="${esc(r.fornecedor)}" required></label>
      <label>CNPJ (se tiver)<input name="cnpj" inputmode="numeric" value="${esc(r.cnpj_fornecedor || '')}"></label>
      <label>Número<input name="numero" value="${esc(r.numero || '')}"></label>
      <label>Data<input type="date" name="data" value="${esc(r.data || '')}"></label>
      ${itens}
      <p class="meta">Escolha o produto da loja de cada item. Da próxima vez o sistema já liga sozinho.</p>
      <button class="btn grande primario" type="submit">Salvar notinha</button></form>`);
}
async function salvarNotinha(form) {
  const f = new FormData(form), r = S.notinha, btn = form.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Salvando…';
  const nota = { fornecedor: f.get('fornecedor'), cnpj_fornecedor: f.get('cnpj'), numero: f.get('numero'), emitida_em: f.get('data') ? f.get('data') + 'T12:00:00-03:00' : '', // noon in Brazil: a bare date would show as the day before
    itens: r.itens.map((i, k) => ({ codigo: i.codigo_fornecedor, descricao: i.descricao, unidade: i.unidade, qtd: i.qtd, valor_unit: i.preco_unit, codigo_interno: f.get('nt-' + k) })) };
  const id = await tentar(() => api.salvarNotinha(nota));
  if (!id) { btn.disabled = false; btn.textContent = 'Salvar notinha'; return; }
  fecharSheet(); S.importada = { numero: nota.numero || '?', fornecedor: nota.fornecedor };
  await rota();
}
async function salvarXml(xml) {
  xml = xml.slice(Math.max(0, xml.indexOf('<')), xml.lastIndexOf('>') + 1); // pasted text often carries a BOM, spaces or a stray line around the XML
  const id = await tentar(() => api.salvarXml(xml));
  if (id && S.xml) {
    let nf = {}; try { nf = parseNFe(xml); } catch { /* already saved; only the confirmation text is lost */ }
    fecharSheet(); S.enviada = { numero: nf.numero || '?', fornecedor: nf.fornecedor || nf.cnpj_fornecedor || '' };
    toast('Nota enviada: NF ' + S.enviada.numero + ' · ' + S.enviada.fornecedor); S.enviadas = (await tentar(() => api.listarEnviadas())) || []; return render();
  }
  if (id) {
    let nf = {}; try { nf = parseNFe(xml); } catch { /* saved note remains in the queue */ }
    fecharSheet(); S.importada = { numero: nf.numero || '?', fornecedor: nf.fornecedor || nf.cnpj_fornecedor || '' };
    await rota();
  } // stays on the queue: the owner opens it later
}
function sheetColar() {
  S.sheet = { modo: 'colar' };
  abrirSheet(`<h2>Colar XML da nota</h2>
    <p class="meta">Copie o XML do e-mail ou do portal e cole aqui.</p>
    <textarea id="xml-txt" rows="8" placeholder="&lt;nfeProc ..."></textarea>
    <div class="sheet-rodape"><button type="button" class="btn" data-act="fechar">Cancelar</button><button type="button" class="btn primario" data-act="salvar-xml">Salvar nota</button></div>`);
  $('#xml-txt').focus();
}

/* ---------- link sheet (option B + scan fallback) ---------- */
const palavrasIniciais = (d) => String(d || '').split(/\s+/).filter((w) => w.length > 1).slice(0, 2).join(' ');
function sheetVincular(opts) {
  const item = opts.itemId ? S.nota.itens.find((i) => i.id === opts.itemId) : null;
  S.sheet = { modo: 'vincular', itemId: opts.itemId || null, ean: opts.ean || null, deScan: !!opts.deScan, seq: 0 };
  let topo = '';
  if (opts.ean) {
    topo += opts.produto
      ? `<p class="alerta">Código <b>${esc(opts.ean)}</b> é do produto <b>${esc(opts.produto.codigo_interno)}</b>, mas nenhum item desta nota está ligado a ele. Escolha o item:</p>`
      : `<p class="alerta">Código <b>${esc(opts.ean)}</b> não está no cadastro. Escolha o item da nota e o produto da loja:</p>`;
  }
  const itemRef = (i) => `<div class="item-ref"><b>Item ${i.n_item}:</b> ${esc(i.descricao)}<br><small>Forn. ${esc(i.codigo_produto_fornecedor)} · EAN ${esc(i.ean || '—')} · ${fq(i.qtd_xml)} ${esc(i.unidade)}</small></div>`;
  let ref = '';
  if (item) {
    ref = itemRef(item);
  } else {
    const ord = S.nota.itens.slice().sort((a, b) => (!!a.codigo_interno - !!b.codigo_interno) || a.n_item - b.n_item);
    topo += '<fieldset class="escolha"><legend>Qual item da nota é este?</legend>' + ord.map((i) => `<label class="opcao"><input type="radio" name="item-esc" value="${i.id}"><span><b>${i.n_item}.</b> ${esc(i.descricao)} ${i.codigo_interno ? `<small>(já ${esc(i.codigo_interno)})</small>` : '<small class="c-sem-txt">sem vínculo</small>'}</span></label>`).join('') + '</fieldset>';
  }
  const q = opts.produto ? opts.produto.codigo_interno : item ? palavrasIniciais(item.descricao) : '';
  abrirSheet(`<div class="sheet-cab"><h2>Vincular produto</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    ${topo}
    ${opts.deScan && !item ? `<button type="button" class="btn grande" data-act="ler-nota-certa">Não é desta nota (NF ${esc(S.nota.numero)}): ler a nota certa</button>` : ''}
    <button type="button" class="btn grande aviso" data-act="novo">Não tem na loja: escritório cadastrar</button>
    <div class="fixo">${ref}<label class="busca"><span>Buscar produto da loja</span><input type="search" id="busca-q" value="${esc(q)}" placeholder="tubo 50 tigre · código · EAN" autocomplete="off" enterkeyhint="search"></label></div>
    <div id="busca-res" class="resultados" aria-live="polite"></div>
    <div class="sheet-rodape"><button type="button" class="btn" data-act="fechar">Cancelar</button></div>`);
  // item picked from the list stays pinned at the top next to the search, like when the item is already known
  $('#sheet-corpo').onchange = item ? null : (ev) => {
    if (ev.target.name !== 'item-esc') return;
    const f = $('.fixo'); f.querySelector('.item-ref')?.remove();
    const i = S.nota.itens.find((x) => String(x.id) === ev.target.value);
    if (i) f.insertAdjacentHTML('afterbegin', itemRef(i));
  };
  if (q) buscar(q);
  if (!opts.ean || item) $('#busca-q').focus();
}
let buscaT = 0;
function buscarDebounced(q) { clearTimeout(buscaT); buscaT = setTimeout(() => buscar(q), 200); }
async function buscar(q) {
  if (!S.sheet || S.sheet.modo !== 'vincular') return;
  const seq = ++S.sheet.seq; const box = $('#busca-res');
  if (!q.trim()) { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="meta">Buscando…</p>';
  const r = await tentar(() => api.buscar(q));
  if (!S.sheet || seq !== S.sheet.seq) return; // stale
  box.innerHTML = !r || !r.length ? '<p class="meta">Nada encontrado. Tente outras palavras, só a marca, ou o código.</p>' : r.map((p) => `<div class="prod">
      <span class="codigo">${esc(p.codigo_interno)}</span>
      <div class="prod-txt"><b>${esc(p.descricao)}</b><small>${esc(p.marca || '')}${p.ean_principal ? ' · EAN ' + esc(p.ean_principal) : ''}${p.unidade ? ' · ' + esc(p.unidade) : ''}</small></div>
      <button type="button" class="btn primario" data-act="vinc-prod" data-cod="${esc(p.codigo_interno)}">Vincular</button>
    </div>`).join('');
}
function itemEscolhido() {
  if (S.sheet.itemId) return S.sheet.itemId;
  const r = $('input[name="item-esc"]:checked'); return r ? Number(r.value) || r.value : null;
}
async function confirmarVinculo(cod, btn) {
  const id = itemEscolhido();
  if (!id) { toast('Escolha primeiro qual item da nota é este.', 'erro'); feedback(false); return; }
  const sh = S.sheet;
  if (btn) { btn.disabled = true; btn.textContent = 'Vinculando…'; } // answer the tap at once, the save can take > 400 ms
  const ok = await tentar(async () => { await api.vincular(id, cod, sh.ean); if (sh.deScan) await api.leitura(id, 1); return true; });
  if (!ok) { if (btn) { btn.disabled = false; btn.textContent = 'Vincular'; } return; }
  if (btn) { btn.textContent = '✔ Vinculado'; btn.classList.add('pulso'); await new Promise((r) => setTimeout(r, 230)); }
  S.foraSeguidos = 0; fecharSheet(); toast('Item ligado ao ' + cod + '. Da próxima vez entra sozinho.'); feedback(true);
  S.preserveItemId = id; await recarregarNota(); marcarItem(id);
}
async function marcarNovo() {
  const id = itemEscolhido();
  if (!id) { toast('Escolha primeiro qual item da nota é este.', 'erro'); return; }
  const sh = S.sheet;
  if (!(await tentar(async () => { await api.marcarNovo(id, sh.ean); if (sh.deScan) await api.leitura(id, 1); return true; }))) return;
  fecharSheet(); toast('Enviado para o escritório cadastrar no HighSoft.'); await recarregarNota();
}

/* ---------- sheet plumbing ---------- */
function openReport() {
  abrirSheet(`<div class="sheet-cab"><h2>Relatar problema ou melhoria</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    <p class="meta">Não informe cliente, número da nota, pedido ou endereço. Seu login e a data serão registrados.</p>
    <form id="form-report" class="report-form">
      <label>Tipo<select name="kind" required><option value="">Selecione</option><option value="error">Erro no aplicativo</option><option value="workflow_issue">Problema no processo</option><option value="improvement">Sugestão de melhoria</option></select></label>
      <label>O que aconteceu ou pode melhorar?<textarea name="description" minlength="10" maxlength="1000" rows="4" required></textarea></label>
      <label>Impacto<select name="impact" required><option value="">Selecione</option><option value="blocked">Impediu a tarefa</option><option value="delayed">Atrasou a tarefa</option><option value="workaround">Consegui continuar de outro jeito</option><option value="no_impact">Não houve impacto; é uma ideia</option></select></label>
      <label>O que tentava fazer? (opcional)<input name="attempted" maxlength="300"></label>
      <label>O que esperava? (opcional)<input name="expected" maxlength="300"></label>
      <button type="submit" class="btn grande primario">Enviar relato</button></form>`);
}
function abrirSheet(html) { const s = $('#sheet'); $('#sheet-corpo').innerHTML = html; s.hidden = false; if (S.leitor) S.leitor.pause(true); }
function fecharSheet() { const s = $('#sheet'); if (s) { s.hidden = true; $('#sheet-corpo').innerHTML = ''; } S.sheet = null; if (S.leitor) S.leitor.pause(false); }

/* ---------- quantities ---------- */
async function mudarQtd(id, delta) {
  const i = S.nota.itens.find((x) => x.id === id); if (!i || !delta) return;
  const novo = await tentar(() => api.leitura(id, delta));
  if (novo === undefined) return;
  i.qtd_conferida = Number(novo); if (S.nota.status === 'conferida') S.nota.status = 'conferindo'; S.preserveItemId = id; render(); marcarItem(id);
}
function marcarItem(id) {
  const el = document.getElementById('item-' + id); if (!el) return;
  el.classList.remove('pisca'); void el.offsetWidth; el.classList.add('pisca');

}

/* ---------- open a note by its access key ---------- */
let buscandoChave = false;
async function abrirPorChave(code) {
  if (buscandoChave) return;
  const c = soDigitos(code), agora = Date.now();
  if (c === S.ultimaChave && agora - S.ultimaChaveEm < 5000) return; // camera keeps seeing the same code: answer once
  S.ultimaChave = c; S.ultimaChaveEm = agora;
  if (c.length && c.length < 8) { // too short for a product barcode: invoice number, or the last 4 digits of the key
    const r = ((await tentar(notasParaAbrir)) || []).filter((n) => semZeros(n.numero) === semZeros(c) || (c.length === 4 && fimChave(n, c)));
    if (r.length === 1) return abrirAchada(r[0]);
    return sheetDigitarNota(c, r.length ? 'Mais de uma nota combina. Preencha os dois campos.' : 'Nenhuma nota com esse dado. Confira.');
  }
  if (c.length !== 44) {
    feedback(false);
    return msgLeitor(/^\d{8,14}$/.test(c) ? 'Isso é código de produto. Leia o código grande da nota (DANFE).' : 'Não é o código da nota. Leia o código embaixo de CHAVE DE ACESSO.', 'erro');
  }
  if (!chaveValida(c)) { feedback(false); return msgLeitor('Leitura falhou. Leia o código da nota de novo.', 'erro'); }
  const k = lerChave(c);
  buscandoChave = true; msgLeitor('Procurando a NF ' + k.numero + '…');
  const n = await tentar(async () => {
    const achada = await api.notaPorChave(c);
    if (achada) return achada;
    const id = await api.abrirChegando(c); // not opened yet, but HighSoft already downloaded it
    return id ? { id, numero: k.numero } : null;
  });
  buscandoChave = false;
  if (n === undefined) return;
  if (!n) { feedback(false); return msgLeitor('A NF ' + k.numero + ' ainda não foi colocada no app. Chame o escritório.', 'erro'); }
  if (n.status === 'lancada') { feedback(false); return msgLeitor('A NF ' + n.numero + ' já foi lançada no HighSoft. Confira com o escritório.', 'erro'); }
  feedback(true); pararLeitor();
  toast('Aberta: NF ' + n.numero + ' · ' + (n.fornecedor || ''));
  location.hash = '#nota=' + encodeURIComponent(n.id);
}

// Fallback when the barcode won't read: the invoice number OR the last 4 digits of the access key (printed on the DANFE) is enough.
// If what was typed fits more than one note, the other field is asked so the wrong note can't open.
const notasParaAbrir = async () => { const [a, b] = await Promise.all([api.listarNotas(), api.listarChegando()]); return [...a, ...b]; };
async function abrirAchada(n) { // a waiting XML has no id until it is opened
  const id = n.id || await tentar(() => api.abrirChegando(n.chave_nfe));
  if (!id) return;
  feedback(true); pararLeitor(); fecharSheet();
  toast('Aberta: NF ' + n.numero + ' · ' + (n.fornecedor || ''));
  location.hash = '#nota=' + encodeURIComponent(id);
}
const semZeros = (v) => soDigitos(v).replace(/^0+/, '');
const fimChave = (n, u) => String(n.chave_nfe || '').endsWith(u);
function sheetDigitarNota(num = '', aviso = '') {
  pararLeitor();
  S.sheet = { modo: 'digitar' };
  abrirSheet(`<div class="sheet-cab"><h2>Abrir nota sem ler o código</h2><button type="button" class="btn-x" data-act="fechar" aria-label="Fechar">✕</button></div>
    <p class="meta">Preencha um dos dois: o número da nota ou os 4 últimos números da chave de acesso.</p>${aviso ? `<p class="alerta">${esc(aviso)}</p>` : ''}
    <label>Número da nota (NF)<input id="nf-num" inputmode="numeric" autocomplete="off" placeholder="ex.: 12345" value="${esc(num)}"></label>
    <label>Ou os 4 últimos números da chave de acesso<input id="nf-ult4" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="últimos 4 números do código grande"></label>
    <div class="sheet-rodape"><button type="button" class="btn primario" data-act="abrir-digitada">Abrir nota</button><button type="button" class="btn" data-act="fechar">Cancelar</button></div>`);
  $('#nf-num').focus();
}
async function abrirDigitada() {
  const num = semZeros($('#nf-num').value), ult4 = soDigitos($('#nf-ult4').value);
  if (!num && ult4.length !== 4) return toast('Digite o número da nota ou os 4 últimos números da chave.', 'erro');
  const notas = await tentar(notasParaAbrir);
  if (!notas) return;
  const r = notas.filter((x) => (!num || semZeros(x.numero) === num) && (ult4.length !== 4 || fimChave(x, ult4)));
  if (r.length === 1) return abrirAchada(r[0]);
  feedback(false);
  if (r.length) return sheetDigitarNota(num, 'Mais de uma nota combina. Preencha os dois campos.');
  toast('Nenhuma nota no app com esse dado. Confira ou chame o escritório.', 'erro');
}

// Second lock: a product that isn't on this note means the worker may be on the wrong note.
function sheetForaDaNota(opts) {
  const n = S.nota;
  S.sheet = { modo: 'fora', opts };
  const oque = opts.produto ? `O produto <b>${esc(opts.produto.codigo_interno)}</b> ${esc(opts.produto.descricao || '')}` : `O código <b>${esc(opts.ean)}</b>`;
  const seguidos = S.foraSeguidos >= 2 ? `<p class="alerta"><b>${S.foraSeguidos} produtos seguidos não são desta nota.</b></p>` : '';
  abrirSheet(`<h2>Esse produto não está nesta nota</h2>${seguidos}
    <p class="alerta">${oque} não aparece na nota aberta.</p>
    <div class="item-ref">Confira no papel se a nota é esta:<br><b>NF ${esc(n.numero)} · ${esc(n.fornecedor || n.cnpj_fornecedor)}</b></div>
    <div class="sheet-rodape">
      <button type="button" class="btn grande scan" data-act="ler-nota-certa">É outra nota: ler a nota certa</button>
      ${opts.podeVincular ? '<button type="button" class="btn" data-act="vincular-mesmo">É desta nota: vincular o item</button>' : ''}
      <button type="button" class="btn" data-act="fechar">Voltar e continuar conferindo</button>
    </div>`);
}

/* ---------- scanner (option A) ---------- */
async function abrirLeitor(modo = 'produto', itemId = null) {
  S.leitorModo = modo; S.leitorItemId = itemId;
  const ov = $('#leitor'); ov.hidden = false;
  const itemAlvo = itemId && S.nota?.itens.find((i) => i.id === itemId);
  $('#leitor-msg').textContent = modo === 'nota' ? 'Aponte para o código da nota e encha a largura da tela com ele.' : itemAlvo ? 'Leia o código do item ' + itemAlvo.n_item + ': ' + itemAlvo.descricao : 'Aponte para o código de barras.'; $('#leitor-msg').className = 'leitor-msg';
  $('#leitor-titulo').textContent = modo === 'nota' ? 'Ler a nota' : itemAlvo ? 'Conferir item ' + itemAlvo.n_item : 'Leitor';
  $('#leitor-manual').placeholder = modo === 'nota' ? 'Ou digite o número da nota' : 'Ou digite o código';
  const host = $('#leitor-video'); host.innerHTML = '';
  try { S.leitor = await startScanner(host, aoLer, modo === 'nota' ? 2 : 1); }
  catch (e) { $('#leitor-msg').textContent = 'Câmera indisponível' + (e && (e.message || e.name) ? ' (' + (e.message || e.name) + ')' : typeof e === 'string' ? ' (' + e + ')' : '') + '. Libere a câmera ou digite o código abaixo.'; $('#leitor-msg').className = 'leitor-msg erro'; }
}
function pararLeitor() { S.leitorItemId = null; if (S.leitor) { S.leitor.stop(); S.leitor = null; } const ov = $('#leitor'); if (ov) ov.hidden = true; }
function msgLeitor(t, tipo) { const m = $('#leitor-msg'); m.textContent = t; m.className = 'leitor-msg ' + (tipo || ''); }

async function conferirCodigoItem(code, origem) {
  if (S.leitorOcupado || !S.nota || S.sheet) return;
  const item = S.nota.itens.find((i) => i.id === S.leitorItemId);
  if (!item) return;
  S.leitorOcupado = true;
  try {
    const r = await tentar(() => api.buscar(code));
    if (r === undefined) return;
    const exact = r.filter((p) => p.via === 'ean' || p.via === 'de_para' || (origem === 'manual' && p.via === 'codigo_interno'));
    const codes = [...new Set(exact.map((p) => p.codigo_interno))];
    if (codes.length > 1) { feedback(false); msgLeitor('Código ligado a mais de um produto. Confira manualmente.' + await avisarRepetido(code), 'erro'); return; }
    if (!codes.length) { feedback(false); msgLeitor('Este produto não consta na loja. Item não contado.', 'erro'); if (!item.codigo_interno) { pararLeitor(); sheetVincular({ itemId: item.id, ean: code }); toast('Este produto não consta na loja. Vincule ou marque como produto novo.', 'erro'); } return; }
    if (item.codigo_interno && item.codigo_interno !== codes[0]) { feedback(false); msgLeitor('Código pertence a outro produto da loja: ' + codes[0] + '. Item ' + item.n_item + ' não contado.', 'erro'); return; }
    if (item.ean && item.ean !== code && item.codigo_interno !== codes[0]) { feedback(false); msgLeitor('Código diferente do item da nota. Item não contado.', 'erro'); return; }
    if (!item.codigo_interno) { feedback(true); msgLeitor('Produto encontrado na loja: ' + codes[0] + '. Vincule ao item ' + item.n_item + '.', 'ok'); pararLeitor(); sheetVincular({ itemId: item.id, ean: code, produto: exact[0] }); toast('Produto encontrado na loja. Confirme o vínculo com este item.'); return; }
    const before = Number(item.qtd_conferida);
    await mudarQtd(item.id, 1);
    if (Number(item.qtd_conferida) === before) return;
    feedback(true); msgLeitor('Produto exato: ' + codes[0] + '. Item ' + item.n_item + ': ' + fq(item.qtd_conferida) + ' / ' + fq(item.qtd_xml) + '.', 'ok');
  } finally { S.leitorOcupado = false; }
}

async function aoLer(code, origem = 'scanner') {
  if (S.leitorModo === 'nota') return abrirPorChave(code);
  if (S.leitorItemId) return conferirCodigoItem(code, origem);
  if (!S.nota || S.sheet) return;
  const itens = S.nota.itens;
  const porEan = (c) => itens.filter((i) => i.ean === c || (i.produto && i.produto.ean_principal === c));
  let cand = origem === 'manual' ? [] : porEan(code);
  if (new Set(cand.map((i) => i.codigo_interno || 'item:' + i.id)).size > 1) {
    feedback(false); msgLeitor('Código encontrado em mais de um item da nota. Escolha o item manualmente.' + await avisarRepetido(code), 'erro');
    return;
  }
  let produto = null;
  if (!cand.length) {
    msgLeitor('Procurando ' + code + '…');
    const r = await tentar(() => api.buscar(code));
    if (r === undefined) return;
    const exatos = r.filter((p) => p.via !== 'texto');
    const internos = exatos.filter((p) => p.via === 'codigo_interno');
    const barras = exatos.filter((p) => p.via === 'ean' || p.via === 'de_para');
    const matches = origem === 'manual' && internos.length ? internos : barras.length ? barras : internos;
    if (new Set(matches.map((p) => p.codigo_interno)).size > 1) {
      feedback(false); msgLeitor('Código de barras ligado a mais de um produto. Selecione o item manualmente.' + await avisarRepetido(code), 'erro');
      return;
    }
    if (!matches.length && r.length) {
      feedback(false); msgLeitor('Sem código exato. Confira o produto pela busca manual.', 'aviso');
      return;
    }
    if (matches.length) {
      produto = matches[0];
      cand = itens.filter((i) => i.codigo_interno === produto.codigo_interno);
    }
  }
  if (!cand.length) {
    feedback(false); S.foraSeguidos += 1;
    msgLeitor(produto ? 'Produto ' + produto.codigo_interno + ' não está nesta nota!' : 'Código ' + code + ' não está nesta nota!', 'erro');
    // an unlinked item (no barcode in the XML) may still be this product, so linking stays possible while any is left
    const semVinculo = itens.some((i) => !i.codigo_interno && !i.produto_novo);
    if ((produto && !semVinculo) || S.foraSeguidos >= 2) sheetForaDaNota({ ean: code, produto, podeVincular: semVinculo });
    else sheetVincular({ ean: code, produto, deScan: true });
    return;
  }
  S.foraSeguidos = 0;
  const item = cand.find((i) => Number(i.qtd_conferida) < Number(i.qtd_xml)) || cand[0];
  if (!item.codigo_interno && !item.produto_novo) {
    // EAN matches the XML item but item has no internal code yet: count it, then ask for the link.
    feedback(true); await mudarQtd(item.id, 1);
    msgLeitor('Item ' + item.n_item + ' contado. Falta vincular ao código da loja.', 'aviso');
    sheetVincular({ itemId: item.id, ean: code });
    if (origem !== 'manual') { const aviso = await avisarRepetido(code); if (aviso) toast('Código de barras em mais de um produto da loja.' + aviso, 'erro'); }
    return;
  }
  feedback(true);
  await mudarQtd(item.id, 1);
  const st = statusItem(item);
  const msg = (item.codigo_interno ? item.codigo_interno : 'Item ' + item.n_item) + '  ' + fq(item.qtd_conferida) + ' / ' + fq(item.qtd_xml) + ' ' + item.unidade + (st.qtd === 'sobra' ? '  — PASSOU DA NOTA!' : '');
  msgLeitor(msg, st.qtd === 'sobra' ? 'erro' : 'ok');
  if (st.qtd === 'sobra') feedback(false);
  // Counted straight from the invoice, without the search: warn if the barcode also belongs to another product.
  if (origem !== 'manual' && !produto) {
    const r = await api.buscar(code).catch(() => []);
    if (r.some((p) => (p.via === 'ean' || p.via === 'de_para') && p.codigo_interno !== item.codigo_interno)) {
      msgLeitor(msg + ' — código também é de outro produto, confira!' + await avisarRepetido(code), st.qtd === 'sobra' ? 'erro' : 'aviso');
    }
  }
}

/* ---------- photo of a new product ---------- */
async function salvarFoto(id, file) {
  toast('Enviando foto…');
  const ok = await tentar(async () => {
    const img = await createImageBitmap(file); // shrink before upload: phone photos are several MB
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
    await api.salvarFoto(id, blob); return true;
  });
  if (!ok) return;
  toast('Foto salva.'); await recarregarNota();
}

/* ---------- copy ---------- */
async function copiar(txt) {
  try { await navigator.clipboard.writeText(txt); }
  catch (_) { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
  toast('Copiado: ' + (txt.includes('\n') ? txt.split('\n').length + ' códigos' : txt.length > 40 ? 'texto' : txt));
}

/* ---------- events ---------- */
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = b.dataset.id != null ? (DEMO ? Number(b.dataset.id) || b.dataset.id : Number(b.dataset.id)) : null;
  if (a === 'login-email') telaLogin('email');
  else if (a === 'login-voltar') telaLogin();
  else if (a === 'login-apple' || a === 'login-google') toast('Este login chega em breve. Use "Continuar com e-mail".');
  else if (a === 'report-open') openReport();
  else if (a === 'abrir') location.hash = '#nota=' + encodeURIComponent(b.dataset.id);
  else if (a === 'abrir-chegando') { b.disabled = true; await abrirAchada(S.chegando.find((n) => n.chave_nfe === b.dataset.chave)); b.disabled = false; }
  else if (a === 'colar') { if (S.escritorio || S.xml) sheetColar(); }
  else if (a === 'salvar-xml') { if (!S.escritorio && !S.xml) return; const x = $('#xml-txt').value; if (!x.trim()) return toast('Cole o XML primeiro.', 'erro'); salvarXml(x); }
  else if (a === 'fechar') fecharSheet();
  else if (a === 'filtro') { S.filtro = b.dataset.f; render(); }
  else if (a === 'qtd') mudarQtd(id, Number(b.dataset.d));
  else if (a === 'tudo') { const i = S.nota.itens.find((x) => x.id === id); if (i) mudarQtd(id, Number(i.qtd_xml) - Number(i.qtd_conferida)); }
  else if (a === 'vincular') sheetVincular({ itemId: id });
  else if (a === 'vinc-prod') confirmarVinculo(b.dataset.cod, b);
  else if (a === 'novo') marcarNovo();
  else if (a === 'copiar') copiar(b.dataset.cod);
  else if (a === 'grupo') sheetGrupo(id);
  else if (a === 'copiar-todos') { const c = S.nota.itens.map((i) => i.codigo_interno || '').join('\n'); copiar(c); }
  else if (a === 'recarregar') recarregarNota();
  else if (a === 'repetidos') location.hash = '#repetidos';
  else if (a === 'vencendo') location.hash = '#vencendo';
  else if (a === 'vence-recarregar') { S.vencendo = null; render(); carregarVencendo(); }
  else if (a === 'vence-tem') responderVence(b, true);
  else if (a === 'vence-acabou') responderVence(b, false);
  else if (a === 'validade') sheetValidade(id);
  else if (a === 'tirar-validade') salvarValidade(null, b);
  else if (a === 'rep-recarregar') { S.repetidos = null; render(); carregarRepetidos(); }
  else if (a === 'rep-inativar') sheetInativar(b.dataset.ean, b.dataset.cod);
  else if (a === 'rep-fica') mudarRepetido(b, () => api.inativarRepetido(b.dataset.ean, b.dataset.cod, b.dataset.fica), 'O app agora usa o ' + b.dataset.fica + '. Falta inativar o ' + b.dataset.cod + ' no HighSoft.');
  else if (a === 'rep-diferentes') mudarRepetido(b, () => api.repetidoDiferentes(b.dataset.ean), 'Anotado. Falta corrigir o código de barras no HighSoft.');
  else if (a === 'rep-feito') mudarRepetido(b, () => api.repetidoFeito(b.dataset.ean), 'Pronto, saiu da lista.');
  else if (a === 'terminar') {
    const c = contagem(S.nota.itens);
    const aviso = c.conf < c.total ? `Atenção: ${c.total - c.conf} item(ns) não batem com a nota.\n\n` : '';
    if (!confirm(aviso + 'Terminar a conferência desta nota?')) return;
    if (await tentar(async () => { await api.terminarConferencia(S.nota.id); return true; })) { toast('Conferência terminada. O escritório já pode ver.'); await recarregarNota(); }
  }
  else if (a === 'lancada' && S.escritorio) {
    const c = contagem(S.nota.itens);
    const aviso = c.vinc < c.total || c.conf < c.total ? `Atenção: ${c.total - c.vinc} item(ns) sem vínculo e ${c.total - c.conf} com quantidade diferente.\n\n` : '';
    if (!confirm(aviso + 'Marcar esta nota como lançada no HighSoft? Ela sai da fila.')) return;
    if (await tentar(async () => { await api.marcarLancada(S.nota.id); return true; })) { toast('Nota marcada como lançada.'); location.hash = ''; }
  }
  else if (a === 'ler-item') abrirLeitor('produto', id);
  else if (a === 'ler-nota') abrirLeitor('nota');
  else if (a === 'digitar-nota') sheetDigitarNota();
  else if (a === 'abrir-digitada') abrirDigitada();
  else if (a === 'ler-nota-certa') { fecharSheet(); pararLeitor(); S.lerNotaDepois = true; if (location.hash) location.hash = ''; else rota(); }
  else if (a === 'vincular-mesmo') { const o = S.sheet.opts; fecharSheet(); sheetVincular({ ean: o.ean, produto: o.produto, deScan: true }); }
  else if (a === 'fechar-leitor') pararLeitor();
  else if (a === 'manual') { const v = $('#leitor-manual').value.trim(); if (v) { $('#leitor-manual').value = ''; aoLer(v, 'manual'); } }
  else if (a === 'reset-demo') { if (confirm('Apagar os dados de demonstração e recomeçar?')) { api.resetar(); location.hash = ''; rota(); } }
  else if (a === 'sair' || a === 'esqueci-pin') sairDoCelular();
});
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'busca-q') buscarDebounced(ev.target.value);
  if (ev.target.id === 'chegando-q') { const q = norm(ev.target.value.trim()); document.querySelectorAll('[data-busca]').forEach((el) => { el.hidden = !el.dataset.busca.includes(q); }); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.id === 'leitor-manual') { ev.preventDefault(); $('[data-act="manual"]').click(); }
  if (ev.key === 'Enter' && (ev.target.id === 'nf-num' || ev.target.id === 'nf-ult4')) { ev.preventDefault(); abrirDigitada(); }
  if (ev.key === 'Escape' && S.sheet) fecharSheet();
});
document.addEventListener('change', async (ev) => {
  if (ev.target.id === 'leitor-foto' && ev.target.files[0]) {
    const f = ev.target.files[0]; ev.target.value = '';
    msgLeitor('Lendo a foto…');
    const code = await tentar(() => lerFoto(f));
    if (code) return aoLer(code);
    pararLeitor(); await abrirLeitor(S.leitorModo, S.leitorItemId); // the camera app may have frozen the live video
    return msgLeitor('A foto não deu leitura. Tire outra, com o código inteiro e nítido.', 'erro');
  }
  if (ev.target.id === 'grupo-sel') return escolherGrupo(Number(ev.target.value || -1));
  if (ev.target.dataset.foto && ev.target.files[0]) return salvarFoto(Number(ev.target.dataset.foto), ev.target.files[0]);
  if (ev.target.id === 'notinha') { const f = ev.target.files[0]; ev.target.value = ''; return f && S.escritorio ? lerNotinha(f) : undefined; }
  if (ev.target.id !== 'arquivo' || !ev.target.files[0] || (!S.escritorio && !S.xml)) return;
  const f = ev.target.files[0]; ev.target.value = '';
  salvarXml(await f.text());
});
document.addEventListener('submit', async (ev) => {
  if (ev.target.id === 'form-report') {
    ev.preventDefault();
    const f = new FormData(ev.target), button = ev.target.querySelector('[type="submit"]'); button.disabled = true; button.textContent = 'Enviando…';
    const result = await tentar(() => api.sendReport(f.get('kind'), String(f.get('description')).trim(), f.get('impact'), String(f.get('attempted')).trim(), String(f.get('expected')).trim()));
    button.disabled = false; button.textContent = 'Enviar relato';
    if (result !== undefined) { button.textContent = '✔ Enviado'; button.classList.add('pulso'); await new Promise((r) => setTimeout(r, 230)); fecharSheet(); toast(DEMO ? 'Relato de demonstração. Nada foi enviado.' : 'Relato enviado ao Painel Talento.'); }
    return;
  }
  if (ev.target.id === 'form-pin') { ev.preventDefault(); return enviarPin(ev.target); }
  if (ev.target.id === 'form-validade') { ev.preventDefault(); return salvarValidade($('#val-data').value, ev.target.querySelector('[type="submit"]')); }
  if (ev.target.id === 'form-notinha') { ev.preventDefault(); return salvarNotinha(ev.target); }
  if (ev.target.id !== 'form-login') return;
  ev.preventDefault(); const fd = new FormData(ev.target);
  if (await tentar(async () => { await api.entrar(fd.get('email'), fd.get('senha')); localStorage.removeItem(PK); localStorage.setItem(MK, 'email'); return true; })) rota();
});
$('#voltar').addEventListener('click', () => { location.hash = ''; });
window.addEventListener('hashchange', rota);

if (DEMO) $('#demo').hidden = false;
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
rota();
