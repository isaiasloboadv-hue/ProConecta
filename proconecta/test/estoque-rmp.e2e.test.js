// teste de ponta a ponta do menu "Estoque" do RMP — pedido do usuário: "vamos criar um
// gerenciador de estoque... todas as lojas do grupo NSA terão acesso as informações... o filtro
// principal inicial sempre será correspondente a loja responsável... ao clicar e abrir, terá
// opção de empréstimo e transferência... exportar... importar... excluir a peça se excluir
// sistema solicita motivo e senha". Mesmo padrão de test/rmp.e2e.test.js: sobe o server.js de
// verdade contra um data.json descartável, semeado com lojas/setores/usuários já prontos (sem
// passar pelo cadastro de técnico via API, que já tem cobertura própria noutro arquivo).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hashSenha } = require('../db.js');

function dadosSemeados() {
  const senha = hashSenha('senha1234');
  // 2 setores (A com as lojas X e Y, B só com a loja Z) — dá pra testar visibilidade de grupo
  // (loja de um setor vendo peça de outro) e o escopo "normal" de cada papel dentro do seu setor.
  const usuarios = [
    { id: 1, nome: 'Gerente X', email: 'gerente.x@nsa-teste.com', papel: 'rmp_gerente_loja', unidade_id: 101, status: 'ativo', empresa_id: 5 },
    { id: 2, nome: 'Gerente Y', email: 'gerente.y@nsa-teste.com', papel: 'rmp_gerente_loja', unidade_id: 102, status: 'ativo', empresa_id: 5 },
    { id: 3, nome: 'Gerente Z', email: 'gerente.z@nsa-teste.com', papel: 'rmp_gerente_loja', unidade_id: 103, status: 'ativo', empresa_id: 5 },
    { id: 4, nome: 'Consultor A', email: 'consultor.a@nsa-teste.com', papel: 'rmp_consultor', rmp_setor_id: 201, status: 'ativo', empresa_id: 5 },
    { id: 5, nome: 'Coordenador B', email: 'coordenador.b@nsa-teste.com', papel: 'rmp_coordenador_tecnico', rmp_setor_id: 202, status: 'ativo', empresa_id: 5 },
    { id: 6, nome: 'Técnico X', email: 'tecnico.x@nsa-teste.com', papel: 'rmp_tecnico', tecnico_id: 301, status: 'ativo', empresa_id: 5 },
  ].map((u) => ({ ...u, ...senha }));
  return {
    usuarios,
    clientes: [], equipamentos: [], agenda: [], visitas: [],
    rmp_setores: [
      { id: 201, nome: 'Setor A', empresa_id: 5 },
      { id: 202, nome: 'Setor B', empresa_id: 5 },
    ],
    rmp_unidades: [
      { id: 101, nome: 'Loja X', endereco: '', sigla: 'X', setor_id: 201, empresa_id: 5 },
      { id: 102, nome: 'Loja Y', endereco: '', sigla: 'Y', setor_id: 201, empresa_id: 5 },
      { id: 103, nome: 'Loja Z', endereco: '', sigla: 'Z', setor_id: 202, empresa_id: 5 },
    ],
    rmp_tecnicos: [
      // loja fixa X, responsável também por Y — mesmo padrão de Chamados (lojasResponsavelTecnicoRmp).
      { id: 301, nome: 'Técnico X', telefone: '', setor_id: 201, unidade_id: 101, unidades_responsavel_ids: [102], status: 'ativo', criado_por: 1, empresa_id: 5 },
    ],
    rmp_equipamentos: [], rmp_os: [], rmp_pecas_compra: [], rmp_estoque: [], rmp_estoque_movimentacoes: [], rmp_estoque_excluidos: [],
    _seq: {
      usuarios: 7, clientes: 1, equipamentos: 1, agenda: 1, visitas: 1, empresas: 6,
      rmp_unidades: 104, rmp_setores: 203, rmp_tecnicos: 302, rmp_equipamentos: 1, rmp_os: 1,
      rmp_pecas_compra: 1, rmp_estoque: 1, rmp_estoque_movimentacoes: 1, rmp_estoque_excluidos: 1,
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
async function del(base, path, auth, body) {
  const r = await fetch(`${base}${path}`, { method: 'DELETE', headers: auth, body: JSON.stringify(body || {}) });
  return { status: r.status, corpo: await r.json() };
}
async function get(base, path, auth) {
  const r = await fetch(`${base}${path}`, { headers: auth });
  return { status: r.status, corpo: await r.json() };
}

test('RMP — Estoque: escopo cruzado, cadastro manual, exportar/importar/empréstimo + devolução, exclusão', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-estoque-rmp-${Date.now()}.json`);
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
    const authX = await loginComo(base, 'gerente.x@nsa-teste.com');
    const authY = await loginComo(base, 'gerente.y@nsa-teste.com');
    const authZ = await loginComo(base, 'gerente.z@nsa-teste.com');
    const authConsultorA = await loginComo(base, 'consultor.a@nsa-teste.com');
    const authCoordB = await loginComo(base, 'coordenador.b@nsa-teste.com');
    const authTecnicoX = await loginComo(base, 'tecnico.x@nsa-teste.com');

    // --- cadastro manual (peça de reposição) ---------------------------------------------
    const semNome = await post(base, '/api/rmp/estoque/pecas', authX, { unidade_id: 101, quantidade: 1, condicao: 'nova', disponibilidade: 'disponivel' });
    assert.equal(semNome.status, 400);

    const foraDoEscopo = await post(base, '/api/rmp/estoque/pecas', authX, { unidade_id: 103, nome: 'Correia', quantidade: 2, condicao: 'nova', disponibilidade: 'disponivel' });
    assert.equal(foraDoEscopo.status, 400, 'Gerente X não pode cadastrar peça direto na loja Z (fora do seu escopo)');

    const cadastroX = await post(base, '/api/rmp/estoque/pecas', authX, {
      unidade_id: 101, nome: 'Compressor 1/4HP', codigo: 'CP-14', fornecedor: 'Fornecedor Frio', quantidade: 3, valor_unitario: 500, condicao: 'nova', disponibilidade: 'disponivel',
    });
    assert.equal(cadastroX.status, 201);
    const pecaX = cadastroX.corpo.peca;
    assert.equal(pecaX.dono, true);
    assert.equal(pecaX.quantidade_disponivel, 3);

    const cadastroZ = await post(base, '/api/rmp/estoque/pecas', authZ, {
      unidade_id: 103, nome: 'Termostato', codigo: 'TM-01', quantidade: 5, condicao: 'usada', disponibilidade: 'disponivel',
    });
    assert.equal(cadastroZ.status, 201);
    const pecaZ = cadastroZ.corpo.peca;

    // --- escopo/filtro: "o filtro principal inicial sempre será correspondente a loja
    // responsável... Gerente loja responsável, técnico loja fixa, consultor lojas do setor" ------
    const listaXSemFiltro = await get(base, '/api/rmp/estoque/pecas', authX);
    assert.ok(listaXSemFiltro.corpo.pecas.every((p) => p.unidade_id === 101), 'Gerente X sem filtro só vê a própria loja');
    assert.equal(listaXSemFiltro.corpo.pecas.some((p) => p.id === pecaZ.id), false, 'sem filtro, não vê a peça da loja Z');

    // técnico: loja fixa (101) no filtro inicial, mesmo tendo também a loja 102 como responsável.
    const listaTecnicoSemFiltro = await get(base, '/api/rmp/estoque/pecas', authTecnicoX);
    assert.ok(listaTecnicoSemFiltro.corpo.pecas.every((p) => p.unidade_id === 101), 'técnico sem filtro só vê a loja fixa');

    // consultor do setor A: vê X e Y (não Z) sem filtro nenhum.
    const listaConsultorSemFiltro = await get(base, '/api/rmp/estoque/pecas', authConsultorA);
    assert.ok(listaConsultorSemFiltro.corpo.pecas.every((p) => [101, 102].includes(p.unidade_id)));

    // "todas as lojas do grupo NSA terão acesso as informações" — com filtro de grupo, o Gerente
    // X enxerga a peça da loja Z (outro setor), mas sem as ações de dono.
    const listaXGrupo = await get(base, '/api/rmp/estoque/pecas?grupo=1', authX);
    const pecaZVistaPorX = listaXGrupo.corpo.pecas.find((p) => p.id === pecaZ.id);
    assert.ok(pecaZVistaPorX, 'com o filtro de grupo, Gerente X enxerga a peça da loja Z');
    assert.equal(pecaZVistaPorX.dono, false);

    // filtro por setor específico (setor B, de fora do escopo de X).
    const listaXSetorB = await get(base, '/api/rmp/estoque/pecas?setor_id=202', authX);
    assert.ok(listaXSetorB.corpo.pecas.some((p) => p.id === pecaZ.id));

    // detalhe de uma peça que não é minha: não aparece opção de dono.
    const detalheZPorX = await get(base, `/api/rmp/estoque/pecas/${pecaZ.id}`, authX);
    assert.equal(detalheZPorX.corpo.peca.dono, false);

    // --- exportar (dono escolhe destino) + aprovação do gerente do outro lado -----------------
    const exportarSemDono = await post(base, `/api/rmp/estoque/pecas/${pecaZ.id}/exportar`, authX, { unidade_destino_id: 102, quantidade: 1 });
    assert.equal(exportarSemDono.status, 403, 'só a loja dona pode exportar');

    const exportar = await post(base, `/api/rmp/estoque/pecas/${pecaX.id}/exportar`, authX, { unidade_destino_id: 103, quantidade: 1 });
    assert.equal(exportar.status, 201);
    const movExportar = exportar.corpo.movimentacao;
    assert.equal(movExportar.status, 'pendente');

    const aprovarExportarPorX = await post(base, `/api/rmp/estoque/solicitacoes/${movExportar.id}/aprovar`, authX);
    assert.equal(aprovarExportarPorX.status, 403, 'quem exportou não aprova a própria exportação — só o Gerente do destino');

    const aprovarExportar = await post(base, `/api/rmp/estoque/solicitacoes/${movExportar.id}/aprovar`, authZ);
    assert.equal(aprovarExportar.status, 200);

    // exportou 1 de 3 — sobra um novo registro na origem (2 un.) e nasce um registro na loja Z (1 un.).
    const listaXPosExport = await get(base, '/api/rmp/estoque/pecas', authX);
    const pecaXRestante = listaXPosExport.corpo.pecas.find((p) => p.codigo === 'CP-14');
    assert.equal(pecaXRestante.quantidade, 2);
    const listaZPosExport = await get(base, '/api/rmp/estoque/pecas?unidade_id=103', authZ);
    assert.ok(listaZPosExport.corpo.pecas.some((p) => p.codigo === 'CP-14' && p.quantidade === 1));

    // --- importar (quem quer receber escolhe a peça de outra loja e pede) --------------------
    const importarJaDono = await post(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}/importar`, authX, { unidade_destino_id: 101, quantidade: 1 });
    assert.equal(importarJaDono.status, 400, 'não dá pra importar uma peça que já é sua');

    // Consultor A (setor A: X e Y) importa a peça da loja Z (outro setor) pra loja Y.
    const importar = await post(base, `/api/rmp/estoque/pecas/${pecaZ.id}/importar`, authConsultorA, { unidade_destino_id: 102, quantidade: 2 });
    assert.equal(importar.status, 201);
    const movImportar = importar.corpo.movimentacao;

    const aprovarImportarErrado = await post(base, `/api/rmp/estoque/solicitacoes/${movImportar.id}/aprovar`, authY);
    assert.equal(aprovarImportarErrado.status, 403, 'quem recebe não aprova — quem aprova é o Gerente da loja dona (origem)');

    const aprovarImportar = await post(base, `/api/rmp/estoque/solicitacoes/${movImportar.id}/aprovar`, authZ);
    assert.equal(aprovarImportar.status, 200);
    const listaYPosImport = await get(base, '/api/rmp/estoque/pecas?unidade_id=102', authY);
    assert.ok(listaYPosImport.corpo.pecas.some((p) => p.nome === 'Termostato' && p.quantidade === 2));

    // --- empréstimo + devolução em duas confirmações ------------------------------------------
    const emprestimo = await post(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}/emprestimo`, authY, { unidade_destino_id: 102, quantidade: 1 });
    assert.equal(emprestimo.status, 201);
    const movEmprestimo = emprestimo.corpo.movimentacao;

    const aprovarEmprestimo = await post(base, `/api/rmp/estoque/solicitacoes/${movEmprestimo.id}/aprovar`, authX);
    assert.equal(aprovarEmprestimo.status, 200);
    assert.equal(aprovarEmprestimo.corpo.movimentacao.status, 'ativo');

    // a peça continua na loja X, mas com 1 unidade "emprestada" — só 1 das 2 sobra disponível.
    const detalheXPosEmprestimo = await get(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX);
    assert.equal(detalheXPosEmprestimo.corpo.peca.quantidade, 2, 'empréstimo não muda o dono nem a quantidade total');
    assert.equal(detalheXPosEmprestimo.corpo.peca.quantidade_disponivel, 1);
    assert.equal(detalheXPosEmprestimo.corpo.peca.emprestimos_ativos.length, 1);
    assert.equal(detalheXPosEmprestimo.corpo.peca.emprestimos_ativos[0].unidade_id, 102);

    // exportar o que sobrou disponível (1) funciona; tentar exportar mais do que o disponível falha.
    const exportarAlemDoDisponivel = await post(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}/exportar`, authX, { unidade_destino_id: 103, quantidade: 2 });
    assert.equal(exportarAlemDoDisponivel.status, 400, 'não pode exportar o que já está emprestado');

    // "quem indicar no botão devolvido primeiro, o outro precisa aprovar" — loja Y devolve, loja X confirma.
    const devolverLadoErrado = await post(base, `/api/rmp/estoque/solicitacoes/${movEmprestimo.id}/devolver`, authZ);
    assert.equal(devolverLadoErrado.status, 403, 'quem não faz parte do empréstimo não pode indicar devolução');

    const devolverPorY = await post(base, `/api/rmp/estoque/solicitacoes/${movEmprestimo.id}/devolver`, authY);
    assert.equal(devolverPorY.status, 200);
    assert.equal(devolverPorY.corpo.movimentacao.status, 'devolucao_solicitada');

    const confirmarDevolucaoPorY = await post(base, `/api/rmp/estoque/solicitacoes/${movEmprestimo.id}/confirmar-devolucao`, authY);
    assert.equal(confirmarDevolucaoPorY.status, 403, 'quem pediu a devolução não confirma a própria devolução — só o outro lado');

    const confirmarDevolucao = await post(base, `/api/rmp/estoque/solicitacoes/${movEmprestimo.id}/confirmar-devolucao`, authX);
    assert.equal(confirmarDevolucao.status, 200);
    assert.equal(confirmarDevolucao.corpo.movimentacao.status, 'concluido');

    const detalheXPosDevolucao = await get(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX);
    assert.equal(detalheXPosDevolucao.corpo.peca.quantidade_disponivel, 2, 'depois da devolução confirmada, a quantidade toda volta a ficar disponível');
    assert.equal(detalheXPosDevolucao.corpo.peca.emprestimos_ativos.length, 0);

    // --- exclusão: "solicita motivo e senha de login pra confirmação" -------------------------
    const excluirSemMotivo = await del(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX, { senha: 'senha1234' });
    assert.equal(excluirSemMotivo.status, 400);

    const excluirSenhaErrada = await del(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX, { motivo: 'Peça avariada', senha: 'senha-errada' });
    assert.equal(excluirSenhaErrada.status, 401);

    const excluirNaoDono = await del(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authZ, { motivo: 'Peça avariada', senha: 'senha1234' });
    assert.equal(excluirNaoDono.status, 403);

    const excluir = await del(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX, { motivo: 'Peça avariada', senha: 'senha1234' });
    assert.equal(excluir.status, 200);

    const detalheApagada = await get(base, `/api/rmp/estoque/pecas/${pecaXRestante.id}`, authX);
    assert.equal(detalheApagada.status, 404);

    // papel sem acesso ao Estoque continua fora (coordenador do setor B só vê o que é dele).
    const listaCoordB = await get(base, '/api/rmp/estoque/pecas', authCoordB);
    assert.ok(listaCoordB.corpo.pecas.every((p) => p.unidade_id === 103));
  } finally {
    servidor.kill();
    fs.unlinkSync(dbTemp);
  }
});

