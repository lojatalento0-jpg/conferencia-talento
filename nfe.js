// NF-e XML -> plain object. Namespace-agnostic; accepts nfeProc or bare NFe.
const one = (el, tag) => (el && el.getElementsByTagNameNS('*', tag)[0]) || null;
const txt = (el, tag) => ((one(el, tag) || {}).textContent || '').trim();
const gtin = (v) => (/^\d{8,14}$/.test(v) ? v : null); // drops "SEM GTIN"
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

// CST to type on the resale entry, per the accountant's guide (28/09/2026): our view, not a copy of the note.
// Supplier charged or had charged ICMS-ST (10/30/60/70, CSOSN 201-203/500) -> x60. Origin digit stays.
// Not covered by the guide -> null: ask, never guess.
const CST_ENTRADA = { '00': '00', 10: '60', 30: '60', 40: '40', 41: '41', 60: '60', 70: '60', 201: '60', 202: '60', 203: '60', 500: '60' };
export function cstEntrada(cst) {
  const m = /^([0-8])(\d{2,3})$/.exec(cst || '');
  return m && CST_ENTRADA[m[2]] ? m[1] + CST_ENTRADA[m[2]] : null;
}

export function parseNFe(xmlText) {
  const doc = new DOMParser().parseFromString(String(xmlText || '').trim(), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('O texto colado não é um XML válido.');
  const inf = one(doc, 'infNFe');
  if (!inf) throw new Error('Não é um XML de NF-e (falta o bloco infNFe).');
  const ide = one(inf, 'ide'), emit = one(inf, 'emit');
  const chave = (inf.getAttribute('Id') || '').replace(/^NFe/, '') || txt(doc, 'chNFe');
  const itens = Array.from(inf.getElementsByTagNameNS('*', 'det')).map((det) => {
    const p = one(det, 'prod');
    const icms = one(det, 'ICMS');
    const cst = txt(icms, 'CST') || txt(icms, 'CSOSN'); // CSOSN: Simples Nacional supplier
    return {
      cfop: txt(p, 'CFOP') || null,
      cst: cst ? txt(icms, 'orig') + cst : null,
      n_item: parseInt(det.getAttribute('nItem'), 10) || 0,
      codigo: txt(p, 'cProd'),
      ean: gtin(txt(p, 'cEAN')) || gtin(txt(p, 'cEANTrib')),
      descricao: txt(p, 'xProd'),
      ncm: txt(p, 'NCM'),
      unidade: txt(p, 'uCom'),
      qtd: num(txt(p, 'qCom')),
      valor_unit: num(txt(p, 'vUnCom')),
    };
  });
  if (!itens.length) throw new Error('A NF-e não tem itens.');
  const cnpj = txt(emit, 'CNPJ') || txt(emit, 'CPF');
  if (!cnpj) throw new Error('Não achei o CNPJ do fornecedor no XML.');
  return {
    chave_nfe: chave || null,
    numero: txt(ide, 'nNF'),
    serie: txt(ide, 'serie'),
    emitida_em: txt(ide, 'dhEmi') || txt(ide, 'dEmi') || null,
    cnpj_fornecedor: cnpj,
    fornecedor: txt(emit, 'xNome'),
    itens,
  };
}
