// Data layer. Two backends with the same API:
//  - Supabase REST/RPC (contract in schema.sql), no libraries, same pattern as Entregas.
//  - DEMO: localStorage + sample catalog, used when config.js has demo:true or no keys.
import { parseNFe } from './nfe.js?v=5';

const CFG = window.TALENTO_CFG || {};
export const DEMO = !!CFG.demo || !CFG.supabaseUrl || !CFG.anonKey;
export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const DEMO_GRUPOS = [
  { cod_grupo: '10', grupo: 'HIDRÁULICA', cod_subgrupo: '1', subgrupo: 'TUBOS' },
  { cod_grupo: '2', grupo: 'DECORAÇÃO', cod_subgrupo: '15', subgrupo: 'VASOS' },
];

/* ---------------- Supabase ---------------- */
const SK = 'conf-sessao';
let sess = null;
try { sess = JSON.parse(localStorage.getItem(SK) || 'null'); } catch (_) { sess = null; }
// Ends the session on the server too. The token lasts 1h: when it expired, renew once just to be able to end it (same as the Portal).
export async function encerrar(s) {
  if (!s) return true;
  const post = (path, token, body) => fetch(CFG.supabaseUrl + '/auth/v1/' + path, { method: 'POST', keepalive: true, headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  try {
    const r = await post('logout?scope=local', s.access_token);
    if (r.ok || r.status === 404) return true;
    if (r.status !== 401 && r.status !== 403) return false;
    const n = await post('token?grant_type=refresh_token', CFG.anonKey, { refresh_token: s.refresh_token });
    if (!n.ok) return n.status === 400 || n.status === 401; // refresh token refused: the session is already over
    return (await post('logout?scope=local', (await n.json()).access_token)).ok;
  } catch (_) { return false; }
}
const saveSess = (s) => { sess = s; if (s) localStorage.setItem(SK, JSON.stringify(s)); else localStorage.removeItem(SK); };

async function auth(grant, body) {
  const r = await fetch(CFG.supabaseUrl + '/auth/v1/token?grant_type=' + grant, { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(grant === 'password' ? 'Login não aceito.' : 'Sessão expirada. Entre de novo.');
  saveSess(await r.json());
}
async function rest(path, opt = {}, retry = true) {
  const headers = Object.assign({ apikey: CFG.anonKey, Authorization: 'Bearer ' + (sess ? sess.access_token : CFG.anonKey), 'Content-Type': 'application/json' }, opt.headers || {});
  const r = await fetch(CFG.supabaseUrl + path, Object.assign({}, opt, { headers }));
  if (r.status === 401 && sess && retry) {
    try { await auth('refresh_token', { refresh_token: sess.refresh_token }); } catch (e) { saveSess(null); throw e; }
    return rest(path, opt, false);
  }
  if (!r.ok) {
    const t = await r.text(); let m; try { m = JSON.parse(t); } catch (_) { m = {}; }
    throw new Error(m.code === 'P0001' ? m.message : 'Servidor respondeu ' + r.status + ': ' + t.slice(0, 160)); // P0001 = our own sentence, written for the user
  }
  const body = await r.text();
  return body ? JSON.parse(body) : null;
}
const rpc = (fn, args) => rest('/rest/v1/rpc/' + fn, { method: 'POST', body: JSON.stringify(args) });

const FOTOS = 'conferencia-fotos';
const remote = {
  logado: () => !!sess,
  usuarioId: () => sess?.user?.id || null,
  entrar: (email, senha) => auth('password', { email, password: senha }),
  sair() { let s = sess; try { s = JSON.parse(localStorage.getItem(SK) || 'null'); } catch (_) {} saveSess(null); return encerrar(s); }, // Trocas may have renewed the shared session
  temAcesso: () => rpc('pode_conferir', {}),
  ehEscritorio: () => rpc('eh_escritorio', {}),
  ehXml: () => rpc('eh_xml', {}),
  sendReport: (kind, description, impact, attempted, expected) => rpc('send_receiving_report', { p_kind: kind, p_description: description, p_impact: impact, p_attempted_action: attempted || null, p_expected_result: expected || null }),
  listarEnviadas: () => rest('/rest/v1/notas_recebimento?select=id,numero,fornecedor,cnpj_fornecedor,emitida_em,criado_em&order=criado_em.desc&limit=50'),
  listarNotas: () => rest('/rest/v1/notas_fila?select=*&order=criado_em.desc'),
  async notaPorChave(chave) {
    const [n] = await rest('/rest/v1/notas_recebimento?chave_nfe=eq.' + encodeURIComponent(chave) + '&select=id,numero,serie,fornecedor,status');
    return n || null;
  },
  async carregarNota(id) {
    const [n] = await rest('/rest/v1/notas_recebimento?id=eq.' + encodeURIComponent(id) + '&select=*');
    const itens = await rest('/rest/v1/notas_recebimento_itens?nota_id=eq.' + encodeURIComponent(id) + '&select=*,produto:produtos(descricao,marca,ean_principal)&order=n_item.asc');
    const paths = itens.map((i) => i.foto_path).filter(Boolean);
    if (paths.length) {
      const urls = await rest('/storage/v1/object/sign/' + FOTOS, { method: 'POST', body: JSON.stringify({ expiresIn: 3600, paths }) });
      itens.forEach((i) => { const u = urls.find((x) => x.path === i.foto_path); if (u && u.signedURL) i.foto_url = CFG.supabaseUrl + '/storage/v1' + u.signedURL; });
    }
    return n ? Object.assign(n, { itens }) : null;
  },
  gruposDaNota: (nota) => rpc('grupos_da_nota', { nota }),
  regrasFiscais: () => rest('/rest/v1/regras_fiscais?select=*'),
  listarGrupos: () => rest('/rest/v1/grupos_lista?select=*&order=grupo.asc,subgrupo.asc'),
  escolherGrupo: (item, cod_grupo, cod_subgrupo) => rest('/rest/v1/notas_recebimento_itens?id=eq.' + encodeURIComponent(item), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ cod_grupo, cod_subgrupo }) }),
  async salvarFoto(item, blob) {
    const path = item + '/' + Date.now() + '.jpg'; // new name each time: bucket has no overwrite/delete
    await rest('/storage/v1/object/' + FOTOS + '/' + path, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    await rest('/rest/v1/notas_recebimento_itens?id=eq.' + encodeURIComponent(item), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ foto_path: path, atualizado_em: new Date().toISOString() }) });
  },
  salvarXml: (xml) => rpc('salvar_nota_xml', { nota: parseNFe(xml) }),
  // XMLs downloaded by HighSoft: migration conferencia_xml_chegando
  listarChegando: () => rpc('listar_xml_chegando', {}),
  async abrirChegando(chave) { const xml = await rpc('xml_chegando', { p_chave: chave }); return xml ? remote.salvarXml(xml) : null; },
  buscar: (q) => rpc('buscar_produto_conferencia', { q, limite: 30 }),
  lerNotinha: (imagem) => rest('/functions/v1/ler-notinha', { method: 'POST', body: JSON.stringify({ imagem, tipo: 'image/jpeg' }) }),
  salvarNotinha: (nota) => rpc('salvar_nota_papel', { nota }),
  leitura: (item, delta) => rpc('registrar_leitura', { item, delta }),
  vincular: (item, codigo, ean) => rpc('vincular_item', { item, codigo, ean_lido: ean || null }),
  async marcarNovo(item, ean) {
    await rpc('marcar_produto_novo', { item });
    // keep the scanned barcode for the office, never overwriting the one from the XML
    if (ean) await rest('/rest/v1/notas_recebimento_itens?ean=is.null&id=eq.' + encodeURIComponent(item), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ean }) });
  },
  terminarConferencia: (nota) => rpc('terminar_conferencia', { nota }),
  // repeated barcodes: migration conferencia_codigos_repetidos
  avisarRepetido: (ean, nota) => rpc('avisar_codigo_repetido', { p_ean: ean, p_nota: nota }),
  listarRepetidos: () => rpc('listar_codigos_repetidos', {}),
  inativarRepetido: (ean, codigo, fica) => rpc('inativar_codigo_repetido', { p_ean: ean, p_codigo: codigo, p_fica: fica }),
  repetidoDiferentes: (ean) => rpc('codigo_repetido_diferentes', { p_ean: ean }),
  repetidoFeito: (ean) => rpc('codigo_repetido_feito', { p_ean: ean }),
  // expiry dates: migration conferencia_validades
  validadesDaNota: (nota) => rpc('validades_da_nota', { p_nota: nota }),
  salvarValidade: (item, validade) => rpc('salvar_validade', { p_item: item, p_validade: validade }),
  listarVencendo: () => rpc('listar_vencendo', {}),
  responderValidade: (item, aindaTem) => rpc('responder_validade', { p_item: item, p_ainda_tem: aindaTem }),
  marcarLancada: (id) => rest('/rest/v1/notas_recebimento?id=eq.' + encodeURIComponent(id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'lancada', lancada_em: new Date().toISOString() }) }),
};