test('RMP — Estoque: peça nascida de solicitação de compra (reservada) some sozinha ao concluir a O.S.', async () => {
  const seed = dadosSemeados();
  // estado direto, pulando o fluxo inteiro de demanda/agenda/relatório (já coberto em
  // test/rmp.e2e.test.js) — só o suficiente pra exercitar o gancho novo: a O.S. que pediu a
  // peça, a peça de compra já "comprada" esperando chegar, e depois "aguardando_aprovacao" pra
  // simular a 2ª intervenção do técnico já com a peça trocada.
  seed.rmp_equipamentos.push({ id: 401, unidade_id: 101, nome: 'Câmara fria 1', modelo: 'CF-100', numero_serie: '', tensao: '', data_fabricacao: '', foto: null, codigo_interno: 'X011', qr_token: 'tok1', empresa_id: 5 });
  seed.rmp_os.push({
    id: 501, equipamento_id: 401, unidade_id: 101, tecnico_id: null, situacao: 'em_analise',
    data_agendada: null, criado_em: new Date().toISOString(), chegada_confirmada_em: null, reparo_iniciado_em: null,
    relatorio: null, aprovado_conclusao_por_nome: null, aprovado_conclusao_em: null, empresa_id: 5,
  });
  seed.rmp_pecas_compra.push({
    id: 601, os_id: 501, equipamento_id: 401, unidade_id: 101, peca_codigo: 'VLV-1', peca_nome: 'Válvula de expansão',
    peca_fornecedor: 'Fornecedor Frio', peca_quantidade: 1, peca_valor_unitario: 120, peca_valor_total: 120,
    status: 'comprada', criado_por_usuario_id: 1, criado_por_nome: 'Gerente X', criado_em: new Date().toISOString(),
    aprovado_por_nome: 'Gerente X', aprovado_em: new Date().toISOString(), motivo_recusa: null,
    comprado_por_nome: 'Gerente X', comprado_em: new Date().toISOString(), recebido_por_nome: null, recebido_em: null, empresa_id: 5,
  });
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-estoque-rmp-compra-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(seed));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const authX = await loginComo(base, 'gerente.x@nsa-teste.com');

    // pedido do usuário: "se essa peça for cadastrada automático após identificar como chegou na
    // loja, ela deverá ser indicada automático como reservada" — marcar como recebida cria a
    // entrada no Estoque sozinha.
    const recebido = await post(base, '/api/rmp/pecas-compra/601/recebido', authX);
    assert.equal(recebido.status, 200);

    const listaX = await get(base, '/api/rmp/estoque/pecas', authX);
    const pecaAutomatica = listaX.corpo.pecas.find((p) => p.codigo === 'VLV-1');
    assert.ok(pecaAutomatica, 'peça recebida entra automaticamente no Estoque');
    assert.equal(pecaAutomatica.disponibilidade, 'reservada');
    assert.equal(pecaAutomatica.condicao, 'nova');
    assert.equal(pecaAutomatica.origem, 'compra');

    // simula a 2ª intervenção do técnico já concluindo a O.S. (sem repetir o fluxo de relatório
    // inteiro — só o estado que o gancho de consumo precisa: 'aguardando_aprovacao').
    const r = await fetch(`${base}/api/rmp/os/501/aprovar-conclusao`, { method: 'POST', headers: authX });
    assert.equal(r.status, 400, 'ainda não está aguardando aprovação — o gancho não deve rodar fora de hora');

    // força o estado certo direto no arquivo (mesmo recurso de server.js: reabrir, mudar
    // situação) pra testar só o gancho de consumo, sem reimplementar o relatório inteiro aqui.
    servidor.kill();
    await new Promise((resolve) => servidor.once('exit', resolve));
    const dados = JSON.parse(fs.readFileSync(dbTemp, 'utf8'));
    const os501 = dados.rmp_os.find((o) => o.id === 501);
    os501.situacao = 'aguardando_aprovacao';
    fs.writeFileSync(dbTemp, JSON.stringify(dados));
    const porta2 = 39000 + Math.floor(Math.random() * 5000);
    const servidor2 = spawn(process.execPath, ['server.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta2), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
      stdio: 'ignore',
    });
    try {
      await aguardarServidorSubir(porta2);
      const base2 = `http://localhost:${porta2}`;
      const authX2 = await loginComo(base2, 'gerente.x@nsa-teste.com');
      const aprovarConclusao = await post(base2, '/api/rmp/os/501/aprovar-conclusao', authX2);
      assert.equal(aprovarConclusao.status, 200);
      // pedido do usuário: "essa peça automático foi usada então ela deverá sumir do estoque".
      const listaPosConclusao = await get(base2, '/api/rmp/estoque/pecas', authX2);
      assert.equal(listaPosConclusao.corpo.pecas.some((p) => p.codigo === 'VLV-1'), false, 'peça consumida some do Estoque ao concluir a O.S.');
    } finally {
      servidor2.kill();
    }
  } finally {
    try { servidor.kill(); } catch (e) {}
    fs.unlinkSync(dbTemp);
  }
});
