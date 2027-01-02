// teste de ponta a ponta do menu "Fornecedores" do RMP — pedido do usuário: "crie o nome foi
// menu com tela chamado fornecedores... Coloque dentro desse menu a opção de cadastrar
// manualmente... quando solicitar compra de peça e não tiver no sistema a pessoa vai inserir
// manualmente no relatório e o sistema coletará os dados da peça e fornecedor". Mesmo padrão de
// test/estoque-rmp.e2e.test.js: sobe o server.js de verdade contra um data.json descartável.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hashSenha } = require('../db.js');

function dadosSemeados() {
  const senha = hashSenha('senha1234');
  const usuarios = [
    { id: 1, nome: 'Gerente X', email: 'gerente.x@nsa-fornec.com', papel: 'rmp_gerente_loja', unidade_id: 101, status: 'ativo', empresa_id: 5 },
    { id: 2, nome: 'Técnico X', email: 'tecnico.x@nsa-fornec.com', papel: 'rmp_tecnico', tecnico_id: 301, status: 'ativo', empresa_id: 5 },
  ].map((u) => ({ ...u, ...senha }));
  return {
    usuarios,
    clientes: [], equipamentos: [], agenda: [], visitas: [],
    rmp_setores: [{ id: 201, nome: 'Setor A', empresa_id: 5 }],
    rmp_unidades: [{ id: 101, nome: 'Loja X', endereco: '', sigla: 'X', setor_id: 201, empresa_id: 5 }],
    rmp_tecnicos: [{ id: 301, nome: 'Técnico X', telefone: '', setor_id: 201, unidade_id: 101, unidades_responsavel_ids: [], status: 'ativo', criado_por: 1, empresa_id: 5 }],
    rmp_equipamentos: [
      { id: 401, unidade_id: 101, nome: 'Câmara fria 1', modelo: 'CF-100', numero_serie: '', tensao: '', data_fabricacao: '', foto: null, codigo_interno: 'X011', qr_token: 'tok1', empresa_id: 5 },
    ],
    rmp_os: [
      { id: 501, equipamento_id: 401, unidade_id: 101, tecnico_id: 301, situacao: 'executando_reparo', data_agendada: null, criado_em: new Date().toISOString(), chegada_confirmada_em: new Date().toISOString(), reparo_iniciado_em: new Date().toISOString(), relatorio: null, aprovado_conclusao_por_nome: null, aprovado_conclusao_em: null, empresa_id: 5 },
      { id: 502, equipamento_id: 401, unidade_id: 101, tecnico_id: 301, situacao: 'executando_reparo', data_agendada: null, criado_em: new Date().toISOString(), chegada_confirmada_em: new Date().toISOString(), reparo_iniciado_em: new Date().toISOString(), relatorio: null, aprovado_conclusao_por_nome: null, aprovado_conclusao_em: null, empresa_id: 5 },
    ],
    rmp_pecas_compra: [], rmp_estoque: [], rmp_estoque_movimentacoes: [], rmp_estoque_excluidos: [], rmp_fornecedores_pecas: [],
    _seq: {
      usuarios: 3, clientes: 1, agenda: 1, visitas: 1, empresas: 6,
      rmp_unidades: 102, rmp_setores: 202, rmp_tecnicos: 302, rmp_equipamentos: 402, rmp_os: 503,
      rmp_pecas_compra: 1, rmp_estoque: 1, rmp_estoque_movimentacoes: 1, rmp_estoque_excluidos: 1, rmp_fornecedores_pecas: 1,
    },
    empresas: [{ id: 5, nome: 'NSA', modulos_ativos: ['rmp'], terminologia: {} }],
  };
}

async function aguardarServidorSubir(porta) {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://localhost:${porta}/api/empresa`);
      if (r.ok) return;
    } catch (e) { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('servidor não subiu a tempo');
}

async function loginComo(base, email) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: 'senha1234' }),
  });
  const { token } = await r.json();
  if (!token) throw new Error(`login falhou pra ${email}`);
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function post(base, path, auth, body) {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: auth, body: JSON.stringify(body || {}) });
  return { status: r.status, corpo: await r.json() };
}
async function put(base, path, auth, body) {
  const r = await fetch(`${base}${path}`, { method: 'PUT', headers: auth, body: JSON.stringify(body || {}) });
  return { status: r.status, corpo: await r.json() };
}
async function del(base, path, auth) {
  const r = await fetch(`${base}${path}`, { method: 'DELETE', headers: auth });
  return { status: r.status, corpo: await r.json() };
}
async function get(base, path, auth) {
  const r = await fetch(`${base}${path}`, { headers: auth });
  return { status: r.status, corpo: await r.json() };
}

