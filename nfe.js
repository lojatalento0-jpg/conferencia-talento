// NF-e XML -> plain object. Namespace-agnostic; accepts nfeProc or bare NFe.
const one = (el, tag) => (el && el.getElementsByTagNameNS('*', tag)[0]) || null;
const txt = (el, tag) => ((one(el, tag) || {}).textContent || '').trim();
const gtin = (v) => (/^\d{8,14}$/.test(v) ? v : null); // drops "SEM GTIN"
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

export function parseNFe(xmlText) {
  const doc = new DOMParser().parseFromString(String(xmlText || '').trim(), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('O texto colado não é um XML válido.');
  const inf = one(doc, 'infNFe');
  if (!inf) throw new Error('Não é um XML de NF-e (falta o bloco infNFe).');
  const ide = one(inf, 'ide'), emit = one(inf, 'emit');
  const chave = (inf.getAttribute('Id') || '').replace(/^NFe/, '') || txt(doc, 'chNFe');
  const itens = Array.from(inf.getElementsByTagNameNS('*', 'det')).map((det) => {
    const p = one(det, 'prod');
    return {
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