/* ---------------- DEMO ---------------- */
const DK = 'conf-demo-v4'; // v4: sample expiry dates
const SAMPLE_PRODUTOS = [
  ['10231', 'TUBO PVC SOLDAVEL 50MM 6M', 'TIGRE', '7891960805013', 'BR'],
  ['10232', 'TUBO PVC SOLDAVEL 25MM 6M', 'TIGRE', '7891960805006', 'BR'],
  ['10240', 'JOELHO 90 SOLDAVEL 50MM', 'TIGRE', '7891960010127', 'UN'],
  ['10241', 'JOELHO 90 SOLDAVEL 25MM', 'TIGRE', '7891960010103', 'UN'],
  ['10310', 'TUBO ESGOTO 100MM 6M', 'AMANCO', '7891234500019', 'BR'],
  ['20110', 'CIMENTO CP II 50KG', 'VOTORAN', '7896097800017', 'SC'],
  ['20115', 'ARGAMASSA AC-I 20KG', 'QUARTZOLIT', '7891458000108', 'SC'],
  ['30500', 'TORNEIRA JARDIM 1/2 METAL', 'DOCOL', '7891234567001', 'UN'],
  ['30510', 'REGISTRO GAVETA 3/4', 'DOCOL', '7891234567018', 'UN'],
  ['40001', 'COLA PVC 175G', 'TIGRE', '7891960700011', 'UN'],
  ['20990', 'CIMENTO VOTORAN CP-II SACO 50KG', '', '7896097800017', 'SC'],
  ['50101', 'DISCO FLAP GRAO 40 115X22MM', 'MODELO', '7890000000017', 'UN'],
  ['50347', 'DISCO DESBASTE FLAP GRAO 40 115X22', 'MODELO', '7890000000017', 'UN'],
  ['60010', 'TELHA TRANSPARENTE 2,13 X 0,50', '', '60010001', 'UN'],
  ['60755', 'BATEDEIRA 220V PRETA 2 TIGELAS', '', '60010001', 'UN'],
  ['60760', 'BATEDEIRA PRETA 220V C/ 2 TIGELAS', '', '60010001', 'UN'],
].map(([codigo_interno, descricao, marca, ean_principal, unidade]) => ({ codigo_interno, descricao, marca, ean_principal, unidade }));

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42261200000000000191550010000123451000012340" versao="4.00">
<ide><nNF>12345</nNF><serie>1</serie><dhEmi>2026-12-09T14:10:00-03:00</dhEmi></ide>
<emit><CNPJ>00000000000191</CNPJ><xNome>DISTRIBUIDORA EXEMPLO LTDA</xNome></emit>
<det nItem="1"><prod><cProd>TG-50-6</cProd><cEAN>7891960805013</cEAN><xProd>TUBO SOLD 50MM 6M TIGRE</xProd><NCM>39172300</NCM><uCom>BR</uCom><qCom>10.0000</qCom><vUnCom>58.90</vUnCom></prod></det>
<det nItem="2"><prod><cProd>TG-J90-50</cProd><cEAN>7891960010127</cEAN><xProd>JOELHO 90G SOLD 50 TIGRE</xProd><NCM>39174090</NCM><uCom>UN</uCom><qCom>24.0000</qCom><vUnCom>3.10</vUnCom></prod></det>
<det nItem="3"><prod><cProd>DC-TJ12</cProd><cEAN>SEM GTIN</cEAN><xProd>TORN JARDIM 1/2 MET DOCOL</xProd><NCM>84818019</NCM><uCom>PC</uCom><qCom>6.0000</qCom><vUnCom>32.00</vUnCom></prod></det>
<det nItem="4"><prod><cProd>QZ-ACI20</cProd><cEAN>7899999000017</cEAN><xProd>ARGAM ACI CINZA 20KG</xProd><NCM>32149000</NCM><uCom>SC</uCom><qCom>30.0000</qCom><vUnCom>17.50</vUnCom></prod></det>
<det nItem="5"><prod><cProd>NV-0001</cProd><cEAN>7899999000024</cEAN><xProd>CAIXA DAGUA 500L POLIETILENO</xProd><NCM>39251000</NCM><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>289.00</vUnCom></prod></det>
</infNFe></NFe></nfeProc>`;
// second note, already loaded but truck not arrived: tests that the depot can't open the wrong one
const SAMPLE_XML_2 = `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42261211222333000181550010000007781000077809" versao="4.00">
<ide><nNF>778</nNF><serie>1</serie><dhEmi>2026-12-10T09:00:00-03:00</dhEmi></ide>
<emit><CNPJ>11222333000181</CNPJ><xNome>FERRAGENS MODELO LTDA</xNome></emit>
<det nItem="1"><prod><cProd>CP2-50</cProd><cEAN>7896097800017</cEAN><xProd>CIMENTO CP II 50KG</xProd><NCM>25232910</NCM><uCom>SC</uCom><qCom>40.0000</qCom><vUnCom>36.00</vUnCom></prod></det>
<det nItem="2"><prod><cProd>COLA175</cProd><cEAN>7891960700011</cEAN><xProd>ADESIVO PVC 175G</xProd><NCM>35069190</NCM><uCom>UN</uCom><qCom>12.0000</qCom><vUnCom>9.80</vUnCom></prod></det>
</infNFe></NFe></nfeProc>`;

const DEMO_CHEGANDO = [['42261233444555000166550010000004561000045604', '33444555000166', 'TINTAS EXEMPLO LTDA', '456'], ['42261244555666000177550010000009991000099903', '44555666000177', 'FERRO E ACO MODELO SA', '999']].map(([chave, cnpj, nome, num]) =>
  SAMPLE_XML_2.replace(/NFe\d{44}/, 'NFe' + chave).replace('<nNF>778<', `<nNF>${num}<`).replace('11222333000181', cnpj).replace('FERRAGENS MODELO LTDA', nome));

const emDias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); }; // yyyy-mm-dd, local
const demoValidades = () => [['20110', -4, -80, 30, 6], ['40001', 25, -300, 24, 11], ['20115', 80, -200, 40, 52], ['10231', 400, -10, 10, 18]].map(([cod, vence, veio, qtd, estoque], k) =>
  ({ item_id: 'v' + k, codigo_interno: cod, validade: emDias(vence), criado_em: emDias(veio), numero: String(9001 + k), fornecedor: 'FORNECEDOR EXEMPLO LTDA', qtd, estoque, estoque_data: emDias(-1), visto_em: null }));
function avisarEm(v) { // same rule as listar_vencendo(): 3 months before, or half of the life left when received if shorter
  const val = new Date(v.validade + 'T00:00'), tres = new Date(val), veio = new Date(v.criado_em + 'T00:00'); tres.setMonth(tres.getMonth() - 3);
  return Math.max(tres, val - (val - veio) / 2);
}
function dLoad() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(DK) || 'null'); } catch (_) { s = null; }
  if (!s) { s = { produtos: SAMPLE_PRODUTOS, dePara: [], notas: [], seq: 1, repetidos: [{ ean: '7890000000017', codigos: ['50101', '50347'], ficou: {}, status: 'aberto', nota_numero: '12345', fornecedor: 'FORNECEDOR EXEMPLO LTDA' }], validades: demoValidades() }; dSave(s); demo.salvarXml(SAMPLE_XML, s); demo.salvarXml(SAMPLE_XML_2, s); }
  return s;
}
function dSave(s) { localStorage.setItem(DK, JSON.stringify(s)); }
const prodDe = (s, cod) => s.produtos.find((p) => p.codigo_interno === cod) || null;
const comProduto = (s, i) => Object.assign({}, i, { produto: i.codigo_interno ? prodDe(s, i.codigo_interno) : null });
const ativosDoEan = (s, ean) => [...new Set([...s.produtos.filter((p) => p.ean_principal === ean).map((p) => p.codigo_interno), ...s.dePara.filter((d) => d.ean === ean).map((d) => d.codigo_interno)])].filter((c) => prodDe(s, c) && prodDe(s, c).ativo !== false);
function casoRepetido(s, ean) { // one record per barcode; codes stay listed after being deactivated
  let c = s.repetidos.find((x) => x.ean === ean);
  if (!c) { c = { ean, codigos: [], ficou: {}, status: 'aberto' }; s.repetidos.push(c); }
  c.codigos = [...new Set([...c.codigos, ...ativosDoEan(s, ean)])];
  return c;
}
const delay = (v) => new Promise((ok) => setTimeout(() => ok(v), 60));

const demo = {
  logado: () => true,
  usuarioId: () => /[?&]deposito=1/.test(location.search) ? 'demo-deposito' : 'demo-escritorio',
  entrar: async () => {},
  sair: async () => true,
  temAcesso: async () => true,
  ehEscritorio: async () => !/[?&]deposito=1/.test(location.search),
  sendReport: async () => 'demo-only',
  ehXml: async () => /[?&]xml=1/.test(location.search), // demo: add ?xml=1 to see the send-only screen
  async listarEnviadas() { return dLoad().notas.map((n) => ({ id: n.id, numero: n.numero, fornecedor: n.fornecedor, cnpj_fornecedor: n.cnpj_fornecedor, emitida_em: n.emitida_em, criado_em: n.criado_em })).reverse(); },
  async listarNotas() {
    const s = dLoad();
    return delay(s.notas.filter((n) => n.status !== 'lancada').map((n) => Object.assign({}, n, {
      itens: undefined,
      total_itens: n.itens.length,
      vinculados: n.itens.filter((i) => i.codigo_interno || i.produto_novo).length,
      conferidos: n.itens.filter((i) => i.qtd_conferida >= i.qtd_xml).length,
    })).sort((a, b) => (a.criado_em < b.criado_em ? 1 : -1)));
  },
  async notaPorChave(chave) {
    const n = dLoad().notas.find((x) => x.chave_nfe === chave);
    return delay(n ? { id: n.id, numero: n.numero, serie: n.serie, fornecedor: n.fornecedor, status: n.status } : null);
  },
  async carregarNota(id) {
    const s = dLoad(); const n = s.notas.find((x) => x.id === id);
    return delay(n ? Object.assign({}, n, { itens: n.itens.map((i) => comProduto(s, i)) }) : null);
  },
  async salvarXml(xml, s0) {
    const s = s0 || dLoad(); const nf = parseNFe(xml);
    const ja = s.notas.find((n) => nf.chave_nfe && n.chave_nfe === nf.chave_nfe);
    if (ja) return ja.id;
    const id = 'demo-' + Date.now().toString(36) + '-' + s.seq;
    const itens = nf.itens.map((i) => {
      const dp = s.dePara.find((d) => d.cnpj_fornecedor === nf.cnpj_fornecedor && d.codigo_produto_fornecedor === i.codigo);
      const iguais = i.ean ? ativosDoEan(s, i.ean) : [], de = iguais.length === 1 && prodDe(s, iguais[0]);
      return { id: s.seq++, nota_id: id, n_item: i.n_item, codigo_produto_fornecedor: i.codigo, ean: i.ean, descricao: i.descricao, ncm: i.ncm, unidade: i.unidade, cfop_xml: i.cfop, cst_xml: i.cst, qtd_xml: i.qtd, valor_unit: i.valor_unit, qtd_conferida: 0, codigo_interno: dp ? dp.codigo_interno : de ? de.codigo_interno : null, produto_novo: false, vinculo_origem: dp ? 'auto_de_para' : de ? 'auto_ean' : null };
    });
    s.notas.push({ id, chave_nfe: nf.chave_nfe, numero: nf.numero, serie: nf.serie, cnpj_fornecedor: nf.cnpj_fornecedor, fornecedor: nf.fornecedor, emitida_em: nf.emitida_em, volumes: nf.volumes, status: 'pendente', criado_em: new Date().toISOString(), itens });
    dSave(s); return id;
  },
  async listarChegando() { const s = dLoad(); return delay(DEMO_CHEGANDO.map((xml) => { const { itens, ...n } = parseNFe(xml); return Object.assign(n, { criado_em: n.emitida_em }); }).filter((n) => !s.notas.some((x) => x.chave_nfe === n.chave_nfe))); },
  async abrirChegando(chave) { const xml = DEMO_CHEGANDO.find((x) => x.includes('NFe' + chave)); return xml ? demo.salvarXml(xml) : null; },
  async lerNotinha() { // demo: fixed example reading; the paper total is 5.00 above the item sum so the warning shows
    const it = (qtd, codigo, descricao, preco) => ({ qtd, codigo_fornecedor: codigo, descricao, unidade: 'UN', preco_unit: preco, total: qtd * preco });
    return delay({ fornecedor: 'FORNECEDOR EXEMPLO LTDA', cnpj_fornecedor: '00000000000100', numero: '1001', data: '2026-12-10', total: 205.3, soma_conferida: false,
      itens: [it(10, 'EX-01', 'JOELHO 90 SOLDAVEL 50MM', 3.1), it(10, 'EX-02', 'JOELHO 90 SOLDAVEL 25MM', 1.8), it(6, 'EX-03', 'COLA PVC 175G', 9.8), it(2, 'EX-04', 'TORNEIRA JARDIM 1/2 METAL', 32), it(1, 'EX-05', 'REGISTRO GAVETA 3/4', 28.5)] });
  },
  async salvarNotinha(nota) { // demo: saved as already counted, so the scene ends in "conferidas, falta lançar"
    const s = dLoad(), id = 'demo-nt-' + Date.now().toString(36), cnpj = nota.cnpj_fornecedor || 'NOME:' + String(nota.fornecedor).toUpperCase();
    const itens = nota.itens.map((i, k) => {
      const cod = i.codigo_interno || null;
      if (cod) { const d = s.dePara.find((x) => x.cnpj_fornecedor === cnpj && x.codigo_produto_fornecedor === i.codigo); if (d) d.codigo_interno = cod; else s.dePara.push({ cnpj_fornecedor: cnpj, codigo_produto_fornecedor: i.codigo, ean: null, codigo_interno: cod }); }
      return { id: s.seq++, nota_id: id, n_item: k + 1, codigo_produto_fornecedor: i.codigo, ean: null, descricao: i.descricao, ncm: null, unidade: i.unidade, cfop_xml: null, cst_xml: null, qtd_xml: i.qtd, valor_unit: i.valor_unit, qtd_conferida: i.qtd, codigo_interno: cod, produto_novo: false, vinculo_origem: cod ? 'manual' : null };
    });
    s.notas.push({ id, chave_nfe: null, numero: nota.numero, serie: null, cnpj_fornecedor: cnpj, fornecedor: nota.fornecedor, emitida_em: nota.emitida_em || null, volumes: null, status: 'conferida', criado_em: new Date().toISOString(), itens });
    dSave(s); return delay(id);
  },
  async buscar(q) {
    const s = dLoad(); const t = String(q || '').trim();
    if (!t) return delay([]);
    const hits = [
      ...s.produtos.filter((p) => p.ativo !== false && p.ean_principal === t).map((p) => ({ codigo_interno: p.codigo_interno, via: 'ean', rank: 0 })),
      ...s.dePara.filter((d) => d.ean === t && prodDe(s, d.codigo_interno)?.ativo !== false).map((d) => ({ codigo_interno: d.codigo_interno, via: 'de_para', rank: 1 })),
      ...s.produtos.filter((p) => p.ativo !== false && p.codigo_interno === t).map((p) => ({ codigo_interno: p.codigo_interno, via: 'codigo_interno', rank: 2 })),
    ];
    if (hits.length) {
      const unique = [...new Map(hits.sort((a, b) => b.rank - a.rank).map((h) => [h.codigo_interno, h])).values()]
        .sort((a, b) => a.rank - b.rank || a.codigo_interno.localeCompare(b.codigo_interno));
      return delay(unique.map((h) => Object.assign({ via: h.via }, prodDe(s, h.codigo_interno))).slice(0, 30));
    }
    const w = norm(t).split(/\s+/).filter(Boolean);
    if (!w.length) return [];
    return delay(s.produtos.filter((p) => { const b = norm([p.codigo_interno, p.descricao, p.marca, p.ean_principal].join(' ')); return w.every((x) => b.includes(x)); })
      .sort((a, b) => (b.codigo_interno === t) - (a.codigo_interno === t) || a.descricao.length - b.descricao.length).slice(0, 30));
  },
  async leitura(itemId, delta) {
    const s = dLoad(); const n = s.notas.find((x) => x.itens.some((i) => i.id === itemId)); const i = n.itens.find((x) => x.id === itemId);
    i.qtd_conferida = Math.max(0, i.qtd_conferida + delta); if (n.status === 'pendente' || n.status === 'conferida') n.status = 'conferindo';
    dSave(s); return delay(i.qtd_conferida);
  },
  async vincular(itemId, codigo, ean) {
    const s = dLoad(); const n = s.notas.find((x) => x.itens.some((i) => i.id === itemId)); const i = n.itens.find((x) => x.id === itemId);
    Object.assign(i, { codigo_interno: codigo, produto_novo: false, vinculo_origem: 'manual' });
    const k = s.dePara.find((d) => d.cnpj_fornecedor === n.cnpj_fornecedor && d.codigo_produto_fornecedor === i.codigo_produto_fornecedor);
    const row = { cnpj_fornecedor: n.cnpj_fornecedor, codigo_produto_fornecedor: i.codigo_produto_fornecedor, ean: ean || i.ean || (k && k.ean) || null, codigo_interno: codigo };
    if (k) Object.assign(k, row); else s.dePara.push(row);
    dSave(s); return delay(null);
  },
  async marcarNovo(itemId, ean) {
    const s = dLoad(); s.notas.forEach((n) => n.itens.forEach((i) => { if (i.id === itemId) Object.assign(i, { produto_novo: true, codigo_interno: null, vinculo_origem: null, ean: i.ean || ean || null }); }));
    dSave(s); return delay(null);
  },
  async gruposDaNota(id) {
    const n = dLoad().notas.find((x) => x.id === id);
    return delay((n ? n.itens : []).map((i) => {
      const g = DEMO_GRUPOS.find((x) => x.cod_grupo === i.cod_grupo && x.cod_subgrupo === i.cod_subgrupo) || DEMO_GRUPOS[0];
      return Object.assign({ item_id: i.id, origem: i.codigo_interno ? 'cadastro' : i.cod_grupo ? 'escolhido' : 'sugerido' }, g);
    }));
  },
  async regrasFiscais() { return delay([{ ncm: '49019900', descricao: 'Livros (demonstração)', origem: 'a mesma da compra', cst_icms: '41', st: 'não tem', cfop_venda: '5.102', cst_pis: '06', cst_cofins: '06', dados_adicionais: 'Imune de ICMS - art. 150, VI, "d", CF/88.' }]); },
  async listarGrupos() { return delay(DEMO_GRUPOS); },
  async escolherGrupo(itemId, cod_grupo, cod_subgrupo) { const s = dLoad(); s.notas.forEach((n) => n.itens.forEach((i) => { if (i.id === itemId) Object.assign(i, { cod_grupo, cod_subgrupo }); })); dSave(s); return delay(null); },
  async terminarConferencia(id) { const s = dLoad(); const n = s.notas.find((x) => x.id === id); if (n) Object.assign(n, { status: 'conferida', conferida_em: new Date().toISOString(), conferida_por: 'Demonstração' }); dSave(s); return delay(null); },
  async marcarLancada(id) { const s = dLoad(); const n = s.notas.find((x) => x.id === id); if (n) n.status = 'lancada'; dSave(s); return delay(null); },
  async salvarFoto(itemId, blob) {
    const url = await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
    const s = dLoad(); s.notas.forEach((n) => n.itens.forEach((i) => { if (i.id === itemId) i.foto_url = url; }));
    dSave(s);
  },
  async avisarRepetido(ean, notaId) { // -> 'avisado' | 'ja_visto' (office already decided) | null (not repeated)
    const s = dLoad(); if (ativosDoEan(s, ean).length < 2) return delay(null);
    const c = casoRepetido(s, ean); if (c.status !== 'aberto') return delay('ja_visto');
    const n = s.notas.find((x) => x.id === notaId); if (n) Object.assign(c, { nota_numero: n.numero, fornecedor: n.fornecedor });
    dSave(s); return delay('avisado');
  },
  async listarRepetidos() {
    const s = dLoad(); // the copy below is never saved: listing must not create records
    new Set(s.produtos.map((p) => p.ean_principal).filter(Boolean)).forEach((e) => { if (ativosDoEan(s, e).length > 1) casoRepetido(s, e); });
    return delay(s.repetidos.filter((c) => c.status !== 'feito').map((c) => ({ ean: c.ean, status: c.status, diferentes: !!c.diferentes, nota_numero: c.nota_numero || null, fornecedor: c.fornecedor || null,
      produtos: c.codigos.map((k) => Object.assign({ ativo: true }, prodDe(s, k), { ficou: c.ficou[k] || null })) })));
  },
  async inativarRepetido(ean, codigo, fica) {
    const s = dLoad(), c = casoRepetido(s, ean), ativos = ativosDoEan(s, ean);
    if (codigo === fica || !ativos.includes(codigo) || !ativos.includes(fica)) throw new Error('Esta lista mudou. Atualize e tente de novo.');
    prodDe(s, codigo).ativo = false; c.ficou[codigo] = fica;
    s.dePara.forEach((d) => { if (d.codigo_interno === codigo) d.codigo_interno = fica; });
    s.notas.forEach((n) => { if (n.status !== 'lancada') n.itens.forEach((i) => { if (i.codigo_interno === codigo) i.codigo_interno = fica; }); });
    if (ativosDoEan(s, ean).length < 2) c.status = 'highsoft';
    dSave(s); return delay(null);
  },
  async repetidoDiferentes(ean) { const s = dLoad(); Object.assign(casoRepetido(s, ean), { diferentes: true, status: 'highsoft' }); dSave(s); return delay(null); },
  async repetidoFeito(ean) { const s = dLoad(); casoRepetido(s, ean).status = 'feito'; dSave(s); return delay(null); },
  async validadesDaNota(id) {
    const s = dLoad(), n = s.notas.find((x) => x.id === id);
    return delay((n ? n.itens : []).map((i) => ({ item_id: i.id, validade: s.validades.find((v) => v.item_id === i.id)?.validade || null, costuma_ter: !!i.codigo_interno && s.validades.some((v) => v.item_id !== i.id && v.codigo_interno === i.codigo_interno) })));
  },
  async salvarValidade(itemId, validade) {
    const s = dLoad(); s.validades = s.validades.filter((v) => v.item_id !== itemId);
    const n = s.notas.find((x) => x.itens.some((i) => i.id === itemId)), i = n.itens.find((x) => x.id === itemId);
    if (validade) s.validades.push({ item_id: itemId, codigo_interno: i.codigo_interno, descricao: i.descricao, validade, criado_em: emDias(0), numero: n.numero, fornecedor: n.fornecedor, qtd: i.qtd_conferida, unidade: i.unidade, estoque: null, visto_em: null });
    dSave(s); return delay(null);
  },
  async listarVencendo() {
    const s = dLoad(), hoje = new Date(emDias(0) + 'T00:00');
    return delay(s.validades.filter((v) => !v.acabou && hoje >= avisarEm(v)).map((v) => { const p = prodDe(s, v.codigo_interno) || {}; return Object.assign({}, v, { descricao: p.descricao || v.descricao, unidade: p.unidade || v.unidade, dias: Math.round((new Date(v.validade + 'T00:00') - hoje) / 864e5), recebido_em: v.criado_em + 'T12:00' }); }).sort((a, b) => (a.validade < b.validade ? -1 : 1)));
  },
  async responderValidade(itemId, aindaTem) { const s = dLoad(), v = s.validades.find((x) => String(x.item_id) === String(itemId)); if (aindaTem) v.visto_em = new Date().toISOString(); else v.acabou = true; dSave(s); return delay(null); },
  resetar() { localStorage.removeItem(DK); },
};

export const api = DEMO ? demo : remote;

/* ---------------- shared helpers ---------------- */
export function statusItem(i) {
  const vinc = i.produto_novo ? 'novo' : i.codigo_interno ? 'vinculado' : 'pendente';
  const q = Number(i.qtd_conferida) || 0, x = Number(i.qtd_xml) || 0;
  const qtd = q === 0 ? 'zero' : q < x ? 'falta' : q > x ? 'sobra' : 'ok';
  return { vinc, qtd };
}