test('RMP — Fornecedores: cadastro manual, busca/filtro, edição, exclusão + hook automático do relatório', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-fornecedores-rmp-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosSemeados()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const authGerente = await loginComo(base, 'gerente.x@nsa-fornec.com');
    const authTecnico = await loginComo(base, 'tecnico.x@nsa-fornec.com');

    // cadastro manual — pedido do usuário: "coloque dentro desse menu a opção de cadastrar
    // manualmente".
    // foto vem guardada como referência indireta (ver extrairFotosProfundo/hidratarFotosProfundo,
    // mesmo padrão de todo anexo do sistema) — GET precisa devolver o data: URI de verdade, não a
    // referência crua, senão o <img src> do catálogo quebra no frontend.
    const fotoDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWMAAQAABQABDQottAAAAABJRU5ErkJggg==';
    const cadastrar = await post(base, '/api/rmp/fornecedores-pecas', authGerente, {
      nome: 'Membrana do timer', codigo: 'D115', fornecedor_nome: 'TECLAFLEX',
      fornecedor_telefone: '(11) 99999-0000', categoria: 'Fritadeira', valor_unitario: 160,
      foto: fotoDataUri,
    });
    assert.equal(cadastrar.status, 201);
    assert.equal(cadastrar.corpo.peca.origem, 'manual');
    assert.ok(cadastrar.corpo.peca.foto && cadastrar.corpo.peca.foto.startsWith('data:image/'), 'POST já devolve a foto hidratada (data: URI de verdade)');
    const pecaManualId = cadastrar.corpo.peca.id;

    const detalheComFoto = await get(base, `/api/rmp/fornecedores-pecas/${pecaManualId}`, authGerente);
    assert.ok(detalheComFoto.corpo.peca.foto && detalheComFoto.corpo.peca.foto.startsWith('data:image/'), 'GET detalhe devolve a foto hidratada');
    const listaComFoto = await get(base, '/api/rmp/fornecedores-pecas', authGerente);
    const naListaComFoto = listaComFoto.corpo.pecas.find((p) => p.id === pecaManualId);
    assert.ok(naListaComFoto.foto && naListaComFoto.foto.startsWith('data:image/'), 'GET lista também devolve a foto hidratada, não a referência crua');

    // sem nome / sem fornecedor é erro 400.
    const semNome = await post(base, '/api/rmp/fornecedores-pecas', authGerente, { fornecedor_nome: 'X' });
    assert.equal(semNome.status, 400);
    const semFornecedor = await post(base, '/api/rmp/fornecedores-pecas', authGerente, { nome: 'X' });
    assert.equal(semFornecedor.status, 400);

    // segunda peça, outro fornecedor/categoria, pra testar filtro.
    await post(base, '/api/rmp/fornecedores-pecas', authGerente, {
      nome: 'Splendor 5L', fornecedor_nome: 'WJL PROSERV', categoria: 'Limpeza',
    });

    // técnico também pode cadastrar manualmente (mesmo escopo de acesso do Estoque).
    const cadastroTecnico = await post(base, '/api/rmp/fornecedores-pecas', authTecnico, {
      nome: 'Misturador torneira', fornecedor_nome: 'GIMBA',
    });
    assert.equal(cadastroTecnico.status, 201);

    // lista geral + fornecedores/categorias distintos devolvidos pro filtro.
    const lista = await get(base, '/api/rmp/fornecedores-pecas', authGerente);
    assert.equal(lista.status, 200);
    assert.equal(lista.corpo.pecas.length, 3);
    assert.ok(lista.corpo.fornecedores.includes('TECLAFLEX'));
    assert.ok(lista.corpo.categorias.includes('Fritadeira'));

    // busca por nome/código/fornecedor.
    const buscaCodigo = await get(base, '/api/rmp/fornecedores-pecas?busca=D115', authGerente);
    assert.equal(buscaCodigo.corpo.pecas.length, 1);
    assert.equal(buscaCodigo.corpo.pecas[0].nome, 'Membrana do timer');

    // filtro por fornecedor.
    const porFornecedor = await get(base, `/api/rmp/fornecedores-pecas?fornecedor=${encodeURIComponent('WJL PROSERV')}`, authGerente);
    assert.equal(porFornecedor.corpo.pecas.length, 1);
    assert.equal(porFornecedor.corpo.pecas[0].fornecedor_nome, 'WJL PROSERV');

    // filtro por categoria.
    const porCategoria = await get(base, `/api/rmp/fornecedores-pecas?categoria=${encodeURIComponent('Limpeza')}`, authGerente);
    assert.equal(porCategoria.corpo.pecas.length, 1);
    assert.equal(porCategoria.corpo.pecas[0].nome, 'Splendor 5L');

    // edição.
    const editar = await put(base, `/api/rmp/fornecedores-pecas/${pecaManualId}`, authGerente, {
      nome: 'Membrana do timer (novo modelo)', fornecedor_nome: 'TECLAFLEX', codigo: 'D115',
      fornecedor_telefone: '(11) 98888-1111', categoria: 'Fritadeira', valor_unitario: 175,
    });
    assert.equal(editar.status, 200);
    assert.equal(editar.corpo.peca.valor_unitario, 175);
    assert.equal(editar.corpo.peca.fornecedor_telefone, '(11) 98888-1111');

    // exclusão.
    const excluir = await del(base, `/api/rmp/fornecedores-pecas/${pecaManualId}`, authGerente);
    assert.equal(excluir.status, 200);
    const detalheDepoisDeExcluir = await get(base, `/api/rmp/fornecedores-pecas/${pecaManualId}`, authGerente);
    assert.equal(detalheDepoisDeExcluir.status, 404);

    // pedido do usuário: "quando solicitar compra de peça e não tiver no sistema a pessoa vai
    // inserir manualmente no relatório e o sistema coletará os dados da peça e fornecedor" —
    // técnico preenche o relatório de uma O.S. com uma peça nova (código MOT-9, nunca visto).
    // a O.S. já nasceu em 'executando_reparo' (semeada direto) — preenche o relatório direto.
    const relatorio1 = await post(base, '/api/rmp/os/501/relatorio', authTecnico, {
      acoes_executadas: 'Troquei o motor do ventilador.',
      precisa_peca: true,
      pecas: [{ codigo: 'MOT-9', nome: 'Motor do ventilador', fornecedor: 'Fornecedor Frio', quantidade: 1, valor_unitario: 350 }],
    });
    assert.equal(relatorio1.status, 200);

    const listaPosRelatorio = await get(base, '/api/rmp/fornecedores-pecas', authGerente);
    const novaDoRelatorio = listaPosRelatorio.corpo.pecas.find((p) => p.codigo === 'MOT-9');
    assert.ok(novaDoRelatorio, 'peça nova do relatório entra sozinha no catálogo de Fornecedores');
    assert.equal(novaDoRelatorio.fornecedor_nome, 'Fornecedor Frio');
    assert.equal(novaDoRelatorio.origem, 'relatorio');
    assert.equal(novaDoRelatorio.criado_por_nome, 'Técnico X');
    assert.equal(listaPosRelatorio.corpo.pecas.length, 3, '2 manuais restantes (a do pecaManualId foi excluída) + 1 nova do relatório');

    // segunda O.S., mesmo código MOT-9 (mesmo fornecedor) — não deve duplicar no catálogo.
    const relatorio2 = await post(base, '/api/rmp/os/502/relatorio', authTecnico, {
      acoes_executadas: 'Troquei outro motor igual.',
      precisa_peca: true,
      pecas: [{ codigo: 'MOT-9', nome: 'Motor do ventilador', fornecedor: 'Fornecedor Frio', quantidade: 1, valor_unitario: 350 }],
    });
    assert.equal(relatorio2.status, 200);
    const listaPosRelatorio2 = await get(base, '/api/rmp/fornecedores-pecas', authGerente);
    const ocorrencias = listaPosRelatorio2.corpo.pecas.filter((p) => p.codigo === 'MOT-9');
    assert.equal(ocorrencias.length, 1, 'peça já conhecida (mesmo código) não duplica no catálogo');
  } finally {
    try { servidor.kill(); } catch (e) {}
    fs.unlinkSync(dbTemp);
  }
});
