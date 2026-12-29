// teste de ponta a ponta do módulo RMP (piloto exclusivo da NSA, empresa id 5) — "Loja":
// cadastro de unidades e dos usuários que vão operá-las. Mesmo padrão de
// test/super-admin.test.js: sobe o server.js de verdade contra um data.json descartável.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hashSenha } = require('../db.js');

function dadosComNsa() {
  const senhaAdminNsa = hashSenha('senha1234');
  const senhaAdminOutra = hashSenha('senha1234');
  return {
    usuarios: [
      { id: 1, nome: 'Admin NSA', email: 'admin@nsa-teste.com', papel: 'administrador', status: 'ativo', empresa_id: 5 },
      { id: 2, nome: 'Admin Outra Empresa', email: 'admin@outra-teste.com', papel: 'administrador', status: 'ativo', empresa_id: 1 },
    ].map((u, i) => ({ ...u, ...(i === 0 ? senhaAdminNsa : senhaAdminOutra) })),
    clientes: [], equipamentos: [], agenda: [], visitas: [],
    _seq: { usuarios: 3, clientes: 1, equipamentos: 1, agenda: 1, visitas: 1, empresas: 6, rmp_unidades: 1 },
    empresas: [
      { id: 1, nome: 'Outra Empresa', modulos_ativos: ['os_chamados'], terminologia: {} },
      { id: 5, nome: 'NSA', modulos_ativos: ['rmp'], terminologia: {} },
    ],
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

// pedido do usuário: "a redefinição de senha... ao clicar a senha padrão e deixar em branco e
// entrar só logar o sistema pedir uma nova senha" — o coordenador não digita mais senha nenhuma
// na criação do login do técnico (ver POST /api/rmp/tecnicos/:id/login), então todo teste que
// precisa logar DE VERDADE como o técnico (pra testar a área dele, não só o cadastro em si)
// precisa completar o primeiro acesso primeiro, via POST /api/definir-senha-inicial.
async function loginTecnicoPrimeiroAcesso(base, usuarioLogin, senha) {
  const r = await fetch(`${base}/api/definir-senha-inicial`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: usuarioLogin, senha, confirmar_senha: senha }),
  });
  const { token } = await r.json();
  if (!token) throw new Error(`loginTecnicoPrimeiroAcesso falhou pra ${usuarioLogin}`);
  return { Authorization: `Bearer ${token}` };
}

// pedido do usuário: "vamos fazer o sistema criar um login automático será o primeiro nome a
// sigla da loja e o dia da contratação... tudo maiúsculo" — o Coordenador não escolhe mais o
// usuário (login) de ninguém; esse helper cria o acesso de um técnico já cadastrado e devolve o
// login gerado pelo servidor (ver gerarLoginAutomaticoTecnico em server.js), pra passar adiante
// pra loginTecnicoPrimeiroAcesso.
async function criarLoginTecnicoRmp(base, tecnicoId, authCoord) {
  const r = await fetch(`${base}/api/rmp/tecnicos/${tecnicoId}/login`, {
    method: 'POST', headers: { ...authCoord, 'Content-Type': 'application/json' },
  });
  const corpo = await r.json();
  if (!corpo.usuario) throw new Error(`criarLoginTecnicoRmp falhou: ${JSON.stringify(corpo)}`);
  return corpo.usuario.email;
}

test('RMP — Loja: cadastra unidades e usuários (nasce "flutuando"), isola por empresa e respeita o módulo', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;

    const loginNsa = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nsa-teste.com', senha: 'senha1234' }),
    });
    const { token: tokenNsa } = await loginNsa.json();
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    const loginOutra = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@outra-teste.com', senha: 'senha1234' }),
    });
    const { token: tokenOutra } = await loginOutra.json();
    const authOutra = { Authorization: `Bearer ${tokenOutra}` };

    // outra empresa não tem o módulo "rmp" ativo — bloqueado pelo gate central de módulo
    // (server.js, antes de qualquer handler rodar — ver comentário "bloqueio central de módulo")
    const semModulo = await fetch(`${base}/api/rmp/unidades`, { headers: authOutra });
    assert.equal(semModulo.status, 403);

    // NSA cadastra uma unidade
    const criarUnidade = await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Unidade Centro', endereco: 'Rua A, 123' }),
    });
    assert.equal(criarUnidade.status, 201);
    const { unidade } = await criarUnidade.json();
    assert.equal(unidade.nome, 'Unidade Centro');

    // nome vazio é rejeitado
    const unidadeSemNome = await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: '' }),
    });
    assert.equal(unidadeSemNome.status, 400);

    // pedido do usuário: "Consultor... comanda o setor com o grupo de lojas", "Coordenador
    // Técnico... designado a um setor tbm", "Gerente de loja... responsável por uma determinada
    // loja" — 3 tipos, cada um com seu vínculo (setor pros dois primeiros, loja pro terceiro).
    const criarSetorPraUsuario = await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Norte' }),
    });
    const { setor } = await criarSetorPraUsuario.json();

    // pedido do usuário: "o cadastro de usuário só logar será usuário e senha não poder
    // continuar pedindo e-mail" e depois "precisa pedir e-mail tbm além de usuário" — sem
    // convite por e-mail (login é só usuário+senha), mas o e-mail continua sendo coletado
    // como contato (`email_contato`, separado do `email` que guarda o identificador de login).
    const tipoInvalido = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fulano', usuario: 'fulano.rmp', email: 'fulano@nsa-teste.com', senha: 'senha1234', papel: 'administrador' }),
    });
    assert.equal(tipoInvalido.status, 400);

    const semEmail = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fulano', usuario: 'fulano.rmp', senha: 'senha1234', papel: 'rmp_gerente_loja' }),
    });
    assert.equal(semEmail.status, 400);

    const senhaCurta = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fulano', usuario: 'fulano.rmp', email: 'fulano@nsa-teste.com', senha: '123', papel: 'rmp_gerente_loja' }),
    });
    assert.equal(senhaCurta.status, 400);

    const criarGerente = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Fulano', usuario: 'gerente.fulano', email: 'gerente@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: unidade.id }),
    });
    assert.equal(criarGerente.status, 201);
    const { usuario: gerente } = await criarGerente.json();
    assert.equal(gerente.unidade_id, unidade.id);
    assert.equal(gerente.rmp_setor_id, null);
    assert.equal(gerente.status, 'ativo');
    assert.equal(gerente.email_contato, 'gerente@nsa-teste.com');

    // loga de verdade com usuário/senha (sem convite, mesmo tendo e-mail cadastrado)
    const loginGerente = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.fulano', senha: 'senha1234' }),
    });
    assert.equal(loginGerente.status, 200);

    // pedido do usuário: "não consegui logar... seria o login adriel_vad" — login não pode
    // depender de bater maiúscula/minúscula nem espaço sobrando igualzinho ao cadastro.
    const loginGerenteMaiuscula = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Gerente.Fulano', senha: 'senha1234' }),
    });
    assert.equal(loginGerenteMaiuscula.status, 200);
    const loginGerenteComEspaco = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ' gerente.fulano ', senha: 'senha1234' }),
    });
    assert.equal(loginGerenteComEspaco.status, 200);

    const criarConsultor = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Consultor Fulano', usuario: 'consultor.fulano', email: 'consultor@nsa-teste.com', senha: 'senha1234', papel: 'rmp_consultor', setor_id: setor.id }),
    });
    assert.equal(criarConsultor.status, 201);
    const { usuario: consultor } = await criarConsultor.json();
    assert.equal(consultor.rmp_setor_id, setor.id);

    // usuário duplicado é rejeitado
    const usuarioDuplicado = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Outro', usuario: 'consultor.fulano', email: 'outro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_consultor' }),
    });
    assert.equal(usuarioDuplicado.status, 409);

    // coordenador nasce "flutuando" (sem setor), igual já era pro gerente de loja
    const criarCoordenador = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Coordenador Fulano', usuario: 'coordenador.fulano', email: 'coordenador@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico' }),
    });
    assert.equal(criarCoordenador.status, 201);
    const { usuario: coordenador } = await criarCoordenador.json();
    assert.equal(coordenador.rmp_setor_id, null);

    const listaRmp = await (await fetch(`${base}/api/rmp/usuarios`, { headers: authNsa })).json();
    assert.equal(listaRmp.usuarios.length, 3);

    // transfere o coordenador pro setor
    const transferirCoordenador = await fetch(`${base}/api/rmp/usuarios/${coordenador.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: coordenador.nome, setor_id: setor.id }),
    });
    const { usuario: coordenadorAtualizado } = await transferirCoordenador.json();
    assert.equal(coordenadorAtualizado.rmp_setor_id, setor.id);

    // redefine a senha do gerente (sem e-mail, quem faz isso é o administrador)
    const redefinirSenha = await fetch(`${base}/api/rmp/usuarios/${gerente.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: gerente.nome, unidade_id: unidade.id, senha: 'novaSenha123' }),
    });
    assert.equal(redefinirSenha.status, 200);
    const loginSenhaAntiga = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.fulano', senha: 'senha1234' }),
    });
    assert.equal(loginSenhaAntiga.status, 401);
    const loginSenhaNova = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.fulano', senha: 'novaSenha123' }),
    });
    assert.equal(loginSenhaNova.status, 200);

    // exclui o gerente de loja
    const excluirGerente = await fetch(`${base}/api/rmp/usuarios/${gerente.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirGerente.status, 200);

    // outra empresa não enxerga a unidade da NSA (isolamento por empresa_id) — reforça que
    // authOutra é mesmo de outra empresa, nem é super_admin
    const outraAtivaRmpPraTestarIsolamento = await fetch(`${base}/api/plataforma/empresas`, { headers: authOutra });
    assert.equal(outraAtivaRmpPraTestarIsolamento.status, 403);

    // exclui a loja
    const excluirOk = await fetch(`${base}/api/rmp/unidades/${unidade.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirOk.status, 200);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "as lojas, ex tem 20 lojas, cada grupo de loja pertence a um setor... o
// nome setor dentro de uma loja não faz sentido" — setor agrupa várias lojas, não o contrário.
test('RMP — Setor: agrupa lojas (setor_id na loja), bloqueia exclusão com loja vinculada', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-setor-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;

    const loginNsa = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nsa-teste.com', senha: 'senha1234' }),
    });
    const { token: tokenNsa } = await loginNsa.json();
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    const criarSetor = await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Sul' }),
    });
    assert.equal(criarSetor.status, 201);
    const { setor } = await criarSetor.json();
    assert.equal(setor.nome, 'Setor Sul');

    const setorSemNome = await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: '' }),
    });
    assert.equal(setorSemNome.status, 400);

    const criarUnidade = await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja A' }),
    });
    const { unidade } = await criarUnidade.json();
    assert.equal(unidade.setor_id, null);

    // atrela a loja ao setor
    const atrelar = await fetch(`${base}/api/rmp/unidades/${unidade.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: unidade.nome, endereco: unidade.endereco, setor_id: setor.id }),
    });
    assert.equal(atrelar.status, 200);
    const { unidade: unidadeAtrelada } = await atrelar.json();
    assert.equal(unidadeAtrelada.setor_id, setor.id);

    // não dá pra excluir o setor com loja vinculada
    const excluirComLoja = await fetch(`${base}/api/rmp/setores/${setor.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirComLoja.status, 400);

    // retira a loja do setor
    const retirar = await fetch(`${base}/api/rmp/unidades/${unidade.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: unidade.nome, endereco: unidade.endereco, setor_id: null }),
    });
    const { unidade: unidadeSemSetor } = await retirar.json();
    assert.equal(unidadeSemSetor.setor_id, null);

    // agora exclui normalmente
    const excluirOk = await fetch(`${base}/api/rmp/setores/${setor.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirOk.status, 200);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "ao criar a loja, vamos criar um sistema individual pra essa loja... cada
// loja possa cadastrar seus equipamentos... como se fosse um globo... cuidado até ao criar o
// cadastro de um equipamento dentro dessa loja não apareça como equipamento de outra loja."
// pedido do usuário: "o acesso administrador... ele só cria a loja. Só. O cadastro de
// equipamento é dentro do sistema individualizado da própria loja" — quem cadastra equipamento é
// o Gerente (escopo: a loja dele) ou o Coordenador/Consultor (escopo: o grupo de lojas do setor
// dele), nunca o administrador. Isolamento garantido pela própria rota (/api/rmp/meus-
// equipamentos), nunca por um id vindo do corpo ou da URL.
// pedido do usuário (depois): "no acesso gerente da loja, ele só solicita o cadastro de
// equipamento e solicita a exclusão, quem concretiza a solicitação é o coordenador técnico" —
// Gerente de loja não cadastra/exclui/transfere mais direto (só edita e vê histórico); essas três
// ações viram uma rmp_solicitacoes pendente, que só o Coordenador Técnico do mesmo setor aprova
// ou recusa. Coordenador/Consultor continuam agindo direto, sem solicitação nenhuma.
test('RMP — Equipamentos: cada um cadastra dentro do próprio "globo" (loja do gerente, setor do coordenador/consultor), admin não participa', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-equipamentos-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;

    const loginNsa = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nsa-teste.com', senha: 'senha1234' }),
    });
    const { token: tokenNsa } = await loginNsa.json();
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    // admin cadastra só a loja e o setor — não mexe em equipamento nenhum
    const { setor } = await (await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Centro' }),
    })).json();
    const { unidade: lojaACriada } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja A' }),
    })).json();
    const { unidade: lojaA } = await (await fetch(`${base}/api/rmp/unidades/${lojaACriada.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja A', setor_id: setor.id, sigla: 'LJA' }),
    })).json();
    const { unidade: lojaBCriada } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja B' }),
    })).json();
    const { unidade: lojaB } = await (await fetch(`${base}/api/rmp/unidades/${lojaBCriada.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja B', setor_id: setor.id }),
    })).json();
    const { unidade: lojaFora } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Fora Do Setor' }),
    })).json();

    const negadoAdmin = await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authNsa });
    assert.equal(negadoAdmin.status, 403);

    // Gerente de loja — atribuído à Loja A
    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente A', usuario: 'gerente.a', email: 'gerente.a@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaA.id }),
    });
    const { token: tokenGerenteSemLoja } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.a', senha: 'senha1234' }),
    })).json();
    const authGerente = { Authorization: `Bearer ${tokenGerenteSemLoja}` };

    // Gerente sem loja nenhuma (flutuando) não consegue nem solicitar
    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Solto', usuario: 'gerente.solto', email: 'gerente.solto@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja' }),
    });
    const { token: tokenGerenteSolto } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.solto', senha: 'senha1234' }),
    })).json();

    // Coordenador técnico atribuído ao Setor Centro (grupo com Loja A e Loja B) — criado antes do
    // fluxo de solicitação do Gerente A porque é ele quem vai aprovar.
    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Coordenador Centro', usuario: 'coordenador.centro', email: 'coordenador.centro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id }),
    });
    const { token: tokenCoordenador } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coordenador.centro', senha: 'senha1234' }),
    })).json();
    const authCoordenador = { Authorization: `Bearer ${tokenCoordenador}` };

    // pedido do usuário: "no acesso gerente da loja, ele só solicita o cadastro de equipamento e
    // solicita a exclusão, quem concretiza a solicitação é o coordenador técnico" — gerente não
    // cadastra mais direto.
    const tentaCadastrarDireto = await fetch(`${base}/api/rmp/meus-equipamentos`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Geladeira', modelo: 'Consul 300L' }),
    });
    assert.equal(tentaCadastrarDireto.status, 403);

    const semLoja = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokenGerenteSolto}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'inclusao', nome: 'Geladeira', modelo: 'Consul 300L' }),
    });
    assert.equal(semLoja.status, 400);

    const semTipoModelo = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'inclusao', nome: 'Geladeira' }),
    });
    assert.equal(semTipoModelo.status, 400);

    // Gerente solicita o cadastro — cria uma solicitação pendente, NÃO o equipamento ainda
    const criarSolicitacao = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'inclusao', nome: 'Geladeira', modelo: 'Consul 300L', numero_serie: 'ABC123', tensao: '220V', data_fabricacao: '2024-01-01' }),
    });
    assert.equal(criarSolicitacao.status, 201);
    const { solicitacao } = await criarSolicitacao.json();
    assert.equal(solicitacao.status, 'pendente');
    assert.equal(solicitacao.unidade_solicitante_id, lojaA.id);
    const listaEquipAntesDeAprovar = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.equal(listaEquipAntesDeAprovar.equipamentos.length, 0);

    // só o Coordenador Técnico aprova — nem o próprio gerente, nem um coordenador de outro setor
    const gerenteTentaAprovar = await fetch(`${base}/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, { method: 'POST', headers: authGerente });
    assert.equal(gerenteTentaAprovar.status, 403);

    const { setor: setorNorte } = await (await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Norte' }),
    })).json();
    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Coordenador Norte', usuario: 'coordenador.norte', email: 'coordenador.norte@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorNorte.id }),
    });
    const { token: tokenCoordNorte } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coordenador.norte', senha: 'senha1234' }),
    })).json();
    const coordNorteTentaAprovar = await fetch(`${base}/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, { method: 'POST', headers: { Authorization: `Bearer ${tokenCoordNorte}` } });
    assert.equal(coordNorteTentaAprovar.status, 404);

    // o Coordenador Centro (do mesmo setor da Loja A) aprova — SÓ AGORA o equipamento nasce
    const aprovarInclusao = await fetch(`${base}/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, { method: 'POST', headers: authCoordenador });
    assert.equal(aprovarInclusao.status, 200);
    const { solicitacao: solicitacaoAprovada } = await aprovarInclusao.json();
    assert.equal(solicitacaoAprovada.status, 'aprovada');
    assert.ok(solicitacaoAprovada.equipamento_id);

    // aprovar de novo não faz nada (já foi analisada)
    const aprovarDeNovo = await fetch(`${base}/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, { method: 'POST', headers: authCoordenador });
    assert.equal(aprovarDeNovo.status, 400);

    const listaEquipDepoisDeAprovar = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.equal(listaEquipDepoisDeAprovar.equipamentos.length, 1);
    const equipA = listaEquipDepoisDeAprovar.equipamentos[0];
    assert.equal(equipA.id, solicitacaoAprovada.equipamento_id);
    assert.equal(equipA.unidade_id, lojaA.id);
    assert.equal(equipA.tensao, '220V');
    assert.equal(equipA.data_fabricacao, '2024-01-01');
    // pedido do usuário: "o código interno... o sistema definirá o código com a sigla da loja" —
    // código automático, nunca pedido no corpo, sempre começando pela sigla da loja (Loja A tem
    // sigla "LJA" cadastrada ali em cima).
    assert.ok(equipA.codigo_interno && equipA.codigo_interno.startsWith('LJA'), `código interno inesperado: ${equipA.codigo_interno}`);

    // editar continua direto pro gerente (só cadastro/exclusão/transferência viram solicitação) —
    // e não deixa trocar o código interno editando (ele nem é aceito no corpo)
    const tentaTrocarCodigo = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}`, {
      method: 'PUT', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Geladeira', modelo: 'Consul 300L', codigo_interno: 'FORJADO' }),
    });
    const { equipamento: equipATentouTrocar } = await tentaTrocarCodigo.json();
    assert.equal(equipATentouTrocar.codigo_interno, equipA.codigo_interno);

    const listaGerente = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.equal(listaGerente.equipamentos.length, 1);
    assert.equal(listaGerente.lojas.length, 1);

    // sem escolher a loja (tem mais de uma no setor), não deixa criar
    const semEscolherLoja = await fetch(`${base}/api/rmp/meus-equipamentos`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira', modelo: 'XPTO 2000' }),
    });
    assert.equal(semEscolherLoja.status, 400);

    // não deixa escolher uma loja de fora do setor dele
    const lojaForaDoSetor = await fetch(`${base}/api/rmp/meus-equipamentos`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira', modelo: 'XPTO 2000', unidade_id: lojaFora.id }),
    });
    assert.equal(lojaForaDoSetor.status, 400);

    // cadastra na Loja B (do setor dele)
    const criarEquipB = await fetch(`${base}/api/rmp/meus-equipamentos`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira', modelo: 'XPTO 2000', unidade_id: lojaB.id }),
    });
    assert.equal(criarEquipB.status, 201);
    const { equipamento: equipB } = await criarEquipB.json();
    // Loja B não tem sigla cadastrada — cai no fallback derivado do nome ("Loja B" -> "LOJ")
    assert.ok(equipB.codigo_interno && equipB.codigo_interno.startsWith('LOJ'), `código interno inesperado: ${equipB.codigo_interno}`);
    assert.equal(equipB.unidade_id, lojaB.id);

    // o coordenador vê as duas lojas do setor (a dele e a Loja A, do gerente)
    const listaCoordenador = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authCoordenador })).json();
    assert.equal(listaCoordenador.equipamentos.length, 2);
    assert.equal(listaCoordenador.lojas.length, 2);

    // mas o gerente da Loja A continua só vendo a própria loja — nunca o equipamento da Loja B
    const listaGerenteDepois = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.equal(listaGerenteDepois.equipamentos.length, 1);
    assert.equal(listaGerenteDepois.equipamentos[0].id, equipA.id);

    // editar não deixa trocar de loja (o corpo nem aceita unidade_id — ela não muda)
    const editarEquipA = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}`, {
      method: 'PUT', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Geladeira', modelo: 'Consul 400L', numero_serie: 'ABC123', unidade_id: lojaB.id }),
    });
    const { equipamento: equipAEditado } = await editarEquipA.json();
    assert.equal(equipAEditado.modelo, 'Consul 400L');
    assert.equal(equipAEditado.unidade_id, lojaA.id);

    // coordenador não edita equipamento de loja fora do próprio setor (não existe nenhum caso
    // aqui, mas o gerente também não pode editar o equipamento da Loja B, fora do seu escopo)
    const editarForaDoEscopo = await fetch(`${base}/api/rmp/meus-equipamentos/${equipB.id}`, {
      method: 'PUT', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira', modelo: 'Outra' }),
    });
    assert.equal(editarForaDoEscopo.status, 404);

    // gerente também não vê/mexe no histórico de equipamento fora do seu escopo (equipB ainda
    // está na Loja B aqui — só muda pra Loja A mais abaixo, na transferência)
    const historicoForaDoEscopo = await fetch(`${base}/api/rmp/meus-equipamentos/${equipB.id}/historico`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ descricao: 'Não deveria entrar' }),
    });
    assert.equal(historicoForaDoEscopo.status, 404);

    // pedido do usuário: "...transferência para uma outra unidade" — gerente não transfere mais
    // direto, precisa solicitar (ver mais abaixo)
    const transferirDireto = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/transferir`, {
      method: 'PUT', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ unidade_id: lojaA.id }),
    });
    assert.equal(transferirDireto.status, 403);

    // coordenador transfere o equipamento da Loja B pra Loja A (as duas no escopo dele)
    const transferirOk = await fetch(`${base}/api/rmp/meus-equipamentos/${equipB.id}/transferir`, {
      method: 'PUT', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ unidade_id: lojaA.id }),
    });
    assert.equal(transferirOk.status, 200);
    const { equipamento: equipBTransferido } = await transferirOk.json();
    assert.equal(equipBTransferido.unidade_id, lojaA.id);

    // não deixa transferir pra loja fora do escopo (fora do setor)
    const transferirForaDoEscopo = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/transferir`, {
      method: 'PUT', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ unidade_id: lojaFora.id }),
    });
    assert.equal(transferirForaDoEscopo.status, 400);

    // pedido do usuário: "...histórico de manutenção" — a transferência já entrou sozinha na
    // linha do tempo do equipamento, e dá pra acrescentar um registro manual também
    const historicoDepoisDaTransferencia = await (await fetch(`${base}/api/rmp/meus-equipamentos/${equipB.id}/historico`, { headers: authGerente })).json();
    assert.equal(historicoDepoisDaTransferencia.historico.length, 1);
    assert.equal(historicoDepoisDaTransferencia.historico[0].tipo, 'transferencia');

    const semDescricao = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/historico`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ descricao: '' }),
    });
    assert.equal(semDescricao.status, 400);

    const addHistorico = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/historico`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ descricao: 'Troca de gás' }),
    });
    assert.equal(addHistorico.status, 201);
    const historicoEquipA = await (await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/historico`, { headers: authGerente })).json();
    assert.equal(historicoEquipA.historico.length, 1);
    assert.equal(historicoEquipA.historico[0].tipo, 'manutencao');
    assert.equal(historicoEquipA.historico[0].descricao, 'Troca de gás');

    // pedido do usuário: "ao final do cadastro o sistema cria a ficha cadastral do equipamento e
    // gera um QR code... abre uma página sem precisar logar pra abrir uma demanda" — ficha e
    // linha do tempo pelo token, sem nenhum header de autenticação.
    const fichaPublica = await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}`);
    assert.equal(fichaPublica.status, 200);
    const { equipamento: fichaEquipA } = await fichaPublica.json();
    assert.equal(fichaEquipA.nome, 'Geladeira');
    assert.equal(fichaEquipA.loja_nome, 'Loja A');
    assert.equal(fichaEquipA.codigo_interno, equipA.codigo_interno);
    assert.equal(fichaEquipA.qr_token, undefined);
    assert.equal(fichaEquipA.empresa_id, undefined);

    const fichaTokenInvalido = await fetch(`${base}/api/rmp/equip-publico/0000000000000000000000000000000000000000000000`);
    assert.equal(fichaTokenInvalido.status, 404);

    const linhaPublicaAntes = await (await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/linha-do-tempo`)).json();
    assert.equal(linhaPublicaAntes.linha_do_tempo.length, 1); // só o "Troca de gás" registrado ali em cima
    assert.equal(linhaPublicaAntes.linha_do_tempo[0].tipo, 'manutencao');

    // pedido do usuário: "no cadastro do equipamento precisa ter uma foto" — foto opcional, vai e
    // volta pela mesma indireção de armazenamento de toda foto do sistema (`{__foto_ref}`).
    const fotoTeste = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const criarEquipComFoto = await fetch(`${base}/api/rmp/meus-equipamentos`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira com foto', modelo: 'XPTO 3000', unidade_id: lojaB.id, foto: fotoTeste }),
    });
    assert.equal(criarEquipComFoto.status, 201);
    const { equipamento: equipFoto } = await criarEquipComFoto.json();
    assert.equal(equipFoto.foto, fotoTeste); // hidratada na resposta

    // a lista também devolve a foto já hidratada (não existe GET /:id separado — a Ficha
    // cadastral reaproveita a mesma lista, ver app.js)
    const listaComFoto = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authCoordenador })).json();
    const equipFotoNaLista = listaComFoto.equipamentos.find((e) => e.id === equipFoto.id);
    assert.equal(equipFotoNaLista.foto, fotoTeste);

    // editar sem mandar o campo `foto` mantém a foto que já tinha (evita duplicar a cada edição)
    const editarSemMexerNaFoto = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'PUT', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira com foto', modelo: 'XPTO 3000 v2' }),
    });
    const { equipamento: equipFotoEditado } = await editarSemMexerNaFoto.json();
    assert.equal(equipFotoEditado.foto, fotoTeste);

    // remover a foto de propósito manda `foto: null`
    const removerFoto = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'PUT', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Fritadeira com foto', modelo: 'XPTO 3000 v2', foto: null }),
    });
    const { equipamento: equipSemFotoMais } = await removerFoto.json();
    assert.equal(equipSemFotoMais.foto, null);

    // pedido do usuário: "se for excluir um equipamento precisa colocar senha e justificar o
    // motivo, sendo excluído precisa ter um histórico de equipamentos excluídos" — exclusão
    // DIRETA (Coordenador/Consultor, sem passar por solicitação).
    const excluirSemSenha = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'DELETE', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ motivo: 'Equipamento sucateado' }),
    });
    assert.equal(excluirSemSenha.status, 401);

    const excluirSenhaErrada = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'DELETE', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: 'senhaerrada', motivo: 'Equipamento sucateado' }),
    });
    assert.equal(excluirSenhaErrada.status, 401);

    const excluirSemMotivo = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'DELETE', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: 'senha1234' }),
    });
    assert.equal(excluirSemMotivo.status, 400);

    const excluirOk = await fetch(`${base}/api/rmp/meus-equipamentos/${equipFoto.id}`, {
      method: 'DELETE', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: 'senha1234', motivo: 'Equipamento sucateado' }),
    });
    assert.equal(excluirOk.status, 200);

    const listaSemEquipFoto = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authCoordenador })).json();
    assert.ok(!listaSemEquipFoto.equipamentos.some((e) => e.id === equipFoto.id));

    // entrou no histórico de equipamentos excluídos — gerente não acessa esse histórico (só
    // Coordenador/Consultor); a lista não traz foto (só o detalhe)
    const gerenteNaoVeExcluidos = await fetch(`${base}/api/rmp/equipamentos-excluidos`, { headers: authGerente });
    assert.equal(gerenteNaoVeExcluidos.status, 403);

    const excluidosDireto = await (await fetch(`${base}/api/rmp/equipamentos-excluidos`, { headers: authCoordenador })).json();
    assert.equal(excluidosDireto.excluidos.length, 1);
    const excluidoDireto = excluidosDireto.excluidos[0];
    assert.equal(excluidoDireto.equipamento_id, equipFoto.id);
    assert.equal(excluidoDireto.motivo, 'Equipamento sucateado');
    assert.equal(excluidoDireto.excluido_por_nome, 'Coordenador Centro');
    assert.equal(excluidoDireto.foto, undefined);

    // coordenador de outro setor não vê (igual ao resto do RMP — isso NÃO é a Biblioteca, que é
    // de propósito compartilhada entre setores)
    const excluidosCoordNorte = await (await fetch(`${base}/api/rmp/equipamentos-excluidos`, { headers: { Authorization: `Bearer ${tokenCoordNorte}` } })).json();
    assert.equal(excluidosCoordNorte.excluidos.length, 0);

    // detalhe traz a foto (foi removida antes de excluir, então aqui vem null)
    const detalheExcluido = await (await fetch(`${base}/api/rmp/equipamentos-excluidos/${excluidoDireto.id}`, { headers: authCoordenador })).json();
    assert.equal(detalheExcluido.excluido.foto, null);

    const detalheExcluidoNaoEncontrado = await fetch(`${base}/api/rmp/equipamentos-excluidos/999999`, { headers: authCoordenador });
    assert.equal(detalheExcluidoNaoEncontrado.status, 404);

    // pedido do usuário (confirmado): usuário e senha são conferidos na própria página pública,
    // sem virar sessão — identifica quem abriu a demanda sem precisar logar no sistema.
    const demandaSenhaErrada = await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/demandas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'gerente.a', senha: 'senhaerrada', problema: 'Não gela', status: 'defeito' }),
    });
    assert.equal(demandaSenhaErrada.status, 401);

    const demandaSemProblema = await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/demandas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'gerente.a', senha: 'senha1234', problema: '', status: 'defeito' }),
    });
    assert.equal(demandaSemProblema.status, 400);

    const demandaStatusInvalido = await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/demandas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'gerente.a', senha: 'senha1234', problema: 'Não gela', status: 'quebrado' }),
    });
    assert.equal(demandaStatusInvalido.status, 400);

    const demandaOk = await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/demandas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'Gerente.A', senha: 'senha1234', problema: 'Não gela mais', status: 'inoperante' }),
    });
    assert.equal(demandaOk.status, 201);

    const linhaPublicaDepois = await (await fetch(`${base}/api/rmp/equip-publico/${equipA.qr_token}/linha-do-tempo`)).json();
    assert.equal(linhaPublicaDepois.linha_do_tempo.length, 2);
    assert.equal(linhaPublicaDepois.linha_do_tempo[0].tipo, 'demanda'); // mais recente primeiro
    assert.ok(linhaPublicaDepois.linha_do_tempo[0].descricao.includes('Não gela mais'));

    // a mesma demanda aparece também na tela autenticada (Histórico de manutenção) de quem opera a loja
    const historicoAutenticadoComDemanda = await (await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/historico`, { headers: authGerente })).json();
    assert.equal(historicoAutenticadoComDemanda.historico.length, 2);
    assert.ok(historicoAutenticadoComDemanda.historico.some((h) => h.tipo === 'demanda'));

    // pedido do usuário: "...ou até mesmo solicitação de abertura de demanda" — quem já está
    // logado abre a demanda sem reconferir usuário/senha
    const demandaAutenticadaSemProblema = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/demandas`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ problema: '', status: 'defeito' }),
    });
    assert.equal(demandaAutenticadaSemProblema.status, 400);

    const demandaAutenticadaOk = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/demandas`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ problema: 'Fazendo barulho estranho', status: 'falha' }),
    });
    assert.equal(demandaAutenticadaOk.status, 201);

    const historicoComDuasDemandas = await (await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/historico`, { headers: authGerente })).json();
    assert.equal(historicoComDuasDemandas.historico.length, 3);
    assert.equal(historicoComDuasDemandas.historico.filter((h) => h.tipo === 'demanda').length, 2);

    // pedido do usuário: "o acesso Adriel da VAD abriu uma demanda mas não apareceu pro Júlio, que
    // é o coordenador técnico do setor" — GET /api/rmp/demandas: gerente só vê as dele, Coordenador
    // vê todas do setor, Coordenador de outro setor não vê nada
    const demandasDoGerente = await (await fetch(`${base}/api/rmp/demandas`, { headers: authGerente })).json();
    assert.equal(demandasDoGerente.demandas.length, 2);
    assert.equal(demandasDoGerente.escopo, 'loja');

    const demandasDoCoordenador = await (await fetch(`${base}/api/rmp/demandas`, { headers: authCoordenador })).json();
    assert.equal(demandasDoCoordenador.demandas.length, 2);
    assert.equal(demandasDoCoordenador.escopo, 'setor');
    assert.equal(demandasDoCoordenador.demandas[0].unidade_nome, 'Loja A');

    const demandasDoCoordNorte = await (await fetch(`${base}/api/rmp/demandas`, { headers: { Authorization: `Bearer ${tokenCoordNorte}` } })).json();
    assert.equal(demandasDoCoordNorte.demandas.length, 0);

    // pedido do usuário: "é muito importante que o consultor e gerente... possam [ver] a demanda,
    // isso evita que seja aberta nova demanda" — o Coordenador abre uma demanda direto (não é só o
    // gerente que abre), e ela aparece pro Gerente mesmo sem ter sido ele quem abriu
    const demandaPeloCoordenador = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}/demandas`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ problema: 'Vazando água', status: 'defeito' }),
    });
    assert.equal(demandaPeloCoordenador.status, 201);
    const demandasDoGerenteDepois = await (await fetch(`${base}/api/rmp/demandas`, { headers: authGerente })).json();
    assert.equal(demandasDoGerenteDepois.demandas.length, 3);

    // pedido do usuário: "...transferência para uma outra unidade" — gerente solicita, não deixa
    // escolher destino fora do setor dele, e só o Coordenador Técnico aprova ou recusa
    // pedido do usuário: "precisa solicitar o motivo para quando chegar no sistema do coordenador
    // ele saber o motivo para decidir aprovar ou não" — motivo é obrigatório pra transferência/exclusão
    const transferenciaSemMotivo = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'transferencia', equipamento_id: equipA.id, unidade_destino_id: lojaB.id }),
    });
    assert.equal(transferenciaSemMotivo.status, 400);

    const transferenciaForaDoSetor = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'transferencia', equipamento_id: equipA.id, unidade_destino_id: lojaFora.id, motivo: 'Loja B precisa de geladeira' }),
    });
    assert.equal(transferenciaForaDoSetor.status, 400);

    const solicitarTransferencia = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'transferencia', equipamento_id: equipA.id, unidade_destino_id: lojaB.id, motivo: 'Loja B precisa de geladeira' }),
    });
    assert.equal(solicitarTransferencia.status, 201);
    const { solicitacao: solicitacaoTransferencia } = await solicitarTransferencia.json();
    assert.equal(solicitacaoTransferencia.motivo, 'Loja B precisa de geladeira');

    const gerenteTentaRecusar = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoTransferencia.id}/recusar`, { method: 'POST', headers: authGerente });
    assert.equal(gerenteTentaRecusar.status, 403);
    const coordNorteTentaRecusar = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoTransferencia.id}/recusar`, { method: 'POST', headers: { Authorization: `Bearer ${tokenCoordNorte}` } });
    assert.equal(coordNorteTentaRecusar.status, 404);

    const recusarTransferencia = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoTransferencia.id}/recusar`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ motivo: 'Loja B não precisa dessa geladeira agora' }),
    });
    assert.equal(recusarTransferencia.status, 200);
    const { solicitacao: solicitacaoRecusada } = await recusarTransferencia.json();
    assert.equal(solicitacaoRecusada.status, 'recusada');
    assert.equal(solicitacaoRecusada.motivo_recusa, 'Loja B não precisa dessa geladeira agora');

    const recusarDeNovo = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoTransferencia.id}/recusar`, { method: 'POST', headers: authCoordenador });
    assert.equal(recusarDeNovo.status, 400);

    // recusada — o equipamento continua na Loja A
    const listaGerenteAposRecusa = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.ok(listaGerenteAposRecusa.equipamentos.some((e) => e.id === equipA.id && e.unidade_id === lojaA.id));

    // pedido do usuário: "...exclusão" — gerente não exclui mais direto, precisa solicitar; só
    // concretiza quando o Coordenador Técnico aprova (equipB foi transferido pra Loja A ali em
    // cima, então sobra ele na lista do gerente depois de aprovada a exclusão do equipA)
    const excluirDireto = await fetch(`${base}/api/rmp/meus-equipamentos/${equipA.id}`, { method: 'DELETE', headers: authGerente });
    assert.equal(excluirDireto.status, 403);

    const exclusaoSemMotivo = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'exclusao', equipamento_id: equipA.id }),
    });
    assert.equal(exclusaoSemMotivo.status, 400);

    const solicitarExclusao = await fetch(`${base}/api/rmp/solicitacoes`, {
      method: 'POST', headers: { ...authGerente, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'exclusao', equipamento_id: equipA.id, motivo: 'Geladeira quebrou de vez' }),
    });
    assert.equal(solicitarExclusao.status, 201);
    const { solicitacao: solicitacaoExclusao } = await solicitarExclusao.json();
    assert.equal(solicitacaoExclusao.motivo, 'Geladeira quebrou de vez');

    // pedido do usuário: "se for excluir um equipamento precisa colocar senha" — aprovar a
    // exclusão É o momento em que o equipamento some de verdade, por isso exige a senha de quem
    // está aprovando (o motivo o gerente já deu ao pedir, não precisa de novo).
    const aprovarExclusaoSemSenha = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoExclusao.id}/aprovar`, { method: 'POST', headers: authCoordenador });
    assert.equal(aprovarExclusaoSemSenha.status, 401);
    const aprovarExclusaoSenhaErrada = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoExclusao.id}/aprovar`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: 'senhaerrada' }),
    });
    assert.equal(aprovarExclusaoSenhaErrada.status, 401);

    const aprovarExclusao = await fetch(`${base}/api/rmp/solicitacoes/${solicitacaoExclusao.id}/aprovar`, {
      method: 'POST', headers: { ...authCoordenador, 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: 'senha1234' }),
    });
    assert.equal(aprovarExclusao.status, 200);

    // vira histórico de equipamento excluído — motivo veio da solicitação do gerente (o outro
    // registro, de índice 1, é a "Fritadeira com foto" excluída direto ali em cima; mais recente
    // primeiro, por isso essa exclusão por solicitação aparece em 1º)
    const excluidos = await (await fetch(`${base}/api/rmp/equipamentos-excluidos`, { headers: authCoordenador })).json();
    assert.equal(excluidos.excluidos.length, 2);
    assert.equal(excluidos.excluidos[0].equipamento_id, equipA.id);
    assert.equal(excluidos.excluidos[0].motivo, 'Geladeira quebrou de vez');
    assert.equal(excluidos.excluidos[0].foto, undefined); // lista não traz foto (só o detalhe)

    const listaGerenteDepoisDeExcluir = await (await fetch(`${base}/api/rmp/meus-equipamentos`, { headers: authGerente })).json();
    assert.equal(listaGerenteDepoisDeExcluir.equipamentos.length, 1);
    assert.equal(listaGerenteDepoisDeExcluir.equipamentos[0].id, equipB.id);

    // o histórico das solicitações aparece pro gerente (as dele) e pro coordenador (as do setor)
    const minhasSolicitacoes = await (await fetch(`${base}/api/rmp/solicitacoes`, { headers: authGerente })).json();
    assert.equal(minhasSolicitacoes.podeAprovar, false);
    assert.equal(minhasSolicitacoes.solicitacoes.length, 3); // inclusão, transferência (recusada) e exclusão
    const solicitacoesCoordenador = await (await fetch(`${base}/api/rmp/solicitacoes`, { headers: authCoordenador })).json();
    assert.equal(solicitacoesCoordenador.podeAprovar, true);
    assert.equal(solicitacoesCoordenador.solicitacoes.length, 3);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "quem faz o cadastro de técnico é só o coordenador... pra os técnicos de seu
// setor... precisa ter um menu separado também, escala de folga... o gerente de loja apenas
// visualiza o cadastro do técnico que está cadastrado em sua loja e a sua escala de trabalho sem
// poder editar ou excluir".
test('RMP — Técnicos: só o coordenador cadastra/edita/exclui (preso ao próprio setor), gerente só visualiza', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-tecnicos-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;

    const loginNsa = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nsa-teste.com', senha: 'senha1234' }),
    });
    const { token: tokenNsa } = await loginNsa.json();
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    // dois setores, cada um com uma loja — pra testar isolamento entre setores
    const { setor: setorCentro } = await (await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Centro' }),
    })).json();
    const { setor: setorNorte } = await (await fetch(`${base}/api/rmp/setores`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Setor Norte' }),
    })).json();
    const { unidade: lojaCentroCriada } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Centro' }),
    })).json();
    await fetch(`${base}/api/rmp/unidades/${lojaCentroCriada.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Centro', setor_id: setorCentro.id }),
    });
    // segunda loja do mesmo setor — usada pra testar que transferir a loja fixa não muda o login
    const { unidade: lojaCentro2Criada } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Centro Dois' }),
    })).json();
    await fetch(`${base}/api/rmp/unidades/${lojaCentro2Criada.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Centro Dois', setor_id: setorCentro.id }),
    });

    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Coordenador Centro', usuario: 'coord.centro', email: 'coord.centro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorCentro.id }),
    });
    const { token: tokenCoordCentro } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coord.centro', senha: 'senha1234' }),
    })).json();
    const authCoordCentro = { Authorization: `Bearer ${tokenCoordCentro}` };

    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Coordenador Norte', usuario: 'coord.norte', email: 'coord.norte@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorNorte.id }),
    });
    const { token: tokenCoordNorte } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coord.norte', senha: 'senha1234' }),
    })).json();
    const authCoordNorte = { Authorization: `Bearer ${tokenCoordNorte}` };

    await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Centro', usuario: 'gerente.centro', email: 'gerente.centro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaCentroCriada.id }),
    });
    const { token: tokenGerenteCentro } = await (await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gerente.centro', senha: 'senha1234' }),
    })).json();
    const authGerenteCentro = { Authorization: `Bearer ${tokenGerenteCentro}` };

    // gerente não cadastra técnico
    const gerenteTentaCriar = await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authGerenteCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João' }),
    });
    assert.equal(gerenteTentaCriar.status, 403);

    // coordenador do Centro cadastra um técnico — vai preso ao próprio setor automaticamente
    const criarTecnico = await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João Técnico', telefone: '11999999999' }),
    });
    assert.equal(criarTecnico.status, 201);
    const { tecnico } = await criarTecnico.json();
    assert.equal(tecnico.setor_id, setorCentro.id);
    assert.equal(tecnico.unidade_id, null); // criado sem loja fixa de propósito, pro teste abaixo

    // pedido do usuário: "precisa bloquear se não selecionar a loja fixa para completar o login" —
    // sem loja fixa, o login nem tenta ser criado (ele usa a sigla da loja).
    const loginSemLojaFixa = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/login`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
    });
    assert.equal(loginSemLojaFixa.status, 400);

    const semNome = await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: '' }),
    });
    assert.equal(semNome.status, 400);

    // coordenador do Centro vê o técnico, pode editar
    const listaCoord = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordCentro })).json();
    assert.equal(listaCoord.tecnicos.length, 1);
    assert.equal(listaCoord.podeEditar, true);

    // coordenador do Norte (outro setor) não vê o técnico do Centro
    const listaCoordNorte = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordNorte })).json();
    assert.equal(listaCoordNorte.tecnicos.length, 0);
    const editarForaDoSetor = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authCoordNorte, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Tentando roubar' }),
    });
    assert.equal(editarForaDoSetor.status, 404);

    // pedido do usuário: "no menu equipe no acesso do gerente só aparece o técnico que está
    // designado para a sua loja fixa e ou responsável" — gerente enxerga pela LOJA, não pelo
    // setor inteiro: o técnico ainda não tem loja fixa nenhuma aqui (de propósito, ver acima),
    // então o gerente da loja do Centro ainda não vê ele.
    const listaGerenteSemLoja = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authGerenteCentro })).json();
    assert.equal(listaGerenteSemLoja.tecnicos.length, 0);
    assert.equal(listaGerenteSemLoja.podeEditar, false);
    assert.equal((await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/indicadores`, { headers: authGerenteCentro })).status, 404);
    const gerenteTentaEditar = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authGerenteCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Tentando editar' }),
    });
    assert.equal(gerenteTentaEditar.status, 403);
    const gerenteTentaExcluir = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, { method: 'DELETE', headers: authGerenteCentro });
    assert.equal(gerenteTentaExcluir.status, 403);

    // coordenador do Centro edita de verdade — e já define a loja fixa (faltava, ver bloqueio acima)
    const editarOk = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João Técnico Sênior', telefone: '11988888888', unidade_id: lojaCentroCriada.id }),
    });
    assert.equal(editarOk.status, 200);
    const { tecnico: tecnicoEditado } = await editarOk.json();
    assert.equal(tecnicoEditado.nome, 'João Técnico Sênior');
    assert.equal(tecnicoEditado.unidade_id, lojaCentroCriada.id);

    // agora que o técnico tem loja fixa = Loja Centro, o gerente da Loja Centro passa a ver ele.
    const listaGerenteComLoja = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authGerenteCentro })).json();
    assert.equal(listaGerenteComLoja.tecnicos.length, 1);
    assert.equal((await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/indicadores`, { headers: authGerenteCentro })).status, 200);

    // pedido do usuário: "a ficha terá... demitir, demitir é o mesmo que excluídos, técnicos
    // demitido ficam... inativos... ao readmitir o técnico volta para os ativos" — nasce ativo,
    // escopo de setor/papel igual editar/excluir, demitir desliga o acesso (login) junto.
    assert.equal(tecnico.status, 'ativo');
    const criarLoginTecnico = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/login`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'joao.tecnico@nsa-teste.com' }),
    });
    assert.equal(criarLoginTecnico.status, 201);
    // pedido do usuário: "vamos fazer o sistema criar um login automático será o primeiro nome a
    // sigla da loja e o dia da contratação... tudo maiúsculo" — o Coordenador não digita mais
    // usuário nenhum, o login nasce sozinho (ver gerarLoginAutomaticoTecnico em server.js).
    const { usuario: loginJoaoCriado } = await criarLoginTecnico.json();
    assert.equal(loginJoaoCriado.email, loginJoaoCriado.email.toUpperCase()); // "tudo maiúsculo"
    // pedido do usuário: "o login será o primeiro nome a sigla da loja o número do técnico
    // cadastrado naquela loja e a data Juliana. Ex: dia 31/12, 3º técnico da loja = JOSEVAD3365" —
    // João é o 1º técnico com login criado na Loja Centro (sigla derivada "LOJ", sem sigla
    // explícita cadastrada), então o login esperado é JOAO + LOJ + 1 + dia juliano de hoje.
    const hojeDiaJuliano = String(Math.floor((new Date() - new Date(new Date().getFullYear(), 0, 1)) / 86400000) + 1).padStart(3, '0');
    assert.equal(loginJoaoCriado.email, `JOAOLOJ1${hojeDiaJuliano}`);

    // o PRÓXIMO técnico com login nessa mesma loja recebe o número seguinte (2), nunca reaproveita
    // o 1 mesmo que o João seja demitido depois (ver abaixo) — por isso o contador fica na loja.
    const { tecnico: outroTecnicoCentro } = await (await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Marcia', unidade_id: lojaCentroCriada.id }),
    })).json();
    const loginMarciaResp = await fetch(`${base}/api/rmp/tecnicos/${outroTecnicoCentro.id}/login`, { method: 'POST', headers: authCoordCentro });
    const { usuario: loginMarciaCriado } = await loginMarciaResp.json();
    assert.equal(loginMarciaCriado.email, `MARCIALOJ2${hojeDiaJuliano}`);
    // exclui a Marcia (DELETE de verdade, não demitir) e cria mais um técnico na mesma loja — o
    // número 2 não volta a ser usado, o próximo vai pro 3.
    await fetch(`${base}/api/rmp/tecnicos/${outroTecnicoCentro.id}`, { method: 'DELETE', headers: authCoordCentro });
    const { tecnico: maisUmTecnicoCentro } = await (await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Renata', unidade_id: lojaCentroCriada.id }),
    })).json();
    const loginRenataResp = await fetch(`${base}/api/rmp/tecnicos/${maisUmTecnicoCentro.id}/login`, { method: 'POST', headers: authCoordCentro });
    const { usuario: loginRenataCriado } = await loginRenataResp.json();
    assert.equal(loginRenataCriado.email, `RENATALOJ3${hojeDiaJuliano}`);
    // Renata era só pra provar que o contador não reaproveita o 2 — exclui ela também, pra não
    // sobrar técnico extra nos asserts de contagem lá embaixo.
    await fetch(`${base}/api/rmp/tecnicos/${maisUmTecnicoCentro.id}`, { method: 'DELETE', headers: authCoordCentro });

    // preview (só leitura) do próximo número da loja — não altera o contador de verdade.
    const previewAntes = await (await fetch(`${base}/api/rmp/unidades/${lojaCentroCriada.id}/proximo-numero-tecnico`, { headers: authCoordCentro })).json();
    assert.equal(previewAntes.proximo, 4);
    const previewDeNovo = await (await fetch(`${base}/api/rmp/unidades/${lojaCentroCriada.id}/proximo-numero-tecnico`, { headers: authCoordCentro })).json();
    assert.equal(previewDeNovo.proximo, 4); // chamar de novo não incrementa nada
    assert.equal((await fetch(`${base}/api/rmp/unidades/${lojaCentroCriada.id}/proximo-numero-tecnico`, { headers: authGerenteCentro })).status, 403);
    // nasce sem senha — o próprio técnico define a dele no primeiro acesso (ver POST
    // /api/definir-senha-inicial).
    await loginTecnicoPrimeiroAcesso(base, loginJoaoCriado.email, 'senha1234');
    const loginTecnicoAtivoOk = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginJoaoCriado.email, senha: 'senha1234' }),
    });
    assert.equal(loginTecnicoAtivoOk.status, 200);

    // pedido do usuário: "o primeiro login é único e inalterável, mesmo se for transferido o
    // login continua com a sigla da loja antiga" — transferir a loja fixa (pra outra loja do
    // mesmo setor) não muda o login/sigla já criado.
    const transferirLoja = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João Técnico Sênior', unidade_id: lojaCentro2Criada.id }),
    });
    assert.equal(transferirLoja.status, 200);
    const { tecnico: tecnicoTransferido } = await transferirLoja.json();
    assert.equal(tecnicoTransferido.unidade_id, lojaCentro2Criada.id); // loja fixa mudou...
    const { tecnicos: listaAposTransferir } = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordCentro })).json();
    assert.equal(listaAposTransferir.find((t) => t.id === tecnico.id).usuario_login, loginJoaoCriado.email); // ...o login não

    // transferir a loja fixa pra outra loja do MESMO setor tira o técnico da Equipe do gerente da
    // loja antiga — o escopo do gerente é por loja (fixa/responsável), não pelo setor inteiro.
    const listaGerenteAposTransferir = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authGerenteCentro })).json();
    assert.equal(listaGerenteAposTransferir.tecnicos.length, 0);

    // marcando o técnico como RESPONSÁVEL (não loja fixa) pela Loja Centro, o gerente dela volta a
    // ver ele na Equipe — exatamente o caso do pedido do usuário ("...ele estiver marcado como
    // responsável para a sua loja").
    const marcarResponsavel = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João Técnico Sênior', unidade_id: lojaCentro2Criada.id, unidades_responsavel_ids: [lojaCentroCriada.id] }),
    });
    assert.equal(marcarResponsavel.status, 200);
    const listaGerenteComResponsavel = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authGerenteCentro })).json();
    assert.equal(listaGerenteComResponsavel.tecnicos.length, 1);
    assert.equal((await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/indicadores`, { headers: authGerenteCentro })).status, 200);
    // tira a responsabilidade de novo, pra não bagunçar as contagens dos testes seguintes.
    await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'João Técnico Sênior', unidade_id: lojaCentro2Criada.id, unidades_responsavel_ids: [] }),
    });
    const loginContinuaOk = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginJoaoCriado.email, senha: 'senha1234' }),
    });
    assert.equal(loginContinuaOk.status, 200);

    const gerenteTentaDemitir = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/demitir`, { method: 'POST', headers: authGerenteCentro });
    assert.equal(gerenteTentaDemitir.status, 403);
    const norteTentaDemitir = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/demitir`, { method: 'POST', headers: authCoordNorte });
    assert.equal(norteTentaDemitir.status, 404);

    const demitirOk = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/demitir`, { method: 'POST', headers: authCoordCentro });
    assert.equal(demitirOk.status, 200);
    const { tecnico: tecnicoDemitido } = await demitirOk.json();
    assert.equal(tecnicoDemitido.status, 'inativo');
    assert.ok(tecnicoDemitido.demitido_em);

    // demitido some dos ativos (filtro automático do front), aparece nos inativos, e o login dele
    // não consegue mais entrar.
    const listaAposDemitir = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordCentro })).json();
    assert.equal(listaAposDemitir.tecnicos.find((t) => t.id === tecnico.id).status, 'inativo');
    const loginAposDemitir = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginJoaoCriado.email, senha: 'senha1234' }),
    });
    assert.equal(loginAposDemitir.status, 401);

    // readmitir volta pra ativo e devolve o acesso.
    const readmitirOk = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}/readmitir`, { method: 'POST', headers: authCoordCentro });
    assert.equal(readmitirOk.status, 200);
    const { tecnico: tecnicoReadmitido } = await readmitirOk.json();
    assert.equal(tecnicoReadmitido.status, 'ativo');
    assert.equal(tecnicoReadmitido.demitido_em, null);
    const loginAposReadmitir = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginJoaoCriado.email, senha: 'senha1234' }),
    });
    assert.equal(loginAposReadmitir.status, 200);

    // escala de folga (DSR/banco de horas/compensação/feriado, um dia por vez, ou coletiva) —
    // mesma regra: só o coordenador do mesmo setor cria/exclui.
    const gerenteTentaCriarEscala = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authGerenteCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-10', tipo: 'feriado' }),
    });
    assert.equal(gerenteTentaCriarEscala.status, 403);

    const escalaTipoInvalido = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-10', tipo: 'invalido' }),
    });
    assert.equal(escalaTipoInvalido.status, 400);

    const escalaSemData = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, tipo: 'feriado' }),
    });
    assert.equal(escalaSemData.status, 400);

    const criarEscala = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-10', tipo: 'feriado' }),
    });
    assert.equal(criarEscala.status, 201);
    const { escala } = await criarEscala.json();
    assert.equal(escala.tipo, 'feriado');

    // compensação também é um tipo fixo válido (compensação de banco de horas, sem a modalidade
    // de horário/entrada-saída, que não existe pro técnico do RMP)
    const criarCompensacao = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-12', tipo: 'compensacao' }),
    });
    assert.equal(criarCompensacao.status, 201);

    // pedido do usuário: "o coordenador pode designar se o técnico estará em um determinado dia
    // em uma outra loja" — atribuição de loja usa `unidade_id` em vez de `tipo`, e vira
    // `tipo: 'loja'` salvo com o id da loja; só loja do próprio setor do coordenador.
    const atribuirLoja = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-13', unidade_id: lojaCentroCriada.id }),
    });
    assert.equal(atribuirLoja.status, 201);
    const { escala: escalaLoja } = await atribuirLoja.json();
    assert.equal(escalaLoja.tipo, 'loja');
    assert.equal(escalaLoja.unidade_id, lojaCentroCriada.id);

    // não dá pra atribuir loja como marcação coletiva ("Geral")
    const lojaColetivaInvalida = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ coletiva: true, data: '2027-01-13', unidade_id: lojaCentroCriada.id }),
    });
    assert.equal(lojaColetivaInvalida.status, 400);

    // coordenador do Norte não pode escalar o técnico do Centro (404, técnico não é do seu setor)
    const lojaDeOutroSetor = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordNorte, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-14', unidade_id: lojaCentroCriada.id }),
    });
    assert.equal(lojaDeOutroSetor.status, 404);

    // coordenador do Centro não pode escalar o próprio técnico pra uma loja de outro setor
    // (a loja em si precisa estar no escopo de quem está logado)
    const { unidade: lojaNorteCriada } = await (await fetch(`${base}/api/rmp/unidades`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Norte' }),
    })).json();
    await fetch(`${base}/api/rmp/unidades/${lojaNorteCriada.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja Norte', setor_id: setorNorte.id }),
    });
    const lojaForaDoEscopo = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-14', unidade_id: lojaNorteCriada.id }),
    });
    assert.equal(lojaForaDoEscopo.status, 404);

    // marcar de novo no mesmo dia substitui (um dia só tem um tipo por técnico)
    const substituirEscala = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tecnico_id: tecnico.id, data: '2027-01-10', tipo: 'dsr' }),
    });
    assert.equal(substituirEscala.status, 200);
    const { escala: escalaSubstituida } = await substituirEscala.json();
    assert.equal(escalaSubstituida.id, escala.id);
    assert.equal(escalaSubstituida.tipo, 'dsr');

    // folga coletiva ("Geral") — vale pra equipe inteira do setor
    const criarColetiva = await fetch(`${base}/api/rmp/tecnico-escalas`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ coletiva: true, data: '2027-01-11', tipo: 'dsr' }),
    });
    assert.equal(criarColetiva.status, 201);
    const { escala: coletiva } = await criarColetiva.json();
    assert.equal(coletiva.tecnico_id, null);

    // gerente visualiza a escala do mês (individual + coletiva), mas não apaga — nesse ponto já
    // existem 4: feriado/dsr (01-10), compensação (01-12), loja (01-13) e a coletiva (01-11)
    const escalasGerente = await (await fetch(`${base}/api/rmp/tecnico-escalas?mes=2027-01`, { headers: authGerenteCentro })).json();
    assert.equal(escalasGerente.escalas.length, 4);
    assert.equal(escalasGerente.podeEditar, false);
    const gerenteTentaExcluirEscala = await fetch(`${base}/api/rmp/tecnico-escalas/${escala.id}`, { method: 'DELETE', headers: authGerenteCentro });
    assert.equal(gerenteTentaExcluirEscala.status, 403);

    // coordenador do Norte não enxerga a escala de um técnico/setor que não é o dele
    const escalasCoordNorte = await (await fetch(`${base}/api/rmp/tecnico-escalas?mes=2027-01`, { headers: authCoordNorte })).json();
    assert.equal(escalasCoordNorte.escalas.length, 0);
    const coordNorteTentaExcluir = await fetch(`${base}/api/rmp/tecnico-escalas/${escala.id}`, { method: 'DELETE', headers: authCoordNorte });
    assert.equal(coordNorteTentaExcluir.status, 404);

    // coordenador do Centro apaga a própria marcação
    const excluirEscala = await fetch(`${base}/api/rmp/tecnico-escalas/${escala.id}`, { method: 'DELETE', headers: authCoordCentro });
    assert.equal(excluirEscala.status, 200);
    const escalasDepoisDeExcluir = await (await fetch(`${base}/api/rmp/tecnico-escalas?mes=2027-01`, { headers: authCoordCentro })).json();
    assert.equal(escalasDepoisDeExcluir.escalas.length, 3); // sobram compensação, loja e a coletiva

    // pedido do usuário: "o coordenador terá opção de... remover do setor, se remover do setor
    // ele fica flutuando, outro coordenador conseguirá visualizar o técnico e transferir para o
    // seu setor. O coordenador não consegue transferir pra outro setor, ele só remove do seu
    // setor — o outro coordenador do outro setor que resgata"
    const criarTecnico2 = await fetch(`${base}/api/rmp/tecnicos`, {
      method: 'POST', headers: { ...authCoordCentro, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Maria Técnica' }),
    });
    const { tecnico: tecnico2 } = await criarTecnico2.json();

    // gerente não remove do setor (só o coordenador)
    const gerenteTentaRemover = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/remover-do-setor`, { method: 'POST', headers: authGerenteCentro });
    assert.equal(gerenteTentaRemover.status, 403);
    // coordenador de outro setor não remove um técnico que não é do seu setor
    const coordNorteTentaRemover = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/remover-do-setor`, { method: 'POST', headers: authCoordNorte });
    assert.equal(coordNorteTentaRemover.status, 404);

    const removerDoSetor = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/remover-do-setor`, { method: 'POST', headers: authCoordCentro });
    assert.equal(removerDoSetor.status, 200);
    const { tecnico: tecnicoFlutuando } = await removerDoSetor.json();
    assert.equal(tecnicoFlutuando.setor_id, null);

    // flutuando: sai da lista do Coordenador do Centro, mas aparece (marcado) pro Coordenador e
    // pro Consultor de QUALQUER setor — nunca pro Gerente de loja
    const listaCentroDepoisDeRemover = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordCentro })).json();
    assert.equal(listaCentroDepoisDeRemover.tecnicos.find((t) => t.id === tecnico.id).flutuando, false);
    assert.equal(listaCentroDepoisDeRemover.tecnicos.find((t) => t.id === tecnico2.id).flutuando, true);
    const listaNorteVeFlutuando = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordNorte })).json();
    assert.ok(listaNorteVeFlutuando.tecnicos.find((t) => t.id === tecnico2.id && t.flutuando === true));
    const listaGerenteNaoVeFlutuando = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authGerenteCentro })).json();
    assert.equal(listaGerenteNaoVeFlutuando.tecnicos.find((t) => t.id === tecnico2.id), undefined);

    // só dá pra editar/excluir depois de alguém resgatar — enquanto flutua, nem o Coordenador
    // que removeu consegue mais mexer nele
    const centroTentaEditarFlutuando = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'x' }),
    });
    assert.equal(centroTentaEditarFlutuando.status, 404);

    // gerente não resgata (só o coordenador)
    const gerenteTentaResgatar = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/resgatar`, { method: 'POST', headers: authGerenteCentro });
    assert.equal(gerenteTentaResgatar.status, 403);
    // coordenador do Centro não resgata o próprio técnico que acabou de remover (não é mais dele)
    const centroTentaResgatarProprio = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/resgatar`, { method: 'POST', headers: authCoordCentro });
    assert.equal(centroTentaResgatarProprio.status, 200); // tecnicamente permitido: ele resgata de volta pro próprio setor

    // reseta flutuando de novo pra testar o resgate por OUTRO coordenador
    await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/remover-do-setor`, { method: 'POST', headers: authCoordCentro });
    const resgatarNorte = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/resgatar`, { method: 'POST', headers: authCoordNorte });
    assert.equal(resgatarNorte.status, 200);
    const { tecnico: tecnicoResgatado } = await resgatarNorte.json();
    assert.equal(tecnicoResgatado.setor_id, setorNorte.id);

    // não dá pra resgatar de novo (já não está mais flutuando)
    const resgatarDeNovo = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}/resgatar`, { method: 'POST', headers: authCoordCentro });
    assert.equal(resgatarDeNovo.status, 404);
    // agora é o Coordenador do Norte quem edita/exclui, o do Centro não enxerga mais como seu
    const centroTentaEditarAposResgate = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}`, {
      method: 'PUT', headers: { ...authCoordCentro, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'x' }),
    });
    assert.equal(centroTentaEditarAposResgate.status, 404);
    const norteEditaAposResgate = await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}`, {
      method: 'PUT', headers: { ...authCoordNorte, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Maria Técnica Sênior' }),
    });
    assert.equal(norteEditaAposResgate.status, 200);
    await fetch(`${base}/api/rmp/tecnicos/${tecnico2.id}`, { method: 'DELETE', headers: authCoordNorte });

    // excluir o técnico apaga a escala individual dele junto (não deve sobrar órfã) — a coletiva
    // continua (não pertence a nenhum técnico específico)
    const excluirTecnico = await fetch(`${base}/api/rmp/tecnicos/${tecnico.id}`, { method: 'DELETE', headers: authCoordCentro });
    assert.equal(excluirTecnico.status, 200);
    const listaCoordDepoisDeExcluir = await (await fetch(`${base}/api/rmp/tecnicos`, { headers: authCoordCentro })).json();
    assert.equal(listaCoordDepoisDeExcluir.tecnicos.length, 0);
    const escalasDepoisDeExcluirTecnico = await (await fetch(`${base}/api/rmp/tecnico-escalas?mes=2027-01`, { headers: authCoordCentro })).json();
    assert.equal(escalasDepoisDeExcluirTecnico.escalas.length, 1);
    assert.equal(escalasDepoisDeExcluirTecnico.escalas[0].tecnico_id, null);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// foto de 1x1 válida (PNG) só pra passar no TIPO_FOTO_REGEX/tamanho de extrairFotosProfundo —
// conteúdo em si não importa pro teste, só precisa ser uma data: URI de imagem de verdade.
const FOTO_1X1_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('RMP — Demanda → O.S. → Relatório → Peça: fluxo completo (aprovar/recusar, técnico com login próprio, compra de peça 3-way)', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-os-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    // Setor Centro (Loja A) e Setor Norte (Loja Z, só pra provar isolamento entre setores)
    const { setor: setorCentro } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Centro' }));
    const { setor: setorNorte } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Norte' }));
    const { unidade: lojaACriada } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja A' }));
    await put(`/api/rmp/unidades/${lojaACriada.id}`, authNsa, { nome: 'Loja A', setor_id: setorCentro.id });
    const { unidade: lojaZCriada } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Z' }));
    await put(`/api/rmp/unidades/${lojaZCriada.id}`, authNsa, { nome: 'Loja Z', setor_id: setorNorte.id });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente A', usuario: 'gerente.a', email: 'gerente.a@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaACriada.id });
    const authGerente = await login('gerente.a', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Consultor Centro', usuario: 'consultor.centro', email: 'consultor.centro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_consultor', setor_id: setorCentro.id });
    const authConsultor = await login('consultor.centro', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Centro', usuario: 'coord.centro', email: 'coord.centro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorCentro.id });
    const authCoord = await login('coord.centro', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Norte', usuario: 'coord.norte', email: 'coord.norte@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorNorte.id });
    const authCoordNorte = await login('coord.norte', 'senha1234');

    // equipamento nasce via fluxo de solicitação (gerente pede, coordenador aprova)
    const { solicitacao } = await json(await post('/api/rmp/solicitacoes', authGerente, { tipo: 'inclusao', nome: 'Freezer', modelo: 'Metalfrio 400L' }));
    const { solicitacao: solicitacaoAprovada } = await json(await post(`/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, authCoord));
    const equipamentoId = solicitacaoAprovada.equipamento_id;

    // gerente abre uma demanda (defeito relatado em linguagem leiga)
    const { demanda } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Não está gelando direito', status: 'defeito' }));
    assert.equal(demanda.situacao, 'pendente');

    // coordenador vê o detalhe — equipamento, problema, pode aprovar
    const detalhe1 = await json(await get(`/api/rmp/demandas/${demanda.id}`, authCoord));
    assert.equal(detalhe1.demanda.problema, 'Não está gelando direito');
    assert.equal(detalhe1.podeAprovar, true);
    assert.equal(detalhe1.tecnicosDoSetor.length, 0);

    // consultor não aprova (só visualiza)
    const consultorTentaAprovar = await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authConsultor, { defeito_tecnico: 'x', urgente: false, tecnico_id: 1 });
    assert.equal(consultorTentaAprovar.status, 403);

    // cadastra um técnico no setor do coordenador
    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Pedro Técnico', unidade_id: lojaACriada.id }));

    // falta defeito_tecnico
    const semDefeito = await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { urgente: true, tecnico_id: tecnico.id });
    assert.equal(semDefeito.status, 400);

    // pedido do usuário: "o coordenador ao aprovar a demanda, se ele colocar urgente, o sistema
    // permitirá designar técnico de outro setor, nesse caso aparecerá ex: Paulo (Setor X) na
    // lista" — fora da urgência continua preso ao próprio setor; marcando urgente, libera.
    // Usa um técnico "descartável" (Marcos) só pra esse teste, pra não atrapalhar o Zeca/tecnicoNorte
    // que mais abaixo precisa continuar sem nenhuma O.S. designada.
    const { tecnico: tecnicoDescartavel } = await json(await post('/api/rmp/tecnicos', authCoordNorte, { nome: 'Marcos Técnico' }));
    const naoUrgenteForaDoSetor = await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha no compressor', urgente: false, tecnico_id: tecnicoDescartavel.id });
    assert.equal(naoUrgenteForaDoSetor.status, 400);

    // o detalhe já oferece a lista de técnicos de outros setores, com o nome do setor de cada um
    const detalheComOutros = await json(await get(`/api/rmp/demandas/${demanda.id}`, authCoord));
    const tecnicoDescartavelNaLista = detalheComOutros.tecnicosDeOutrosSetores.find((t) => t.id === tecnicoDescartavel.id);
    assert.equal(tecnicoDescartavelNaLista.setor_nome, 'Setor Norte');

    // urgente: true libera designar o técnico de outro setor
    const urgenteForaDoSetor = await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha no compressor — acionamento emergencial de outro setor', urgente: true, tecnico_id: tecnicoDescartavel.id });
    assert.equal(urgenteForaDoSetor.status, 200);
    const { os: osDoNorte } = await json(urgenteForaDoSetor);
    assert.equal(osDoNorte.tecnico_id, tecnicoDescartavel.id);

    // pedido do usuário: "ao colocar não urgente, só selecionar o técnico, irá aparecer um mini
    // calendário com a escala do técnico selecionado para designar em um dia que ele esteja
    // naquela loja. O coordenador clica no dia e já abre a O.S. e o dia que o técnico irá
    // efetuar o serviço. O mini calendário deverá aparecer com qualquer técnico selecionado até
    // o de outro setor" — técnico descartável só pra esse bloco, pra não mexer na contagem de
    // O.S. do `tecnico` usada mais abaixo (minhas-os etc.).
    const { tecnico: tecnicoCalendario } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Carla Técnica' }));
    await post('/api/rmp/tecnico-escalas', authCoord, { tecnico_id: tecnicoCalendario.id, data: '2027-03-10', tipo: 'dsr' });
    await post('/api/rmp/tecnico-escalas', authCoord, { tecnico_id: tecnicoCalendario.id, data: '2027-03-15', unidade_id: lojaACriada.id });
    // segunda loja do MESMO setor (Centro), pra testar que um dia em que o técnico já está
    // escalado numa loja DIFERENTE da demanda também libera — "o sistema pode permitir designar
    // mesmo se ele estiver em outra loja"
    const { unidade: lojaBCriada } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja B' }));
    await put(`/api/rmp/unidades/${lojaBCriada.id}`, authNsa, { nome: 'Loja B', setor_id: setorCentro.id });
    await post('/api/rmp/tecnico-escalas', authCoord, { tecnico_id: tecnicoCalendario.id, data: '2027-03-17', unidade_id: lojaBCriada.id });

    // pedido do usuário (Chamados): "o coordenador, gerente, consultor clica no dia... e ele
    // consegue agendar e indicar esse técnico" — o mini calendário de Chamados é usado pelos 3
    // acessos (RMP_PAPEIS), não só pelo Coordenador Técnico — por isso consultor também vê a
    // escala agora (antes só o Coordenador via, já que só ele aprovava demanda/reatribuía O.S.).
    const consultorVeEscala = await json(await get(`/api/rmp/tecnicos/${tecnicoCalendario.id}/escala?mes=2027-03`, authConsultor));
    assert.equal(consultorVeEscala.escalas.length, 3);
    // técnico inexistente
    assert.equal((await get(`/api/rmp/tecnicos/999999/escala?mes=2027-03`, authCoord)).status, 404);

    // a escala vem com o nome/sigla da loja já resolvidos
    const escalaCalendario = await json(await get(`/api/rmp/tecnicos/${tecnicoCalendario.id}/escala?mes=2027-03`, authCoord));
    assert.equal(escalaCalendario.escalas.length, 3);
    const diaDeLoja = escalaCalendario.escalas.find((e) => e.data === '2027-03-15');
    assert.equal(diaDeLoja.unidade_nome, 'Loja A');
    assert.ok(diaDeLoja.unidade_sigla);
    const diaDeOutraLoja = escalaCalendario.escalas.find((e) => e.data === '2027-03-17');
    assert.equal(diaDeOutraLoja.unidade_nome, 'Loja B');

    // outro Coordenador (de outro setor) também enxerga — o calendário tem que valer "até o
    // técnico de outro setor", não só o próprio
    const escalaCalendarioOutroSetor = await json(await get(`/api/rmp/tecnicos/${tecnicoCalendario.id}/escala?mes=2027-03`, authCoordNorte));
    assert.equal(escalaCalendarioOutroSetor.escalas.length, 3);

    // demanda aprovada marcando um dia de FOLGA do técnico — barrado
    const { demanda: demandaCalFolga } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Teste calendário — dia de folga', status: 'defeito' }));
    const aprovarDiaDeFolga = await post(`/api/rmp/demandas/${demandaCalFolga.id}/aprovar`, authCoord, { defeito_tecnico: 'x', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-10' });
    assert.equal(aprovarDiaDeFolga.status, 400);

    // data mal formatada é recusada
    const aprovarDataInvalida = await post(`/api/rmp/demandas/${demandaCalFolga.id}/aprovar`, authCoord, { defeito_tecnico: 'x', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '10-03-2027' });
    assert.equal(aprovarDataInvalida.status, 400);

    // clicando no dia em que ele já vai estar na MESMA loja da demanda — libera, e o dia
    // agendado nasce junto na O.S.
    const aprovarDiaDeLoja = await post(`/api/rmp/demandas/${demandaCalFolga.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha detectada em revisão de rotina', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-15' });
    assert.equal(aprovarDiaDeLoja.status, 200);
    const { os: osComDiaDeLoja } = await json(aprovarDiaDeLoja);
    assert.equal(osComDiaDeLoja.data_agendada, '2027-03-15');

    // pedido do usuário: "o sistema pode permitir designar mesmo se ele estiver em outra loja" —
    // dia em que o técnico já está escalado numa loja DIFERENTE da demanda (Loja B, não Loja A)
    // também libera.
    const { demanda: demandaCalOutraLoja } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Teste calendário — dia em outra loja', status: 'defeito' }));
    const aprovarDiaDeOutraLoja = await post(`/api/rmp/demandas/${demandaCalOutraLoja.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha detectada em revisão de rotina', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-17' });
    assert.equal(aprovarDiaDeOutraLoja.status, 200);
    const { os: osComDiaDeOutraLoja } = await json(aprovarDiaDeOutraLoja);
    assert.equal(osComDiaDeOutraLoja.data_agendada, '2027-03-17');

    // dia livre (sem marcação nenhuma) também é aceito
    const { demanda: demandaCalLivre } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Teste calendário — dia livre', status: 'defeito' }));
    const aprovarDiaLivre = await post(`/api/rmp/demandas/${demandaCalLivre.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha detectada em revisão de rotina', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-20' });
    assert.equal(aprovarDiaLivre.status, 200);
    const { os: osComDiaLivre } = await json(aprovarDiaLivre);
    assert.equal(osComDiaLivre.data_agendada, '2027-03-20');

    // pedido do usuário: "aparecerá a quantidade de O.S. para aquele determinado dia, uma
    // bolinha vermelha... com o número de O.S." — uma segunda O.S. no mesmo dia 20 pra conferir
    // que a contagem soma (e não é "lotado"/boolean).
    const { demanda: demandaCalLivre2 } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Teste calendário — dia livre 2', status: 'defeito' }));
    await post(`/api/rmp/demandas/${demandaCalLivre2.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha detectada em revisão de rotina', urgente: false, tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-20' });
    const escalaComContagem = await json(await get(`/api/rmp/tecnicos/${tecnicoCalendario.id}/escala?mes=2027-03`, authCoord));
    assert.equal(escalaComContagem.osPorDia['2027-03-20'], 2);
    assert.equal(escalaComContagem.osPorDia['2027-03-15'], 1);
    assert.equal(escalaComContagem.osPorDia['2027-03-16'], undefined);

    // aprovar sem marcar dia nenhum continua funcionando (data_agendada null)
    const { demanda: demandaSemDia } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Teste calendário — sem dia', status: 'defeito' }));
    const aprovarSemDia = await post(`/api/rmp/demandas/${demandaSemDia.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha detectada em revisão de rotina', urgente: false, tecnico_id: tecnicoCalendario.id });
    assert.equal(aprovarSemDia.status, 200);
    const { os: osSemDia } = await json(aprovarSemDia);
    assert.equal(osSemDia.data_agendada, null);

    // cadastra o técnico que vai seguir sendo usado no resto do teste (Zeca), sem nenhuma O.S.
    const { tecnico: tecnicoNorte } = await json(await post('/api/rmp/tecnicos', authCoordNorte, { nome: 'Zeca Técnico', unidade_id: lojaZCriada.id }));

    // segunda demanda, pra poder testar o fluxo normal (não urgente) com o técnico do próprio setor
    const { demanda: demanda1b } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Não está gelando direito de novo', status: 'defeito' }));

    // aprova de verdade — nasce a O.S.
    const aprovar = await post(`/api/rmp/demandas/${demanda1b.id}/aprovar`, authCoord, { defeito_tecnico: 'Falha no compressor por sobrecarga térmica', urgente: true, tecnico_id: tecnico.id });
    assert.equal(aprovar.status, 200);
    const { os: osAberta } = await json(aprovar);
    assert.match(osAberta.numero, /^\d{8}$/);
    assert.equal(osAberta.tecnico_id, tecnico.id);
    assert.equal(osAberta.situacao, 'aberta');

    // pedido do usuário: "quando aprovado e vira uma o.s a demanda some da tela inicial" — a
    // demanda1b (já aprovada) não aparece mais no histórico/linha do tempo principal do
    // equipamento; só a O.S. que nasceu dela, com uma única entrada.
    const historicoAposAprovar = await json(await get(`/api/rmp/meus-equipamentos/${equipamentoId}/historico`, authGerente));
    assert.ok(!historicoAposAprovar.historico.some((h) => h.demanda_id === demanda1b.id));
    const entradasOsAbertaLogoAposAprovar = historicoAposAprovar.historico.filter((h) => h.os_id === osAberta.id);
    assert.equal(entradasOsAbertaLogoAposAprovar.length, 1);
    assert.equal(entradasOsAbertaLogoAposAprovar[0].tipo, 'os_aberta');

    // pedido do usuário: "após abrir a o.s o sistema precisa permitir editar o técnico trocar
    // colocar outra data etc" — PUT /api/rmp/os/:id/reatribuir, usando a O.S. não urgente que já
    // nasceu com dia agendado (osComDiaLivre: tecnicoCalendario, 2027-03-20, Setor Centro).
    const reatribuirComoGerente = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authGerente, { tecnico_id: tecnico.id });
    assert.equal(reatribuirComoGerente.status, 403);
    // coordenador de outro setor não enxerga essa O.S. (fora do escopo)
    const reatribuirForaDoSetor = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoordNorte, { tecnico_id: tecnico.id });
    assert.equal(reatribuirForaDoSetor.status, 404);
    // O.S. não é urgente — só libera técnico do próprio setor
    const reatribuirTecnicoForaDoSetor = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoord, { tecnico_id: tecnicoDescartavel.id });
    assert.equal(reatribuirTecnicoForaDoSetor.status, 400);
    // dia de folga do novo técnico (tecnico, o mesmo usado em 'Pedro Técnico', não tem escala —
    // usa o dia de DSR do tecnicoCalendario só pra confirmar que a validação de disponibilidade
    // olha a escala do técnico que está sendo designado AGORA, não o anterior)
    const reatribuirDiaDeFolga = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoord, { tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-10' });
    assert.equal(reatribuirDiaDeFolga.status, 400);
    // reatribui de verdade: troca o técnico (tecnicoCalendario → tecnico) e o dia agendado
    const reatribuirOk = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoord, { tecnico_id: tecnico.id, data_agendada: '2027-03-21' });
    assert.equal(reatribuirOk.status, 200);
    const { os: osReatribuida } = await json(reatribuirOk);
    assert.equal(osReatribuida.tecnico_id, tecnico.id);
    assert.equal(osReatribuida.tecnico_nome, 'Pedro Técnico');
    assert.equal(osReatribuida.data_agendada, '2027-03-21');
    // remove o dia agendado (mantendo o técnico)
    const reatribuirSemDia = await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoord, { tecnico_id: tecnico.id, data_agendada: null });
    assert.equal(reatribuirSemDia.status, 200);
    const { os: osSemDiaReatribuida } = await json(reatribuirSemDia);
    assert.equal(osSemDiaReatribuida.data_agendada, null);
    // devolve pro técnico/dia originais — essa O.S. não entra na contagem do 'Minhas O.S.' do
    // Pedro (tecnico) mais abaixo, que espera só a osAberta.
    await put(`/api/rmp/os/${osComDiaLivre.id}/reatribuir`, authCoord, { tecnico_id: tecnicoCalendario.id, data_agendada: '2027-03-20' });

    // pedido do usuário: "na linha do tempo [da página pública do QR Code] o sistema precisa
    // permitir abrir e visualizar o detalhe da O.S.", e "na linha do tempo mostrar o próximo
    // passo: aguardando intervenção do técnico".
    const { equipamentos: equipamentosGerente } = await json(await get('/api/rmp/meus-equipamentos', authGerente));
    const equipPublico = equipamentosGerente.find((e) => e.id === equipamentoId);
    const linhaAberta = await json(await get(`/api/rmp/equip-publico/${equipPublico.qr_token}/linha-do-tempo`));
    const entradaOsAberta = linhaAberta.linha_do_tempo.find((h) => h.os_id === osAberta.id);
    assert.ok(entradaOsAberta.descricao.includes('Aguardando intervenção do técnico'));

    // pedido do usuário: "solicite login e senha para acessar os dados dentro da o.s sem
    // precisar logar" — sem credenciais (ou com credenciais erradas), nenhum dado da O.S. vaza.
    const osPublicaSemLogin = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, {}, {});
    assert.equal(osPublicaSemLogin.status, 401);
    const osPublicaSenhaErrada = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, {}, { usuario: 'gerente.a', senha: 'senha-errada' });
    assert.equal(osPublicaSenhaErrada.status, 401);

    const osPublicaOk = await json(await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, {}, { usuario: 'gerente.a', senha: 'senha1234' }));
    assert.equal(osPublicaOk.os.numero, osAberta.numero);
    assert.equal(osPublicaOk.os.tecnico_nome, tecnico.nome);
    assert.equal(osPublicaOk.os.situacao, 'aberta');
    assert.equal(osPublicaOk.os.relatorio, null);
    assert.ok(osPublicaOk.problema_relatado);
    // pedido do usuário: "lembre de colocar o nome de quem abriu a demanda" — vai junto no
    // detalhe público da O.S., pro passo "Demanda aberta" da linha do tempo mostrar quem foi.
    assert.equal(osPublicaOk.demanda_solicitante_nome, 'Gerente A');

    // token errado ou O.S. de outro equipamento — 404 (mesmo com credenciais válidas)
    assert.equal((await post(`/api/rmp/equip-publico/0000000000000000000000000000000000000000000000/os/${osAberta.id}`, {}, { usuario: 'gerente.a', senha: 'senha1234' })).status, 404);
    assert.equal((await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/999999`, {}, { usuario: 'gerente.a', senha: 'senha1234' })).status, 404);

    // pedido do usuário: "abrir demanda tbm" — gate genérico (ver mostrarFormDemanda na página
    // pública) usa esse mesmo endpoint antes de mostrar o formulário.
    const autenticarGenericoSenhaErrada = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/autenticar`, {}, { usuario: 'gerente.a', senha: 'senha-errada' });
    assert.equal(autenticarGenericoSenhaErrada.status, 401);
    const autenticarGenericoOk = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/autenticar`, {}, { usuario: 'gerente.a', senha: 'senha1234' });
    assert.equal(autenticarGenericoOk.status, 200);

    // pedido do usuário: "quando o técnico concluir o relatório precisa ter opção de gerar PDF...
    // no link precisa inserir login e senha" — não dá pra autenticar pra gerar PDF antes do
    // relatório existir.
    const autenticarPdfAntesDoRelatorio = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'gerente.a', senha: 'senha1234' });
    assert.equal(autenticarPdfAntesDoRelatorio.status, 400);

    // aprovar de novo não faz nada (já analisada)
    const aprovarDeNovo = await post(`/api/rmp/demandas/${demanda1b.id}/aprovar`, authCoord, { defeito_tecnico: 'x', urgente: false, tecnico_id: tecnico.id });
    assert.equal(aprovarDeNovo.status, 400);

    // detalhe da demanda já mostra a O.S. vinculada
    const detalhe2 = await json(await get(`/api/rmp/demandas/${demanda1b.id}`, authGerente));
    assert.equal(detalhe2.demanda.situacao, 'aprovada');
    assert.equal(detalhe2.os.id, osAberta.id);

    // recusar uma segunda demanda, separada, pra testar o fluxo de recusa
    const { demanda: demanda2 } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Barulho estranho', status: 'falha' }));
    const recusarSemMotivo = await post(`/api/rmp/demandas/${demanda2.id}/recusar`, authCoord, {});
    assert.equal(recusarSemMotivo.status, 400);
    const recusar = await post(`/api/rmp/demandas/${demanda2.id}/recusar`, authCoord, { motivo: 'Já resolvido na visita anterior' });
    assert.equal(recusar.status, 200);
    const { demanda: demandaRecusada } = await json(recusar);
    assert.equal(demandaRecusada.situacao, 'recusada');
    const recusarDeNovo = await post(`/api/rmp/demandas/${demanda2.id}/recusar`, authCoord, { motivo: 'outra' });
    assert.equal(recusarDeNovo.status, 400);

    // pedido do usuário: "se a demanda for reprovada fica na linha do tempo da tela inicial com a
    // cor mais opaca igual o card de o.s finalizada e aparecendo o motivo, fica desse jeito por 7
    // dias após isso ela some" — logo após recusar, aparece (tanto na tela autenticada quanto na
    // página pública) marcada como 'demanda_recusada', com o motivo na descrição.
    const historicoComRecusada = await json(await get(`/api/rmp/meus-equipamentos/${equipamentoId}/historico`, authGerente));
    const entradaRecusada = historicoComRecusada.historico.find((h) => h.demanda_id === demanda2.id);
    assert.ok(entradaRecusada);
    assert.equal(entradaRecusada.tipo, 'demanda_recusada');
    assert.ok(entradaRecusada.descricao.includes('Motivo: Já resolvido na visita anterior'));
    const linhaPublicaComRecusada = await json(await get(`/api/rmp/equip-publico/${equipPublico.qr_token}/linha-do-tempo`));
    const entradaPublicaRecusada = linhaPublicaComRecusada.linha_do_tempo.find((h) => h.demanda_id === demanda2.id);
    assert.ok(entradaPublicaRecusada);
    assert.equal(entradaPublicaRecusada.tipo, 'demanda_recusada');

    // passados mais de 7 dias da recusa, some das duas telas (só fica nas O.S. abertas/finalizadas)
    const dbComDemandaVelha = JSON.parse(fs.readFileSync(dbTemp, 'utf8'));
    const demandaNoArquivo = dbComDemandaVelha.rmp_demandas.find((d) => d.id === demanda2.id);
    demandaNoArquivo.analisado_em = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    fs.writeFileSync(dbTemp, JSON.stringify(dbComDemandaVelha));
    const historicoDepoisDe7Dias = await json(await get(`/api/rmp/meus-equipamentos/${equipamentoId}/historico`, authGerente));
    assert.ok(!historicoDepoisDe7Dias.historico.some((h) => h.demanda_id === demanda2.id));
    const linhaPublicaDepoisDe7Dias = await json(await get(`/api/rmp/equip-publico/${equipPublico.qr_token}/linha-do-tempo`));
    assert.ok(!linhaPublicaDepoisDe7Dias.linha_do_tempo.some((h) => h.demanda_id === demanda2.id));

    // O.S.: coordenador do Norte (outro setor) não enxerga
    const osForaDoSetor = await get(`/api/rmp/os/${osAberta.id}`, authCoordNorte);
    assert.equal(osForaDoSetor.status, 404);
    // gerente/consultor do próprio setor/loja enxergam
    assert.equal((await get(`/api/rmp/os/${osAberta.id}`, authGerente)).status, 200);
    assert.equal((await get(`/api/rmp/os/${osAberta.id}`, authConsultor)).status, 200);

    // pedido do usuário: "crie um menu ordem de serviço, pra ter acesso a todas as O.S. de todas
    // as lojas do seu setor" — lista TODAS (não só as do técnico), mesmo escopo de sempre; essa
    // loja/setor já acumulou várias O.S. dos testes de calendário acima, então confere que a
    // osAberta está entre elas, não que é a única.
    const listaOsCoord = await json(await get('/api/rmp/os', authCoord));
    const osAbertaNaLista = listaOsCoord.os.find((o) => o.id === osAberta.id);
    assert.ok(osAbertaNaLista);
    assert.equal(osAbertaNaLista.unidade_nome, lojaACriada.nome);
    assert.ok(listaOsCoord.os.length >= 2); // pelo menos osAberta + osDoNorte
    const listaOsConsultor = await json(await get('/api/rmp/os', authConsultor));
    assert.equal(listaOsConsultor.os.length, listaOsCoord.os.length);
    const listaOsGerente = await json(await get('/api/rmp/os', authGerente));
    assert.equal(listaOsGerente.os.length, listaOsCoord.os.length);
    // coordenador de outro setor não vê nenhuma (as O.S. são todas da Loja A, Setor Centro)
    const listaOsCoordNorte = await json(await get('/api/rmp/os', authCoordNorte));
    assert.equal(listaOsCoordNorte.os.length, 0);

    // --- login do técnico (criado pelo Coordenador Técnico, nunca pelo admin) — nasce sem senha
    // nenhuma, o próprio técnico define a dele no primeiro acesso (ver POST
    // /api/definir-senha-inicial e PREFIXOS_PUBLICOS em rotas-modulo.js).
    // pedido do usuário: "vamos fazer o sistema criar um login automático será o primeiro nome a
    // sigla da loja e o dia da contratação... tudo maiúsculo" — o Coordenador não digita mais
    // usuário nenhum, o login nasce sozinho (ver gerarLoginAutomaticoTecnico em server.js).
    const tecnicoCriaProprioLogin = await post(`/api/rmp/tecnicos/${tecnico.id}/login`, authGerente);
    assert.equal(tecnicoCriaProprioLogin.status, 403);
    const criarLoginTecnico = await post(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoord);
    assert.equal(criarLoginTecnico.status, 201);
    const { usuario: loginPedroCriado } = await json(criarLoginTecnico);
    assert.equal(loginPedroCriado.email, loginPedroCriado.email.toUpperCase()); // "tudo maiúsculo"
    const loginDuplicado = await post(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoord);
    assert.equal(loginDuplicado.status, 409); // já tem acesso — usa redefinir senha, não cria outro
    // coordenador de outro setor não cria login pro técnico de outro setor
    const loginForaDoSetor = await post(`/api/rmp/tecnicos/${tecnicoNorte.id}/login`, authCoord);
    assert.equal(loginForaDoSetor.status, 404);

    await loginTecnicoPrimeiroAcesso(base, loginPedroCriado.email, 'senha123');
    const authTecnico = await login(loginPedroCriado.email, 'senha123');

    // "Minhas O.S." só mostra as dele
    const minhasOs = await json(await get('/api/rmp/minhas-os', authTecnico));
    assert.equal(minhasOs.os.length, 1);
    assert.equal(minhasOs.os[0].id, osAberta.id);

    // outro técnico (sem O.S. nenhuma) não vê nada
    const { usuario: loginZecaCriado } = await json(await post(`/api/rmp/tecnicos/${tecnicoNorte.id}/login`, authCoordNorte));
    await loginTecnicoPrimeiroAcesso(base, loginZecaCriado.email, 'senha123');
    const authTecnicoNorte = await login(loginZecaCriado.email, 'senha123');
    const minhasOsZeca = await json(await get('/api/rmp/minhas-os', authTecnicoNorte));
    assert.equal(minhasOsZeca.os.length, 0);
    // e não enxerga a O.S. do Pedro
    assert.equal((await get(`/api/rmp/os/${osAberta.id}`, authTecnicoNorte)).status, 404);

    // redefinir senha — só o coordenador do setor; zera o acesso (sem receber senha nenhuma no
    // corpo), o técnico tem que passar pelo primeiro acesso de novo.
    const redefinirForaSetor = await put(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoordNorte);
    assert.equal(redefinirForaSetor.status, 404);
    const redefinir = await put(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoord);
    assert.equal(redefinir.status, 200);
    assert.equal((await post('/api/login', {}, { email: loginPedroCriado.email, senha: 'senha123' })).status, 401);
    await loginTecnicoPrimeiroAcesso(base, loginPedroCriado.email, 'novasenha1');
    const authTecnicoNovaSenha = await login(loginPedroCriado.email, 'novasenha1');

    // técnico não acessa o menu "Ordem de Serviço" (ele usa /minhas-os)
    assert.equal((await get('/api/rmp/os', authTecnicoNovaSenha)).status, 403);

    // pedido do usuário: "criar novos status granulares (chegou na loja, executando reparo,
    // etc.)" — antes do relatório, o técnico confirma a chegada e depois inicia o reparo.
    const confirmarChegadaOutroTecnico = await post(`/api/rmp/os/${osAberta.id}/confirmar-chegada`, authTecnicoNorte);
    assert.equal(confirmarChegadaOutroTecnico.status, 404);
    const confirmarChegadaCoordNaoPode = await post(`/api/rmp/os/${osAberta.id}/confirmar-chegada`, authCoord);
    assert.equal(confirmarChegadaCoordNaoPode.status, 403);
    // relatório antes de confirmar a chegada é barrado
    const relatorioAntesDaChegada = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: 'Tentando antes da hora' });
    assert.equal(relatorioAntesDaChegada.status, 400);
    // iniciar reparo antes de confirmar a chegada também é barrado
    const iniciarReparoAntesDaChegada = await post(`/api/rmp/os/${osAberta.id}/iniciar-reparo`, authTecnicoNovaSenha);
    assert.equal(iniciarReparoAntesDaChegada.status, 400);

    const confirmarChegada = await post(`/api/rmp/os/${osAberta.id}/confirmar-chegada`, authTecnicoNovaSenha);
    assert.equal(confirmarChegada.status, 200);
    const { os: osChegou } = await json(confirmarChegada);
    assert.equal(osChegou.situacao, 'chegou');
    assert.ok(osChegou.chegada_confirmada_em);
    // confirmar de novo (já chegou) é barrado
    assert.equal((await post(`/api/rmp/os/${osAberta.id}/confirmar-chegada`, authTecnicoNovaSenha)).status, 400);
    // relatório ainda bloqueado — falta iniciar o reparo
    assert.equal((await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: 'Ainda não' })).status, 400);

    const iniciarReparoOutroTecnico = await post(`/api/rmp/os/${osAberta.id}/iniciar-reparo`, authTecnicoNorte);
    assert.equal(iniciarReparoOutroTecnico.status, 404);
    const iniciarReparo = await post(`/api/rmp/os/${osAberta.id}/iniciar-reparo`, authTecnicoNovaSenha);
    assert.equal(iniciarReparo.status, 200);
    const { os: osExecutandoReparo } = await json(iniciarReparo);
    assert.equal(osExecutandoReparo.situacao, 'executando_reparo');
    assert.ok(osExecutandoReparo.reparo_iniciado_em);
    // iniciar de novo (já em reparo) é barrado
    assert.equal((await post(`/api/rmp/os/${osAberta.id}/iniciar-reparo`, authTecnicoNovaSenha)).status, 400);

    // --- relatório da O.S. (só o técnico designado, só depois de chegar e iniciar o reparo) ---
    const relatorioSemAcoes = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: '' });
    assert.equal(relatorioSemAcoes.status, 400);
    const relatorioSemNomePeca = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: 'Troquei o relé', precisa_peca: true });
    assert.equal(relatorioSemNomePeca.status, 400);
    // pedido do usuário: "no preenchimento da peça precisa descrever o código da peça, descrição
    // da peça, fornecedor, quantidade, valor unitário e valor total" + depois "precisa ter opção
    // de acionar mais peça solicitada, começando com uma" — pecas é uma lista, cada campo
    // obrigatório falha isoladamente antes de completar todos, em qualquer peça da lista.
    const relatorioPecaSemFornecedor = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Troquei o relé', precisa_peca: true, pecas: [{ codigo: 'P-001', nome: 'Compressor 1/4 HP' }],
    });
    assert.equal(relatorioPecaSemFornecedor.status, 400);
    const relatorioPecaQuantidadeInvalida = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Troquei o relé', precisa_peca: true,
      pecas: [{ codigo: 'P-001', nome: 'Compressor 1/4 HP', fornecedor: 'Fornecedor XP', quantidade: 0, valor_unitario: 350 }],
    });
    assert.equal(relatorioPecaQuantidadeInvalida.status, 400);
    const relatorioPecaValorInvalido = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Troquei o relé', precisa_peca: true,
      pecas: [{ codigo: 'P-001', nome: 'Compressor 1/4 HP', fornecedor: 'Fornecedor XP', quantidade: 2, valor_unitario: 0 }],
    });
    assert.equal(relatorioPecaValorInvalido.status, 400);
    // uma peça válida e uma segunda inválida (sem fornecedor) — a lista inteira é recusada
    const relatorioSegundaPecaInvalida = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Troquei o relé', precisa_peca: true,
      pecas: [
        { codigo: 'P-001', nome: 'Compressor 1/4 HP', fornecedor: 'Fornecedor XP', quantidade: 2, valor_unitario: 350.5 },
        { codigo: 'P-002', nome: 'Condensador' },
      ],
    });
    assert.equal(relatorioSegundaPecaInvalida.status, 400);
    // precisa_peca marcado mas lista vazia também falha
    const relatorioListaVazia = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: 'Troquei o relé', precisa_peca: true, pecas: [] });
    assert.equal(relatorioListaVazia.status, 400);
    // outro técnico não preenche o relatório de uma O.S. que não é dele
    const relatorioOutroTecnico = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNorte, { acoes_executadas: 'Tentando mexer' });
    assert.equal(relatorioOutroTecnico.status, 404);

    const enviarRelatorio = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Substituído o relé de partida e testado o ciclo de refrigeração.',
      observacoes: 'Equipamento operando normalmente após o reparo.',
      precisa_peca: true,
      pecas: [
        { codigo: 'P-001', nome: 'Compressor 1/4 HP', fornecedor: 'Fornecedor XP', quantidade: 2, valor_unitario: 350.5 },
        { codigo: 'P-003', nome: 'Gás refrigerante R404A', fornecedor: 'Fornecedor Gás Ltda', quantidade: 3, valor_unitario: 80 },
      ],
      fotos: [FOTO_1X1_PNG, FOTO_1X1_PNG],
    });
    assert.equal(enviarRelatorio.status, 200);
    const { os: osConcluida, pecasCompra } = await json(enviarRelatorio);
    // pedido do usuário: "enviar pra análise... o coordenador, consultor ou gerente de loja
    // precisa aprovar e seguir o esquema já dito antes" — como precisou de peça, a O.S. não fecha
    // ainda, fica em análise até a peça passar pelo fluxo de aprovação/compra inteiro.
    assert.equal(osConcluida.situacao, 'em_analise');
    assert.equal(osConcluida.relatorio.acoes_executadas, 'Substituído o relé de partida e testado o ciclo de refrigeração.');
    assert.equal(osConcluida.relatorio.fotos.length, 2);
    assert.ok(osConcluida.relatorio.fotos[0].startsWith('data:image/'));
    assert.equal(osConcluida.relatorio.pecas.length, 2);
    assert.equal(osConcluida.relatorio.pecas[0].codigo, 'P-001');
    assert.equal(osConcluida.relatorio.pecas[0].fornecedor, 'Fornecedor XP');
    // Pedro só passou pelo "defina sua senha" (loginTecnicoPrimeiroAcesso), nunca completou o
    // onboarding (termo/contato/assinatura) — sem rubrica salva, cai pra null (PDF usa a linha em
    // branco de sempre, ver montarDocRmpOsPdf).
    assert.equal(osConcluida.relatorio.assinatura_tecnico_img, null);
    assert.equal(osConcluida.relatorio.pecas[0].quantidade, 2);
    assert.equal(osConcluida.relatorio.pecas[0].valor_unitario, 350.5);
    assert.equal(osConcluida.relatorio.pecas[0].valor_total, 701);
    assert.equal(osConcluida.relatorio.pecas[1].codigo, 'P-003');
    assert.equal(osConcluida.relatorio.pecas[1].valor_total, 240);
    assert.equal(pecasCompra.length, 2);
    const pecaCompra = pecasCompra[0];
    assert.equal(pecaCompra.status, 'pendente');
    assert.equal(pecaCompra.peca_codigo, 'P-001');
    assert.equal(pecaCompra.peca_nome, 'Compressor 1/4 HP');
    assert.equal(pecaCompra.peca_fornecedor, 'Fornecedor XP');
    assert.equal(pecaCompra.peca_quantidade, 2);
    assert.equal(pecaCompra.peca_valor_total, 701);
    assert.equal(pecasCompra[1].peca_codigo, 'P-003');
    assert.equal(pecasCompra[1].peca_valor_total, 240);

    // O.S. em análise (relatório já preenchido) não aceita novo relatório
    const relatorioDeNovo = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, { acoes_executadas: 'de novo' });
    assert.equal(relatorioDeNovo.status, 400);

    // depois do relatório, a linha do tempo troca "aguardando intervenção" pelo passo "em análise"
    // (ainda não concluída, precisa da peça), e o detalhe público da O.S. já mostra o relatório.
    // pedido do usuário: "igual aparece no card da o.s quando concluir... ficará no histórico da
    // linha do tempo da tela inicial só a o.s" — UMA única entrada por O.S. (nunca duas).
    const linhaEmAnalise = await json(await get(`/api/rmp/equip-publico/${equipPublico.qr_token}/linha-do-tempo`));
    const entradasDaOsAberta = linhaEmAnalise.linha_do_tempo.filter((h) => h.os_id === osAberta.id);
    assert.equal(entradasDaOsAberta.length, 1);
    const entradaOsAbertaDepois = entradasDaOsAberta[0];
    assert.equal(entradaOsAbertaDepois.tipo, 'os_aberta'); // ainda não é a conclusão de verdade (falta a peça)
    assert.ok(!entradaOsAbertaDepois.descricao.includes('Aguardando intervenção do técnico'));
    assert.ok(entradaOsAbertaDepois.descricao.includes('em análise'));
    const osPublicaEmAnalise = await json(await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, {}, { usuario: 'gerente.a', senha: 'senha1234' }));
    assert.equal(osPublicaEmAnalise.os.situacao, 'em_analise');
    assert.equal(osPublicaEmAnalise.os.relatorio.acoes_executadas, 'Substituído o relé de partida e testado o ciclo de refrigeração.');

    // pedido do usuário: "no link precisa inserir login e senha pra conseguir gerar o relatório" —
    // enquanto a O.S. está em análise (peça não chegou ainda), gerar PDF continua bloqueado
    const autenticarPdfAindaEmAnalise = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'gerente.a', senha: 'senha1234' });
    assert.equal(autenticarPdfAindaEmAnalise.status, 400);

    // --- peça de compra: lista nos 3 acessos (coordenador/consultor/gerente), aprovação 3-way ---
    const listaPecasCoord = await json(await get('/api/rmp/pecas-compra', authCoord));
    assert.equal(listaPecasCoord.pecas.length, 2);
    const listaPecasConsultor = await json(await get('/api/rmp/pecas-compra', authConsultor));
    assert.equal(listaPecasConsultor.pecas.length, 2);
    const listaPecasGerente = await json(await get('/api/rmp/pecas-compra', authGerente));
    assert.equal(listaPecasGerente.pecas.length, 2);
    // coordenador de outro setor não vê
    const listaPecasCoordNorte = await json(await get('/api/rmp/pecas-compra', authCoordNorte));
    assert.equal(listaPecasCoordNorte.pecas.length, 0);

    // não dá pra marcar comprado/recebido antes de aprovar
    const compradoAntesDeAprovar = await post(`/api/rmp/pecas-compra/${pecaCompra.id}/comprado`, authGerente);
    assert.equal(compradoAntesDeAprovar.status, 400);

    // gerente aprova (qualquer um dos 3 pode)
    const aprovarPeca = await post(`/api/rmp/pecas-compra/${pecaCompra.id}/aprovar`, authGerente);
    assert.equal(aprovarPeca.status, 200);
    const { peca: pecaAprovada } = await json(aprovarPeca);
    assert.equal(pecaAprovada.status, 'aprovada');
    assert.equal(pecaAprovada.aprovado_por_nome, 'Gerente A');
    const aprovarPecaDeNovo = await post(`/api/rmp/pecas-compra/${pecaCompra.id}/aprovar`, authConsultor);
    assert.equal(aprovarPecaDeNovo.status, 400);

    // consultor marca como comprado
    const marcarComprado = await post(`/api/rmp/pecas-compra/${pecaCompra.id}/comprado`, authConsultor);
    assert.equal(marcarComprado.status, 200);
    const { peca: pecaComprada } = await json(marcarComprado);
    assert.equal(pecaComprada.status, 'comprada');
    assert.equal(pecaComprada.comprado_por_nome, 'Consultor Centro');

    // não dá pra marcar recebido antes de comprado (idempotência/ordem) — já está comprada, então
    // testa a ordem inversa: coordenador marca como recebido/na loja
    const marcarRecebido = await post(`/api/rmp/pecas-compra/${pecaCompra.id}/recebido`, authCoord);
    assert.equal(marcarRecebido.status, 200);
    const { peca: pecaNaLoja } = await json(marcarRecebido);
    assert.equal(pecaNaLoja.status, 'na_loja');
    assert.equal(pecaNaLoja.recebido_por_nome, 'Coordenador Centro');

    // essa O.S. pediu 2 peças (P-001 e P-003) — só a primeira chegou na loja, a segunda (pecasCompra[1])
    // continua pendente, então a O.S. ainda não pode fechar sozinha
    const osAindaEmAnalise = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAindaEmAnalise.os.situacao, 'em_analise');

    // aprova/compra/recebe a segunda peça também — agora, com as 2 peças na loja, a O.S. REABRE
    // (pedido do usuário: "se for pra análise devido a necessidade de compra de peça a O.S.
    // precisa ficar em aberto até o técnico intervir uma segunda vez pra trocar a peça")
    const pecaCompra2 = pecasCompra[1];
    await post(`/api/rmp/pecas-compra/${pecaCompra2.id}/aprovar`, authGerente);
    await post(`/api/rmp/pecas-compra/${pecaCompra2.id}/comprado`, authGerente);
    const marcarSegundaRecebida = await post(`/api/rmp/pecas-compra/${pecaCompra2.id}/recebido`, authGerente);
    assert.equal(marcarSegundaRecebida.status, 200);
    const osReaberta = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osReaberta.os.situacao, 'aberta');

    // técnico precisa confirmar chegada/iniciar reparo de novo (2ª intervenção, peça já trocada)
    // — os campos da 1ª visita foram limpos no reabrir (ver POST /pecas-compra/:id/recebido)
    const podeDeNovo = await json(await get(`/api/rmp/os/${osAberta.id}`, authTecnicoNovaSenha));
    assert.equal(podeDeNovo.podeConfirmarChegada, true);
    assert.equal(podeDeNovo.podePreencherRelatorio, false);
    assert.equal(podeDeNovo.os.chegada_confirmada_em, null);
    assert.equal(podeDeNovo.os.reparo_iniciado_em, null);
    await post(`/api/rmp/os/${osAberta.id}/confirmar-chegada`, authTecnicoNovaSenha);
    await post(`/api/rmp/os/${osAberta.id}/iniciar-reparo`, authTecnicoNovaSenha);

    // 2ª intervenção: peça já trocada, não precisa de mais nenhuma — isso NÃO conclui a O.S. na
    // hora, vai pro coordenador aprovar a conclusão (pedido do usuário: "se concluído a O.S. dá
    // concluído mas vai pro coordenador em um novo menu pra ele analisar e aprovar a conclusão")
    const segundoRelatorio = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Peça instalada, compressor substituído e testado. Equipamento operando normalmente.',
    });
    assert.equal(segundoRelatorio.status, 200);
    const { os: osAguardandoAprovacao } = await json(segundoRelatorio);
    assert.equal(osAguardandoAprovacao.situacao, 'aguardando_aprovacao');
    assert.equal(osAguardandoAprovacao.relatorio.acoes_executadas, 'Peça instalada, compressor substituído e testado. Equipamento operando normalmente.');

    // enquanto aguarda aprovação da conclusão, PDF continua bloqueado
    const autenticarPdfAindaAguardando = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'gerente.a', senha: 'senha1234' });
    assert.equal(autenticarPdfAindaAguardando.status, 400);

    // --- novo menu "Conclusões": lista nos 3 acessos (coordenador/consultor/gerente), aprovação ---
    const listaAguardandoCoord = await json(await get('/api/rmp/os-aguardando-aprovacao', authCoord));
    assert.equal(listaAguardandoCoord.os.length, 1);
    assert.equal(listaAguardandoCoord.os[0].id, osAberta.id);
    const listaAguardandoConsultor = await json(await get('/api/rmp/os-aguardando-aprovacao', authConsultor));
    assert.equal(listaAguardandoConsultor.os.length, 1);
    const listaAguardandoGerente = await json(await get('/api/rmp/os-aguardando-aprovacao', authGerente));
    assert.equal(listaAguardandoGerente.os.length, 1);
    // coordenador de outro setor não vê
    const listaAguardandoCoordNorte = await json(await get('/api/rmp/os-aguardando-aprovacao', authCoordNorte));
    assert.equal(listaAguardandoCoordNorte.os.length, 0);
    // técnico não acessa esse menu
    assert.equal((await get('/api/rmp/os-aguardando-aprovacao', authTecnicoNovaSenha)).status, 403);
    // coordenador de outro setor também não aprova diretamente pelo id
    const aprovarForaDoSetor = await post(`/api/rmp/os/${osAberta.id}/aprovar-conclusao`, authCoordNorte);
    assert.equal(aprovarForaDoSetor.status, 404);

    // pedido do usuário: "precisa colocar botão do lado pra analisar o relatório e aprovar" (na
    // própria tela de detalhe da O.S., não só no menu "Conclusões") — o botão fica atrás dessa
    // flag; só aparece pra quem opera loja/setor (nunca o técnico) e só com relatório aguardando.
    const detalheAguardandoCoord = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(detalheAguardandoCoord.podeAprovarConclusao, true);
    const detalheAguardandoTecnico = await json(await get(`/api/rmp/os/${osAberta.id}`, authTecnicoNovaSenha));
    assert.equal(detalheAguardandoTecnico.podeAprovarConclusao, false);

    // consultor aprova a conclusão — só agora a O.S. fecha de verdade
    const aprovarConclusao = await post(`/api/rmp/os/${osAberta.id}/aprovar-conclusao`, authConsultor);
    assert.equal(aprovarConclusao.status, 200);
    const { os: osFinalizada } = await json(aprovarConclusao);
    assert.equal(osFinalizada.situacao, 'concluida');
    assert.equal(osFinalizada.aprovado_conclusao_por_nome, 'Consultor Centro');

    // pedido do usuário: "ao finalizar a o.s ficará no histórico da linha do tempo da tela
    // inicial só a o.s e indicando concluído" — continua UMA única entrada por O.S., agora com o
    // tipo/texto de conclusão; a demanda de origem (demanda1b) segue de fora (virou O.S. há muito).
    const linhaConcluida = await json(await get(`/api/rmp/equip-publico/${equipPublico.qr_token}/linha-do-tempo`));
    const entradasDaOsFinalizada = linhaConcluida.linha_do_tempo.filter((h) => h.os_id === osAberta.id);
    assert.equal(entradasDaOsFinalizada.length, 1);
    assert.equal(entradasDaOsFinalizada[0].tipo, 'os_concluida');
    assert.ok(entradasDaOsFinalizada[0].descricao.includes('concluída'));
    assert.ok(!linhaConcluida.linha_do_tempo.some((h) => h.demanda_id === demanda1b.id));

    // depois de concluída, não dá mais pra reatribuir técnico/dia (é registro histórico)
    const reatribuirConcluida = await put(`/api/rmp/os/${osAberta.id}/reatribuir`, authCoord, { tecnico_id: tecnico.id });
    assert.equal(reatribuirConcluida.status, 400);

    // depois de concluída, o botão some (não tem mais o que aprovar)
    const detalheConcluidaCoord = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(detalheConcluidaCoord.podeAprovarConclusao, false);
    // não dá pra aprovar de novo uma O.S. que já não está mais aguardando
    const aprovarConclusaoDeNovo = await post(`/api/rmp/os/${osAberta.id}/aprovar-conclusao`, authCoord);
    assert.equal(aprovarConclusaoDeNovo.status, 400);

    // pedido do usuário: "no link precisa inserir login e senha pra conseguir gerar o relatório" —
    // agora que a O.S. está concluída de verdade (conclusão aprovada), login errado falha e login
    // certo (qualquer usuário ativo da mesma empresa — não precisa ser o técnico) libera o PDF.
    const autenticarPdfSemUsuario = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: '', senha: '' });
    assert.equal(autenticarPdfSemUsuario.status, 401);
    const autenticarPdfSenhaErrada = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'gerente.a', senha: 'senha-errada' });
    assert.equal(autenticarPdfSenhaErrada.status, 401);
    const autenticarPdfOk = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'gerente.a', senha: 'senha1234' });
    assert.equal(autenticarPdfOk.status, 200);
    assert.equal((await json(autenticarPdfOk)).ok, true);
    // usuário de outra empresa (mesmo com token válido desse equipamento) não autentica
    const autenticarPdfOutraEmpresa = await post(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/autenticar-pdf`, {}, { usuario: 'admin@outra-teste.com', senha: 'senha1234' });
    assert.equal(autenticarPdfOutraEmpresa.status, 401);

    // --- recusa de peça (fluxo separado) --- demanda2 já foi recusada acima (não aprovável de
    // novo), então abre uma 3ª demanda só pra testar a recusa de peça isoladamente
    const { demanda: demanda3 } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Vazamento de gás', status: 'falha' }));
    const { os: os3 } = await json(await post(`/api/rmp/demandas/${demanda3.id}/aprovar`, authCoord, { defeito_tecnico: 'Vazamento no condensador', urgente: false, tecnico_id: tecnico.id }));
    await post(`/api/rmp/os/${os3.id}/confirmar-chegada`, authTecnicoNovaSenha);
    await post(`/api/rmp/os/${os3.id}/iniciar-reparo`, authTecnicoNovaSenha);
    const { pecasCompra: pecasCompra3 } = await json(await post(`/api/rmp/os/${os3.id}/relatorio`, authTecnicoNovaSenha, {
      acoes_executadas: 'Identificado vazamento', precisa_peca: true,
      pecas: [{ codigo: 'P-002', nome: 'Condensador', fornecedor: 'Fornecedor XP', quantidade: 1, valor_unitario: 420 }],
    }));
    const pecaCompra3 = pecasCompra3[0];
    const recusarPecaSemMotivo = await post(`/api/rmp/pecas-compra/${pecaCompra3.id}/recusar`, authGerente, {});
    assert.equal(recusarPecaSemMotivo.status, 400);
    const recusarPeca = await post(`/api/rmp/pecas-compra/${pecaCompra3.id}/recusar`, authGerente, { motivo: 'Peça ainda em garantia, acionar fabricante' });
    assert.equal(recusarPeca.status, 200);
    const { peca: pecaRecusada } = await json(recusarPeca);
    assert.equal(pecaRecusada.status, 'recusada');
    assert.equal(pecaRecusada.motivo_recusa, 'Peça ainda em garantia, acionar fabricante');
    // peça recusada nunca chega "na loja" — a O.S. correspondente fica em análise pra sempre,
    // não se conclui sozinha
    const os3EmAnalise = await json(await get(`/api/rmp/os/${os3.id}`, authCoord));
    assert.equal(os3EmAnalise.os.situacao, 'em_analise');

    // pedido do usuário: "se tiver mais o.s no mesmo dia para o técnico naquela loja e o técnico
    // confirmar chegada na loja dentro de uma o.s, todas as o.s agendadas pra aquela loja naquele
    // mesmo dia atualizarão automático como técnico confirmou a chegada... coloque uma TAG
    // pequena com o número das outras o.s até ele está atendendo" — 3 O.S. do mesmo técnico, mesma
    // loja, mesmo dia agendado.
    const mesmoDia = '2027-04-01';
    const { demanda: demandaMultiA } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Problema A', status: 'falha' }));
    const { os: osMultiA } = await json(await post(`/api/rmp/demandas/${demandaMultiA.id}/aprovar`, authCoord, { defeito_tecnico: 'Defeito A', urgente: false, tecnico_id: tecnico.id, data_agendada: mesmoDia }));
    const { demanda: demandaMultiB } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Problema B', status: 'falha' }));
    const { os: osMultiB } = await json(await post(`/api/rmp/demandas/${demandaMultiB.id}/aprovar`, authCoord, { defeito_tecnico: 'Defeito B', urgente: false, tecnico_id: tecnico.id, data_agendada: mesmoDia }));
    const { demanda: demandaMultiC } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Problema C', status: 'falha' }));
    const { os: osMultiC } = await json(await post(`/api/rmp/demandas/${demandaMultiC.id}/aprovar`, authCoord, { defeito_tecnico: 'Defeito C', urgente: false, tecnico_id: tecnico.id, data_agendada: mesmoDia }));
    // uma 4ª, mesmo técnico e loja, mas em OUTRO dia — não pode ser afetada por nada abaixo
    const { demanda: demandaMultiOutroDia } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Problema outro dia', status: 'falha' }));
    const { os: osMultiOutroDia } = await json(await post(`/api/rmp/demandas/${demandaMultiOutroDia.id}/aprovar`, authCoord, { defeito_tecnico: 'Defeito outro dia', urgente: false, tecnico_id: tecnico.id, data_agendada: '2027-04-02' }));

    // técnico confirma chegada só na O.S. C — A e B (mesmo técnico/loja/dia, ainda 'aberta')
    // chegam junto, automaticamente
    await post(`/api/rmp/os/${osMultiC.id}/confirmar-chegada`, authTecnicoNovaSenha);
    const osMultiAAposChegadaC = await json(await get(`/api/rmp/os/${osMultiA.id}`, authCoord));
    assert.equal(osMultiAAposChegadaC.os.situacao, 'chegou');
    assert.ok(osMultiAAposChegadaC.os.chegada_confirmada_em);
    const osMultiBAposChegadaC = await json(await get(`/api/rmp/os/${osMultiB.id}`, authCoord));
    assert.equal(osMultiBAposChegadaC.os.situacao, 'chegou');
    // a de outro dia não é afetada
    const osMultiOutroDiaAposChegadaC = await json(await get(`/api/rmp/os/${osMultiOutroDia.id}`, authCoord));
    assert.equal(osMultiOutroDiaAposChegadaC.os.situacao, 'aberta');

    // técnico inicia o reparo da O.S. C primeiro — A e B (ainda aguardando o próprio início)
    // ganham a tag com o número da O.S. C na sequência de quem foi atendido antes delas
    await post(`/api/rmp/os/${osMultiC.id}/iniciar-reparo`, authTecnicoNovaSenha);
    const osMultiAAposIniciarC = await json(await get(`/api/rmp/os/${osMultiA.id}`, authCoord));
    assert.deepEqual(osMultiAAposIniciarC.os.atendendo_outras, [osMultiC.numero]);
    const osMultiBAposIniciarC = await json(await get(`/api/rmp/os/${osMultiB.id}`, authCoord));
    assert.deepEqual(osMultiBAposIniciarC.os.atendendo_outras, [osMultiC.numero]);
    // iniciar o reparo nunca é em cascata — só a O.S. clicada (C) vira "executando_reparo"
    const osMultiCAposIniciar = await json(await get(`/api/rmp/os/${osMultiC.id}`, authCoord));
    assert.equal(osMultiCAposIniciar.os.situacao, 'executando_reparo');
    assert.deepEqual(osMultiCAposIniciar.os.atendendo_outras, []);

    // na sequência, o técnico vai pra O.S. A — B (a única ainda pendente) acumula mais um número
    // na sequência: primeiro C, agora também A
    await post(`/api/rmp/os/${osMultiA.id}/iniciar-reparo`, authTecnicoNovaSenha);
    const osMultiBAposIniciarA = await json(await get(`/api/rmp/os/${osMultiB.id}`, authCoord));
    assert.deepEqual(osMultiBAposIniciarA.os.atendendo_outras, [osMultiC.numero, osMultiA.numero]);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "crie um menu para o consultor e coordenador chamado compras nele terá uma
// lista só com dados das peças a ser comprada pendentes se a peça for com o mesmo nome código elas
// viram um único pedido ex: loja Y tem um pedido de compra peça cód 1, nome da peça h, quantidade 3
// Loja B peça cód 1, nome da peça h, quantidade 7. Na lista aparecerá Cód 1 nome da peça h,
// quantidade 10. Valor total, etc. Só clicar o usuários vera quais lojas precisam da peça e faz
// uma só compra" — mesma peça (código) pedida em lojas diferentes do mesmo setor vira um grupo só,
// somando quantidade/valor; comprar o grupo aprova+compra TODAS as solicitações de uma vez.
test('RMP — Compras: consolida peças pendentes por código (soma quantidade/valor das lojas) e compra tudo de uma vez', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-compras-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Compras' }));
    const { setor: setorFora } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Fora' }));
    const { unidade: lojaY } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Y' }));
    await put(`/api/rmp/unidades/${lojaY.id}`, authNsa, { nome: 'Loja Y', setor_id: setor.id });
    const { unidade: lojaB } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja B' }));
    await put(`/api/rmp/unidades/${lojaB.id}`, authNsa, { nome: 'Loja B', setor_id: setor.id });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Compras', usuario: 'coord.compras', email: 'coord.compras@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.compras', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Consultor Compras', usuario: 'consultor.compras', email: 'consultor.compras@nsa-teste.com', senha: 'senha1234', papel: 'rmp_consultor', setor_id: setor.id });
    const authConsultor = await login('consultor.compras', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Y', usuario: 'gerente.y', email: 'gerente.y@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaY.id });
    const authGerenteY = await login('gerente.y', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente B', usuario: 'gerente.b', email: 'gerente.b@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaB.id });
    const authGerenteB = await login('gerente.b', 'senha1234');
    // coordenador de outro setor — só pra provar isolamento (não vê nada desse setor)
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Fora', usuario: 'coord.fora', email: 'coord.fora@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorFora.id });
    const authCoordFora = await login('coord.fora', 'senha1234');

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Compras', unidade_id: lojaY.id }));
    const loginTecnico = await criarLoginTecnicoRmp(base, tecnico.id, authCoord);
    const authTecnico = await loginTecnicoPrimeiroAcesso(base, loginTecnico, 'senha123');

    // demanda → O.S. → chegada → reparo → relatório pedindo a peça, numa loja específica.
    async function criarPecaPendente(authGerente, nomeLoja, codigo, nome, fornecedor, quantidade, valorUnitario) {
      const { solicitacao } = await json(await post('/api/rmp/solicitacoes', authGerente, { tipo: 'inclusao', nome: `Freezer ${nomeLoja}`, modelo: 'Modelo X' }));
      const { solicitacao: solicitacaoAprovada } = await json(await post(`/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, authCoord));
      const equipamentoId = solicitacaoAprovada.equipamento_id;
      const { demanda } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Não está gelando', status: 'defeito' }));
      const { os: osAprovada } = await json(await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Compressor queimado', urgente: false, tecnico_id: tecnico.id }));
      await post(`/api/rmp/os/${osAprovada.id}/confirmar-chegada`, authTecnico);
      await post(`/api/rmp/os/${osAprovada.id}/iniciar-reparo`, authTecnico);
      const { pecasCompra } = await json(await post(`/api/rmp/os/${osAprovada.id}/relatorio`, authTecnico, {
        acoes_executadas: 'Troquei a peça', precisa_peca: true,
        pecas: [{ codigo, nome, fornecedor, quantidade, valor_unitario: valorUnitario }],
      }));
      return pecasCompra[0];
    }

    // exemplo do próprio pedido: Loja Y pede cód 1 "h" qtde 3, Loja B pede cód 1 "h" qtde 7 — tem
    // que virar um grupo só com quantidade 10. Uma 2ª peça (código diferente) só na Loja Y, pra
    // provar que o agrupamento não mistura peças diferentes.
    const pecaY = await criarPecaPendente(authGerenteY, 'Y', '1', 'h', 'Fornecedor Único', 3, 100);
    const pecaB = await criarPecaPendente(authGerenteB, 'B', '1', 'h', 'Fornecedor Único', 7, 100);
    const pecaOutra = await criarPecaPendente(authGerenteY, 'Y', '2', 'Filtro', 'Fornecedor Outro', 1, 50);

    // gerente não acessa Compras (menu é só pro Coordenador/Consultor)
    assert.equal((await get('/api/rmp/compras', authGerenteY)).status, 403);
    // coordenador de outro setor não vê nada desse setor
    const comprasFora = await json(await get('/api/rmp/compras', authCoordFora));
    assert.equal(comprasFora.grupos.length, 0);

    const comprasCoord = await json(await get('/api/rmp/compras', authCoord));
    assert.equal(comprasCoord.grupos.length, 2);
    const grupoH = comprasCoord.grupos.find((g) => g.peca_codigo === '1');
    assert.equal(grupoH.peca_nome, 'h');
    assert.equal(grupoH.quantidade_total, 10);
    assert.equal(grupoH.valor_total, 1000);
    assert.equal(grupoH.lojas.length, 2);
    const lojaYNoGrupo = grupoH.lojas.find((l) => l.unidade_nome === 'Loja Y');
    assert.equal(lojaYNoGrupo.quantidade, 3);
    const lojaBNoGrupo = grupoH.lojas.find((l) => l.unidade_nome === 'Loja B');
    assert.equal(lojaBNoGrupo.quantidade, 7);
    assert.deepEqual(grupoH.ids.sort(), [pecaY.id, pecaB.id].sort());
    const grupoFiltro = comprasCoord.grupos.find((g) => g.peca_codigo === '2');
    assert.equal(grupoFiltro.quantidade_total, 1);
    assert.equal(grupoFiltro.lojas.length, 1);

    // consultor do mesmo setor vê igual (mesmo escopo de sempre)
    const comprasConsultor = await json(await get('/api/rmp/compras', authConsultor));
    assert.equal(comprasConsultor.grupos.length, 2);

    // coordenador de outro setor não compra peça de setor que não é o dele
    const comprarForaDoEscopo = await post('/api/rmp/compras/comprar', authCoordFora, { ids: grupoH.ids });
    assert.equal(comprarForaDoEscopo.status, 400);

    // sem ids, erro
    assert.equal((await post('/api/rmp/compras/comprar', authCoord, { ids: [] })).status, 400);

    // compra o grupo inteiro (as duas lojas) de um clique só
    const comprar = await post('/api/rmp/compras/comprar', authConsultor, { ids: grupoH.ids });
    assert.equal(comprar.status, 200);
    const { quantidade: quantidadeComprada } = await json(comprar);
    assert.equal(quantidadeComprada, 2);

    // as duas solicitações viraram "comprada" (aprovado + comprado registrados juntos)
    const listaPecas = await json(await get('/api/rmp/pecas-compra', authCoord));
    const pecaYDepois = listaPecas.pecas.find((p) => p.id === pecaY.id);
    assert.equal(pecaYDepois.status, 'comprada');
    assert.equal(pecaYDepois.aprovado_por_nome, 'Consultor Compras');
    assert.equal(pecaYDepois.comprado_por_nome, 'Consultor Compras');
    const pecaBDepois = listaPecas.pecas.find((p) => p.id === pecaB.id);
    assert.equal(pecaBDepois.status, 'comprada');
    // a peça de código diferente (Filtro) não foi mexida
    const pecaOutraDepois = listaPecas.pecas.find((p) => p.id === pecaOutra.id);
    assert.equal(pecaOutraDepois.status, 'pendente');

    // o grupo "h" sai da lista de Compras (não tem mais solicitação pendente); o Filtro continua
    const comprasDepois = await json(await get('/api/rmp/compras', authCoord));
    assert.equal(comprasDepois.grupos.length, 1);
    assert.equal(comprasDepois.grupos[0].peca_codigo, '2');

    // tentar comprar de novo o mesmo grupo (já comprado) é barrado
    const comprarDeNovo = await post('/api/rmp/compras/comprar', authCoord, { ids: grupoH.ids });
    assert.equal(comprarDeNovo.status, 400);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "na ação coloque botões pra atualizar comprado, em aprovação, aguardar, e
// reprovado... no caso de aguardar o sistema solicitará os dias... todos os 3 acessos verificarão
// uma TAG da atualização e quem atualizou... o gerente saberá que o coordenador ou o consultor já
// enviou o pedido de compra pra diretoria e não precisará fazer nenhuma ação".
test('RMP — Peça: status "em aprovação"/"aguardando" (com dias) + compra direta + reprovar de qualquer estado aberto, e a TAG de quem atualizou aparece pros outros acessos', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-peca-status-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };
    const postPub = (caminho, corpo) => post(caminho, {}, corpo);

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Status' }));
    const { unidade: loja } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Status' }));
    await put(`/api/rmp/unidades/${loja.id}`, authNsa, { nome: 'Loja Status', setor_id: setor.id });
    const { unidade: lojaB } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Status B' }));
    await put(`/api/rmp/unidades/${lojaB.id}`, authNsa, { nome: 'Loja Status B', setor_id: setor.id });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Status', usuario: 'gerente.status', email: 'gerente.status@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: loja.id });
    const authGerente = await login('gerente.status', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Status B', usuario: 'gerente.status.b', email: 'gerente.status.b@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaB.id });
    const authGerenteB = await login('gerente.status.b', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Status', usuario: 'coord.status', email: 'coord.status@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.status', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Consultor Status', usuario: 'consultor.status', email: 'consultor.status@nsa-teste.com', senha: 'senha1234', papel: 'rmp_consultor', setor_id: setor.id });
    const authConsultor = await login('consultor.status', 'senha1234');

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Status', unidade_id: loja.id }));
    const loginTecnico = await criarLoginTecnicoRmp(base, tecnico.id, authCoord);
    const authTecnico = await loginTecnicoPrimeiroAcesso(base, loginTecnico, 'senha123');

    async function criarPecaPendente(authGerenteLoja, equipNome, codigo, nome, fornecedor, quantidade, valorUnitario, idLoja) {
      const { solicitacao } = await json(await post('/api/rmp/solicitacoes', authGerenteLoja, { tipo: 'inclusao', nome: equipNome, modelo: 'Modelo X' }));
      const { solicitacao: solicitacaoAprovada } = await json(await post(`/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, authCoord));
      const equipamentoId = solicitacaoAprovada.equipamento_id;
      const { demanda } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerenteLoja, { problema: 'Não está gelando', status: 'defeito' }));
      const { os: osAprovada } = await json(await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Compressor queimado', urgente: false, tecnico_id: tecnico.id }));
      await post(`/api/rmp/os/${osAprovada.id}/confirmar-chegada`, authTecnico);
      await post(`/api/rmp/os/${osAprovada.id}/iniciar-reparo`, authTecnico);
      const { pecasCompra } = await json(await post(`/api/rmp/os/${osAprovada.id}/relatorio`, authTecnico, {
        acoes_executadas: 'Troquei a peça', precisa_peca: true,
        pecas: [{ codigo, nome, fornecedor, quantidade, valor_unitario: valorUnitario }],
      }));
      return pecasCompra[0];
    }

    // --- peça 1: pendente → em aprovação (pelo gerente) → aguardando (pelo consultor, com dias) →
    // comprada direto (pelo coordenador) — e cada troca precisa aparecer pros outros acessos.
    const peca1 = await criarPecaPendente(authGerente, 'Freezer 1', '10', 'Compressor', 'Fornecedor Z', 1, 500);

    const emAprovacao1 = await post(`/api/rmp/pecas-compra/${peca1.id}/em-aprovacao`, authGerente);
    assert.equal(emAprovacao1.status, 200);
    // o coordenador (outro acesso) já vê a TAG: status + quem mandou pra aprovação
    const listaCoordAposEmAprovacao = await json(await get('/api/rmp/pecas-compra', authCoord));
    const peca1NoCoord = listaCoordAposEmAprovacao.pecas.find((p) => p.id === peca1.id);
    assert.equal(peca1NoCoord.status, 'em_aprovacao');
    assert.equal(peca1NoCoord.aprovado_por_nome, 'Gerente Status');

    // aguardar sem dias, ou com dias inválido, é barrado
    assert.equal((await post(`/api/rmp/pecas-compra/${peca1.id}/aguardar`, authConsultor, {})).status, 400);
    assert.equal((await post(`/api/rmp/pecas-compra/${peca1.id}/aguardar`, authConsultor, { dias: 0 })).status, 400);
    assert.equal((await post(`/api/rmp/pecas-compra/${peca1.id}/aguardar`, authConsultor, { dias: 'abc' })).status, 400);
    const aguardar1 = await post(`/api/rmp/pecas-compra/${peca1.id}/aguardar`, authConsultor, { dias: 5 });
    assert.equal(aguardar1.status, 200);
    const listaGerenteAposAguardar = await json(await get('/api/rmp/pecas-compra', authGerente));
    const peca1NoGerente = listaGerenteAposAguardar.pecas.find((p) => p.id === peca1.id);
    assert.equal(peca1NoGerente.status, 'aguardando');
    assert.equal(peca1NoGerente.aguardando_dias, 5);
    assert.equal(peca1NoGerente.aprovado_por_nome, 'Consultor Status');

    // compra direta (sem passar pelo "Aprovar" de 2 passos) a partir de "aguardando"
    const comprarDireto1 = await post(`/api/rmp/pecas-compra/${peca1.id}/comprar`, authCoord);
    assert.equal(comprarDireto1.status, 200);
    const { peca: peca1Final } = await json(comprarDireto1);
    assert.equal(peca1Final.status, 'comprada');
    assert.equal(peca1Final.comprado_por_nome, 'Coordenador Status');
    // já comprada — não dá pra mexer mais
    assert.equal((await post(`/api/rmp/pecas-compra/${peca1.id}/em-aprovacao`, authGerente)).status, 400);
    assert.equal((await post(`/api/rmp/pecas-compra/${peca1.id}/comprar`, authGerente)).status, 400);

    // --- peça 2: pendente → comprada direto (pulando aprovar/em-aprovação/aguardar de vez)
    const peca2 = await criarPecaPendente(authGerente, 'Freezer 2', '11', 'Termostato', 'Fornecedor Z', 1, 80);
    const comprarDireto2 = await post(`/api/rmp/pecas-compra/${peca2.id}/comprar`, authGerente);
    assert.equal(comprarDireto2.status, 200);
    const { peca: peca2Final } = await json(comprarDireto2);
    assert.equal(peca2Final.status, 'comprada');
    assert.equal(peca2Final.aprovado_por_nome, 'Gerente Status');
    assert.equal(peca2Final.comprado_por_nome, 'Gerente Status');

    // --- peça 3: pendente → em aprovação → reprovada (motivo obrigatório), reprovar funciona a
    // partir de qualquer estado aberto, não só "pendente"
    const peca3 = await criarPecaPendente(authGerente, 'Freezer 3', '12', 'Válvula', 'Fornecedor Z', 1, 30);
    await post(`/api/rmp/pecas-compra/${peca3.id}/em-aprovacao`, authGerente);
    assert.equal((await post(`/api/rmp/pecas-compra/${peca3.id}/recusar`, authCoord, {})).status, 400);
    const recusar3 = await post(`/api/rmp/pecas-compra/${peca3.id}/recusar`, authCoord, { motivo: 'Diretoria não aprovou o orçamento' });
    assert.equal(recusar3.status, 200);
    const { peca: peca3Final } = await json(recusar3);
    assert.equal(peca3Final.status, 'recusada');
    assert.equal(peca3Final.motivo_recusa, 'Diretoria não aprovou o orçamento');
    assert.equal(peca3Final.aprovado_por_nome, 'Coordenador Status');

    // --- versões em lote (tela de Compras): cada ação parte de um grupo próprio, ainda
    // "pendente" nas duas lojas — assim que sai de pendente o grupo some da tela de Compras, então
    // na prática só dá pra aplicar UMA ação em lote por grupo (o botão clicado primeiro).
    const peca4a = await criarPecaPendente(authGerente, 'Freezer 4A', '20', 'Motor', 'Fornecedor W', 2, 200);
    const peca4b = await criarPecaPendente(authGerenteB, 'Freezer 4B', '20', 'Motor', 'Fornecedor W', 3, 200);
    const peca5a = await criarPecaPendente(authGerente, 'Freezer 5A', '21', 'Bomba', 'Fornecedor W', 1, 90);
    const peca5b = await criarPecaPendente(authGerenteB, 'Freezer 5B', '21', 'Bomba', 'Fornecedor W', 1, 90);
    const peca6a = await criarPecaPendente(authGerente, 'Freezer 6A', '22', 'Gaxeta', 'Fornecedor W', 1, 20);
    const peca6b = await criarPecaPendente(authGerenteB, 'Freezer 6B', '22', 'Gaxeta', 'Fornecedor W', 1, 20);
    const { grupos } = await json(await get('/api/rmp/compras', authCoord));
    const grupoMotor = grupos.find((g) => g.peca_codigo === '20');
    const grupoBomba = grupos.find((g) => g.peca_codigo === '21');
    const grupoGaxeta = grupos.find((g) => g.peca_codigo === '22');
    assert.deepEqual(grupoMotor.ids.sort(), [peca4a.id, peca4b.id].sort());

    const emAprovacaoLote = await post('/api/rmp/compras/em-aprovacao', authCoord, { ids: grupoMotor.ids });
    assert.equal(emAprovacaoLote.status, 200);
    const listaAposLote1 = await json(await get('/api/rmp/pecas-compra', authConsultor));
    assert.equal(listaAposLote1.pecas.find((p) => p.id === peca4a.id).status, 'em_aprovacao');
    assert.equal(listaAposLote1.pecas.find((p) => p.id === peca4b.id).status, 'em_aprovacao');
    // enquanto não tá mais pendente, some da tela de Compras (ela só lista pendente)
    assert.equal((await json(await get('/api/rmp/compras', authCoord))).grupos.find((g) => g.peca_codigo === '20'), undefined);

    const aguardarLote = await post('/api/rmp/compras/aguardar', authCoord, { ids: grupoBomba.ids, dias: 10 });
    assert.equal(aguardarLote.status, 200);
    const listaAposLote2 = await json(await get('/api/rmp/pecas-compra', authConsultor));
    assert.equal(listaAposLote2.pecas.find((p) => p.id === peca5a.id).aguardando_dias, 10);
    assert.equal(listaAposLote2.pecas.find((p) => p.id === peca5b.id).aguardando_dias, 10);

    const recusarLote = await post('/api/rmp/compras/recusar', authCoord, { ids: grupoGaxeta.ids, motivo: 'Peça descontinuada' });
    assert.equal(recusarLote.status, 200);
    const listaAposLote3 = await json(await get('/api/rmp/pecas-compra', authConsultor));
    assert.equal(listaAposLote3.pecas.find((p) => p.id === peca6a.id).status, 'recusada');
    assert.equal(listaAposLote3.pecas.find((p) => p.id === peca6b.id).status, 'recusada');

    // tentar aplicar outra ação em lote num grupo que já saiu de "pendente" é barrado
    const emAprovacaoLoteDeNovo = await post('/api/rmp/compras/em-aprovacao', authCoord, { ids: grupoMotor.ids });
    assert.equal(emAprovacaoLoteDeNovo.status, 400);

    // --- link público: as mesmas 4 ações, autenticando com usuário e senha
    const { equipamentos } = await json(await get('/api/rmp/meus-equipamentos', authGerente));
    const peca5 = await criarPecaPendente(authGerente, 'Freezer 5', '30', 'Relé', 'Fornecedor Pub', 1, 40);
    const equipPub = equipamentos.find((e) => e.id === peca5.equipamento_id) || (await json(await get('/api/rmp/meus-equipamentos', authGerente))).equipamentos.find((e) => e.id === peca5.equipamento_id);

    const emAprovacaoPub = await postPub(`/api/rmp/equip-publico/${equipPub.qr_token}/pecas-compra/${peca5.id}/em-aprovacao`, { usuario: 'gerente.status', senha: 'senha1234' });
    assert.equal(emAprovacaoPub.status, 200);
    const aguardarPubSemDias = await postPub(`/api/rmp/equip-publico/${equipPub.qr_token}/pecas-compra/${peca5.id}/aguardar`, { usuario: 'coord.status', senha: 'senha1234' });
    assert.equal(aguardarPubSemDias.status, 400);
    const aguardarPub = await postPub(`/api/rmp/equip-publico/${equipPub.qr_token}/pecas-compra/${peca5.id}/aguardar`, { usuario: 'coord.status', senha: 'senha1234', dias: 3 });
    assert.equal(aguardarPub.status, 200);
    const comprarPub = await postPub(`/api/rmp/equip-publico/${equipPub.qr_token}/pecas-compra/${peca5.id}/comprar`, { usuario: 'consultor.status', senha: 'senha1234' });
    assert.equal(comprarPub.status, 200);
    const { pecas: pecasFinalPub } = await json(await get('/api/rmp/pecas-compra', authCoord));
    const peca5Final = pecasFinalPub.find((p) => p.id === peca5.id);
    assert.equal(peca5Final.status, 'comprada');
    assert.equal(peca5Final.comprado_por_nome, 'Consultor Status');

    // reprovar pelo link público, a partir de "em aprovação" (não só "pendente")
    const peca6 = await criarPecaPendente(authGerente, 'Freezer 6', '31', 'Sensor', 'Fornecedor Pub', 1, 15);
    const equipPub6 = (await json(await get('/api/rmp/meus-equipamentos', authGerente))).equipamentos.find((e) => e.id === peca6.equipamento_id);
    await postPub(`/api/rmp/equip-publico/${equipPub6.qr_token}/pecas-compra/${peca6.id}/em-aprovacao`, { usuario: 'gerente.status', senha: 'senha1234' });
    const recusarPub = await postPub(`/api/rmp/equip-publico/${equipPub6.qr_token}/pecas-compra/${peca6.id}/recusar`, { usuario: 'coord.status', senha: 'senha1234', motivo: 'Vai estragar de novo' });
    assert.equal(recusarPub.status, 200);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "criar um menu de dashboards igual o home da Promarking com várias
// informações administrativo" — resposta às perguntas de esclarecimento: "os mesmos indicadores
// da Promarking" (1ª etapa: MTBF/MTTR/disponibilidade/backlog/total de O.S., urgente×não urgente e
// ranking de técnicos — MOD e exportação ficam pra uma próxima etapa).
test('RMP — Home: dashboard de indicadores (MTBF/MTTR/disponibilidade/backlog/urgente×não urgente/ranking)', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-kpis-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const json = (resp) => resp.json();

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Único' }));
    const { unidade: lojaCriada } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Única' }));
    await put(`/api/rmp/unidades/${lojaCriada.id}`, authNsa, { nome: lojaCriada.nome, setor_id: setor.id });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador', usuario: 'coord.kpis', email: 'coord.kpis@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const { token: tokenCoord } = await json(await post('/api/login', {}, { email: 'coord.kpis', senha: 'senha1234' }));
    const authCoord = { Authorization: `Bearer ${tokenCoord}` };

    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente', usuario: 'gerente.kpis', email: 'gerente.kpis@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaCriada.id });
    const { token: tokenGerente } = await json(await post('/api/login', {}, { email: 'gerente.kpis', senha: 'senha1234' }));
    const authGerente = { Authorization: `Bearer ${tokenGerente}` };

    const { tecnico: tecnicoA } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico A', unidade_id: lojaCriada.id }));
    const loginTecnicoA = await criarLoginTecnicoRmp(base, tecnicoA.id, authCoord);
    const authTecnicoA = await loginTecnicoPrimeiroAcesso(base, loginTecnicoA, 'senha1234');
    const { tecnico: tecnicoB } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico B' }));

    const { equipamento: eq1 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Fritadeira', modelo: 'FM-200', unidade_id: lojaCriada.id }));
    const { equipamento: eq2 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Câmara fria', modelo: 'CF-500', unidade_id: lojaCriada.id }));

    // técnico não acessa o dashboard (gating por papel)
    assert.equal((await get('/api/rmp/kpis', authTecnicoA)).status, 403);
    assert.equal((await get('/api/rmp/kpis/mensal', authTecnicoA)).status, 403);
    assert.equal((await get('/api/rmp/kpis/ranking-tecnicos', authTecnicoA)).status, 403);

    // O.S. #1 (eq1, técnico A, urgente): chegada → reparo → relatório (sem peça) → aprovação da
    // conclusão — fecha o ciclo inteiro, dá ponto no MTTR e no ranking de técnicos.
    const { demanda: d1 } = await json(await post(`/api/rmp/meus-equipamentos/${eq1.id}/demandas`, authGerente, { problema: 'Não aquece', status: 'defeito' }));
    const { os: os1 } = await json(await post(`/api/rmp/demandas/${d1.id}/aprovar`, authCoord, { defeito_tecnico: 'Resistência queimada', urgente: true, tecnico_id: tecnicoA.id }));
    await post(`/api/rmp/os/${os1.id}/confirmar-chegada`, authTecnicoA);
    await post(`/api/rmp/os/${os1.id}/iniciar-reparo`, authTecnicoA);
    await post(`/api/rmp/os/${os1.id}/relatorio`, authTecnicoA, { acoes_executadas: 'Troquei a resistência.' });
    await post(`/api/rmp/os/${os1.id}/aprovar-conclusao`, authCoord);

    // O.S. #2 (eq1, técnico A, não urgente): fica aberta (backlog) — 2ª O.S. do mesmo equipamento
    // dá um intervalo real pro MTBF.
    const { demanda: d2 } = await json(await post(`/api/rmp/meus-equipamentos/${eq1.id}/demandas`, authGerente, { problema: 'Fazendo barulho', status: 'falha' }));
    await post(`/api/rmp/demandas/${d2.id}/aprovar`, authCoord, { defeito_tecnico: 'Rolamento gasto', urgente: false, tecnico_id: tecnicoA.id });

    // O.S. #3 (eq2, técnico B, urgente): só confirma chegada — fica em aberto (backlog), sem
    // relatório (não entra no MTTR).
    const { demanda: d3 } = await json(await post(`/api/rmp/meus-equipamentos/${eq2.id}/demandas`, authGerente, { problema: 'Não gela', status: 'falha' }));
    const { os: os3 } = await json(await post(`/api/rmp/demandas/${d3.id}/aprovar`, authCoord, { defeito_tecnico: 'Gás baixo', urgente: true, tecnico_id: tecnicoB.id }));

    const kpis = await json(await get('/api/rmp/kpis', authCoord));
    assert.equal(kpis.kpis.total_os, 3);
    assert.equal(kpis.kpis.backlog_qtd, 2); // O.S. #2 e #3 ainda não tiveram a conclusão aprovada
    assert.ok(kpis.kpis.mttr_horas !== null); // só O.S. #1 tem reparo_iniciado_em + relatório
    assert.ok(kpis.kpis.mtbf_dias !== null); // eq1 tem 2 O.S. — dá pra calcular o intervalo
    // pedido do usuário: donut passou a mostrar O.S. × Chamados (não mais urgente × não urgente) —
    // sem chamado ainda, é 100% O.S.
    assert.equal(kpis.kpis.percentual_os, 100);
    assert.equal(kpis.kpis.percentual_chamados, 0);
    assert.equal(kpis.kpis.urgentes_total, 2); // urgentes: O.S. #1 e #3 (2 de 3)
    assert.equal(kpis.kpis.nao_urgentes_total, 1);
    // pedido do usuário: "defeito ou falha mantém o equipamento à disposição — só inoperante conta
    // como parado" — nenhuma das 3 O.S. até aqui é "inoperante" (defeito/falha), então a
    // disponibilidade continua 100%.
    assert.equal(kpis.kpis.disponibilidade_percentual, 100);

    // filtro por técnico isola só a O.S. designada a ele
    const kpisTecnicoB = await json(await get(`/api/rmp/kpis?tecnico_id=${tecnicoB.id}`, authCoord));
    assert.equal(kpisTecnicoB.kpis.total_os, 1);

    // filtro por equipamento isola só as O.S. daquele equipamento
    const kpisEq1 = await json(await get(`/api/rmp/kpis?equipamento_id=${eq1.id}`, authCoord));
    assert.equal(kpisEq1.kpis.total_os, 2);

    const mensal = await json(await get('/api/rmp/kpis/mensal', authCoord));
    assert.ok(Array.isArray(mensal.meses) && mensal.meses.length > 0);
    assert.ok(mensal.meses[mensal.meses.length - 1].mttr_horas !== undefined); // mês atual

    const ranking = await json(await get('/api/rmp/kpis/ranking-tecnicos', authCoord));
    assert.equal(ranking.ranking.length, 1); // só técnico A tem O.S. ou chamado concluído (técnico B não)
    assert.equal(ranking.ranking[0].tecnico_id, tecnicoA.id);
    assert.equal(ranking.ranking[0].qtd_os_concluidas, 1);
    assert.equal(ranking.ranking[0].qtd_chamados_concluidos, 0);

    // gerente (escopo da própria loja, que é a única loja do setor aqui) vê os mesmos números
    const kpisGerente = await json(await get('/api/rmp/kpis', authGerente));
    assert.equal(kpisGerente.kpis.total_os, 3);

    // O.S. #4 (eq3, inoperante, ainda sem relatório): conta como equipamento parado desde a
    // abertura até agora — derruba a disponibilidade, diferente de defeito/falha.
    const { equipamento: eq3 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Grelha chapa', modelo: 'GC-100', unidade_id: lojaCriada.id }));
    const { demanda: d4 } = await json(await post(`/api/rmp/meus-equipamentos/${eq3.id}/demandas`, authGerente, { problema: 'Não liga', status: 'inoperante' }));
    await post(`/api/rmp/demandas/${d4.id}/aprovar`, authCoord, { defeito_tecnico: 'Disjuntor desarmando', urgente: true, tecnico_id: tecnicoA.id });

    const kpisComInoperante = await json(await get('/api/rmp/kpis', authCoord));
    assert.equal(kpisComInoperante.kpis.total_os, 4);
    assert.equal(kpisComInoperante.kpis.backlog_qtd, 3);
    assert.ok(kpisComInoperante.kpis.disponibilidade_percentual !== null);
    assert.ok(kpisComInoperante.kpis.disponibilidade_percentual < 100); // eq3 inoperante sem relatório derruba a disponibilidade

    // --- drill-down "o que está alimentando aquele indicador" (pedido do usuário) ---
    assert.equal((await get('/api/rmp/kpis/detalhe?indicador=mttr', authTecnicoA)).status, 403);
    assert.equal((await get('/api/rmp/kpis/detalhe?indicador=invalido', authCoord)).status, 400);

    const detalheMttr = await json(await get('/api/rmp/kpis/detalhe?indicador=mttr', authCoord));
    assert.equal(detalheMttr.linhas.length, 1); // só a O.S. #1 tem reparo_iniciado_em + relatório
    assert.equal(detalheMttr.linhas[0].numero_os, os1.numero);
    assert.equal(detalheMttr.linhas[0].horas_reparo, kpis.kpis.mttr_horas);

    const detalheBacklog = await json(await get('/api/rmp/kpis/detalhe?indicador=backlog', authCoord));
    assert.equal(detalheBacklog.linhas.length, 3); // O.S. #2, #3 e #4 (não concluídas)

    const detalheMtbf = await json(await get('/api/rmp/kpis/detalhe?indicador=mtbf', authCoord));
    assert.equal(detalheMtbf.linhas.length, 1); // eq1 tem O.S. #1 e #2 — 1 intervalo
    assert.equal(detalheMtbf.linhas[0].equipamento_nome, eq1.nome);

    const detalheTotalOs = await json(await get('/api/rmp/kpis/detalhe?indicador=total_os', authCoord));
    assert.equal(detalheTotalOs.linhas.length, 4);

    const detalheDisponibilidade = await json(await get('/api/rmp/kpis/detalhe?indicador=disponibilidade', authCoord));
    assert.equal(detalheDisponibilidade.linhas.length, 3); // eq1, eq2 e eq3
    const linhaEq1 = detalheDisponibilidade.linhas.find((l) => l.equipamento_nome === eq1.nome);
    assert.equal(linhaEq1.horas_paradas, 0); // só defeito/falha em eq1 — não conta como parado
    assert.equal(linhaEq1.disponibilidade_percentual, 100);
    const linhaEq3 = detalheDisponibilidade.linhas.find((l) => l.equipamento_nome === eq3.nome);
    // horas_paradas é arredondado a 1 casa decimal pra exibição — no teste a duração real é de
    // milissegundos, então pode arredondar pra 0.0h ali; o percentual usa o valor cheio (sem
    // arredondar antes da divisão), por isso é ele que detecta a queda de disponibilidade.
    assert.ok(linhaEq3.disponibilidade_percentual < 100);

    // --- pedido do usuário: "incluir dentro de backlog e o.s no recorte os chamados" / "colocar
    // tbm os chamados dentro do gráfico urgente e não urgente" / "gráfico duplo... um para o.s em
    // cima e outro para chamados em baixo" (MTBF/MTTR/Disponibilidade continuam só com O.S.) ---
    const { chamado: chamado1 } = await json(await post('/api/rmp/chamados', authCoord, {
      unidade_id: lojaCriada.id, problema: 'Vazamento no banheiro', classificacao: 'hidraulica', urgente: true,
    }));

    // chamado em aberto (ainda não concluído): entra no total do recorte e no backlog, junto com as 4 O.S.
    const kpisComChamadoAberto = await json(await get('/api/rmp/kpis', authCoord));
    assert.equal(kpisComChamadoAberto.kpis.total_os, 5); // 4 O.S. + 1 chamado
    assert.equal(kpisComChamadoAberto.kpis.backlog_qtd, 4); // backlog de O.S. (3) + chamado aberto (1)
    assert.equal(kpisComChamadoAberto.kpis.percentual_os, 80); // 4 de 5
    assert.equal(kpisComChamadoAberto.kpis.percentual_chamados, 20); // 1 de 5
    assert.equal(kpisComChamadoAberto.kpis.urgentes_total, 4); // O.S. #1, #3, #4 + chamado (todos urgentes)
    assert.equal(kpisComChamadoAberto.kpis.nao_urgentes_total, 1); // só a O.S. #2
    // MTBF/MTTR não mudam com o chamado (chamado não tem equipamento). Disponibilidade também é só
    // de O.S., mas é calculada por tempo de calendário até agora — não dá pra comparar igualdade
    // exata entre 2 chamadas (o tempo passa entre elas), só que ela continua existindo.
    assert.equal(kpisComChamadoAberto.kpis.mtbf_dias, kpisComInoperante.kpis.mtbf_dias);
    assert.equal(kpisComChamadoAberto.kpis.mttr_horas, kpisComInoperante.kpis.mttr_horas);
    assert.ok(kpisComChamadoAberto.kpis.disponibilidade_percentual !== null);

    // mensal continua só com MTTR por mês (urgente×não urgente saiu daqui, virou 1 total só)
    const mensalComChamado = await json(await get('/api/rmp/kpis/mensal', authCoord));
    assert.ok(Array.isArray(mensalComChamado.meses) && mensalComChamado.meses.length > 0);
    assert.ok(!('urgentes' in mensalComChamado.meses[0]));
    assert.ok('mttr_horas' in mensalComChamado.meses[0]);

    // agenda e conclui o chamado com o técnico A — some do backlog e entra no ranking dele
    await put(`/api/rmp/chamados/${chamado1.id}/agendar`, authCoord, { tecnico_id: tecnicoA.id, data_agendada: '2027-04-10' });
    await post(`/api/rmp/chamados/${chamado1.id}/concluir`, authTecnicoA, { observacao: 'Troquei a conexão do cano.' });

    const kpisComChamadoConcluido = await json(await get('/api/rmp/kpis', authCoord));
    assert.equal(kpisComChamadoConcluido.kpis.total_os, 5); // não muda — já contava mesmo em aberto
    assert.equal(kpisComChamadoConcluido.kpis.backlog_qtd, 3); // volta a ser só o backlog de O.S.

    const rankingComChamado = await json(await get('/api/rmp/kpis/ranking-tecnicos', authCoord));
    const linhaTecnicoA = rankingComChamado.ranking.find((r) => r.tecnico_id === tecnicoA.id);
    assert.equal(linhaTecnicoA.qtd_os_concluidas, 1);
    assert.equal(linhaTecnicoA.qtd_chamados_concluidos, 1);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

test('RMP — Biblioteca: Defeitos/Falhas (buscar, enviar, aprovar/reprovar, ranking, compartilhada entre setores)', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-biblioteca-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const json = (resp) => resp.json();

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };

    // dois setores diferentes — pedido do usuário: "empresa toda" (não escopado por setor, igual o
    // resto do RMP) — um caso enviado num setor precisa aparecer/ser aprovável no outro.
    const { setor: setorA } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor A' }));
    const { setor: setorB } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor B' }));
    const { unidade: lojaA } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja A Biblioteca' }));
    await fetch(`${base}/api/rmp/unidades/${lojaA.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Loja A Biblioteca', setor_id: setorA.id }),
    });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador A', usuario: 'coord.a.bib', email: 'coord.a.bib@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorA.id });
    const { token: tokenCoordA } = await json(await post('/api/login', {}, { email: 'coord.a.bib', senha: 'senha1234' }));
    const authCoordA = { Authorization: `Bearer ${tokenCoordA}` };

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador B', usuario: 'coord.b.bib', email: 'coord.b.bib@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorB.id });
    const { token: tokenCoordB } = await json(await post('/api/login', {}, { email: 'coord.b.bib', senha: 'senha1234' }));
    const authCoordB = { Authorization: `Bearer ${tokenCoordB}` };

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoordA, { nome: 'Técnico Biblioteca', unidade_id: lojaA.id }));
    const loginTecnicoBib = await criarLoginTecnicoRmp(base, tecnico.id, authCoordA);
    const authTecnico = await loginTecnicoPrimeiroAcesso(base, loginTecnicoBib, 'senha1234');

    // só o Coordenador Técnico aprova/reprova/acessa a fila — nenhum outro papel RMP
    assert.equal((await post('/api/rmp/registros/1/aprovar', authTecnico)).status, 403);
    assert.equal((await get('/api/rmp/registros/fila', authTecnico)).status, 403);

    // validação: campos obrigatórios
    const semCampos = await post('/api/rmp/registros', authTecnico, { titulo: 'X' });
    assert.equal(semCampos.status, 400);

    // técnico envia um caso novo — nasce em_analise, ainda não aparece na busca pública
    const envio = await post('/api/rmp/registros', authTecnico, {
      titulo: 'Fritadeira não liga após queda de energia',
      equipamento_tipo: 'Fritadeira', equipamento_modelo: 'FM-200', numero_serie: 'SN-001',
      sintoma: 'Painel não acende', causa: 'Fusível queimado', solucao: 'Troquei o fusível de entrada.',
    });
    assert.equal(envio.status, 201);
    const { registro: registroCriado } = await json(envio);
    assert.equal(registroCriado.status, 'em_analise');

    const buscaAntesDaAprovacao = await json(await get('/api/rmp/registros?q=fus%C3%ADvel', authTecnico));
    assert.equal(buscaAntesDaAprovacao.registros.length, 0);

    // compartilhada entre setores: o Coordenador do Setor B (nada a ver com o autor) também vê na
    // fila e consegue aprovar — não é escopado por setor como o resto do RMP.
    const filaCoordB = await json(await get('/api/rmp/registros/fila', authCoordB));
    assert.equal(filaCoordB.registros.length, 1);
    assert.equal(filaCoordB.registros[0].autor_nome, 'Técnico Biblioteca');

    const aprovacao = await post(`/api/rmp/registros/${registroCriado.id}/aprovar`, authCoordB);
    assert.equal(aprovacao.status, 200);
    const { registro: registroAprovado } = await json(aprovacao);
    assert.equal(registroAprovado.status, 'aprovado');
    assert.equal(registroAprovado.decidido_por_nome, 'Coordenador B');

    // não dá pra aprovar de novo um caso que já foi decidido
    assert.equal((await post(`/api/rmp/registros/${registroCriado.id}/aprovar`, authCoordA)).status, 400);

    // agora aparece pra qualquer acesso RMP pesquisar — por palavra-chave, equipamento ou série
    const buscaPorQ = await json(await get('/api/rmp/registros?q=fus%C3%ADvel', authCoordA));
    assert.equal(buscaPorQ.registros.length, 1);
    assert.equal(buscaPorQ.registros[0].titulo, 'Fritadeira não liga após queda de energia');
    const buscaPorEquipamento = await json(await get('/api/rmp/registros?equipamento=fritadeira', authTecnico));
    assert.equal(buscaPorEquipamento.registros.length, 1);
    const buscaPorSerie = await json(await get('/api/rmp/registros?serie=SN-001', authTecnico));
    assert.equal(buscaPorSerie.registros.length, 1);
    const buscaSemResultado = await json(await get('/api/rmp/registros?q=inexistente', authTecnico));
    assert.equal(buscaSemResultado.registros.length, 0);

    const detalhe = await json(await get(`/api/rmp/registros/${registroCriado.id}`, authTecnico));
    assert.equal(detalhe.registro.causa, 'Fusível queimado');

    // "Meus registros" do autor mostra o status
    const meus = await json(await get('/api/rmp/registros/meus', authTecnico));
    assert.equal(meus.registros.length, 1);
    assert.equal(meus.registros[0].status, 'aprovado');

    // ranking conta só aprovados
    const rankingAposAprovar = await json(await get('/api/rmp/registros/ranking', authCoordA));
    assert.equal(rankingAposAprovar.ranking.length, 1);
    assert.equal(rankingAposAprovar.ranking[0].autor_nome, 'Técnico Biblioteca');
    assert.equal(rankingAposAprovar.ranking[0].total, 1);

    // 2º envio: reprovado exige motivo, e não entra na busca nem no ranking
    const envio2 = await post('/api/rmp/registros', authTecnico, {
      titulo: 'Caso qualquer', equipamento_tipo: 'Câmara fria',
      sintoma: 'x', causa: 'y', solucao: 'z',
    });
    const { registro: registroCriado2 } = await json(envio2);
    assert.equal((await post(`/api/rmp/registros/${registroCriado2.id}/reprovar`, authCoordA)).status, 400); // sem motivo
    const reprovacao = await post(`/api/rmp/registros/${registroCriado2.id}/reprovar`, authCoordA, { motivo: 'Faltou detalhar a causa raiz.' });
    assert.equal(reprovacao.status, 200);
    const { registro: registroReprovado } = await json(reprovacao);
    assert.equal(registroReprovado.status, 'reprovado');
    assert.equal(registroReprovado.motivo_recusa, 'Faltou detalhar a causa raiz.');

    const rankingFinal = await json(await get('/api/rmp/registros/ranking', authCoordA));
    assert.equal(rankingFinal.ranking[0].total, 1); // reprovado não conta

    const meusFinal = await json(await get('/api/rmp/registros/meus', authTecnico));
    assert.equal(meusFinal.registros.length, 2);
    const meuReprovado = meusFinal.registros.find((r) => r.id === registroCriado2.id);
    assert.equal(meuReprovado.status, 'reprovado');
    assert.equal(meuReprovado.motivo_recusa, 'Faltou detalhar a causa raiz.');
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "no link público ao abrir a o.s e o login for feito por um técnico colocar o
// botão para que eles possa confirmar a chegada ou início de reparo... para o técnico designado
// poder dar andamento no atendimento sem precisar logar, se for feito a autenticação por outro
// técnico não designado se a o.s ainda não foi iniciado o reparo qualquer outro técnico pode
// confirmar a chegada e iniciar o reparo, se um técnico iniciar o reparo outro não pode emitir o
// relatório do o mesmo que iniciou o reparo. Se um técnico confirmou a chegada e outro iniciou o
// reparo, precisa [ter] uma TAG indicação o nome do técnico que assumiu"
test('RMP — Link público: técnico confirma chegada/inicia reparo sem logar, outro técnico pode assumir antes do reparo começar', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-handoff-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Único' }));
    const { unidade: loja } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Única' }));
    await fetch(`${base}/api/rmp/unidades/${loja.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Única', setor_id: setor.id }) });
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Handoff', usuario: 'gerente.handoff', email: 'gerente.handoff@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: loja.id });
    const authGerente = await login('gerente.handoff', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Handoff', usuario: 'coord.handoff', email: 'coord.handoff@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.handoff', 'senha1234');

    const { tecnico: tecnicoA } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico A', unidade_id: loja.id }));
    const loginTecnicoAHandoff = await criarLoginTecnicoRmp(base, tecnicoA.id, authCoord);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoAHandoff, 'senha1234');
    const authTecnicoA = await login(loginTecnicoAHandoff, 'senha1234');
    const { tecnico: tecnicoB } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico B', unidade_id: loja.id }));
    const loginTecnicoBHandoff = await criarLoginTecnicoRmp(base, tecnicoB.id, authCoord);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoBHandoff, 'senha1234');

    const { solicitacao } = await json(await post('/api/rmp/solicitacoes', authGerente, { tipo: 'inclusao', nome: 'Forno', modelo: 'X-100' }));
    const { solicitacao: solicitacaoAprovada } = await json(await post(`/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, authCoord));
    const equipamentoId = solicitacaoAprovada.equipamento_id;
    const { demanda } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Não esquenta', status: 'defeito' }));
    const { os: osAberta } = await json(await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Resistência queimada', urgente: false, tecnico_id: tecnicoA.id }));
    assert.equal(osAberta.tecnico_id, tecnicoA.id);

    const { equipamentos } = await json(await get('/api/rmp/meus-equipamentos', authGerente));
    const equipPublico = equipamentos.find((e) => e.id === equipamentoId);
    const postPub = (caminho, corpo) => post(caminho, {}, corpo);

    // sem credenciais — barrado
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, {})).status, 401);
    // gerente (não é técnico) — barrado
    const gerenteTentaConfirmar = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, { usuario: 'gerente.handoff', senha: 'senha1234' });
    assert.equal(gerenteTentaConfirmar.status, 403);

    // pedido do usuário: "se for feito a autenticação por outro técnico não designado... qualquer
    // outro técnico pode confirmar a chegada" — Técnico B (não designado) confirma e assume.
    const confirmarPorB = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, { usuario: loginTecnicoBHandoff, senha: 'senha1234' });
    assert.equal(confirmarPorB.status, 200);
    const osAposConfirmarB = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAposConfirmarB.os.situacao, 'chegou');
    assert.equal(osAposConfirmarB.os.tecnico_id, tecnicoB.id); // assumiu
    assert.equal(osAposConfirmarB.os.chegada_confirmada_por_nome, 'Técnico B');
    // pedido do usuário: "designado foi o José, mas precisa ter uma TAG indicando que o Carlos
    // assumiu" — `tecnico_designado_nome` preserva pra sempre quem foi designado na aprovação,
    // mesmo depois que outro técnico assume a O.S.
    assert.equal(osAposConfirmarB.os.tecnico_designado_nome, 'Técnico A');

    // a linha do tempo pública já mostra esse handoff (na própria chegada, antes do reparo começar)
    const osPublicaAposConfirmarB = await json(await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, { usuario: 'gerente.handoff', senha: 'senha1234' }));
    assert.equal(osPublicaAposConfirmarB.os.tecnico_designado_nome, 'Técnico A');
    assert.equal(osPublicaAposConfirmarB.os.chegada_confirmada_por_nome, 'Técnico B');

    // confirmar de novo (já chegou) — barrado
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, { usuario: loginTecnicoBHandoff, senha: 'senha1234' })).status, 400);

    // pedido do usuário: "se um técnico confirmou a chegada e outro iniciou o reparo" — Técnico A
    // (o originalmente designado) inicia o reparo antes de B, assumindo de volta.
    const iniciarPorA = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/iniciar-reparo`, { usuario: loginTecnicoAHandoff, senha: 'senha1234' });
    assert.equal(iniciarPorA.status, 200);
    const osAposIniciarA = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAposIniciarA.os.situacao, 'executando_reparo');
    assert.equal(osAposIniciarA.os.tecnico_id, tecnicoA.id); // assumiu de volta
    assert.equal(osAposIniciarA.os.chegada_confirmada_por_nome, 'Técnico B');
    assert.equal(osAposIniciarA.os.reparo_iniciado_por_nome, 'Técnico A');
    assert.equal(osAposIniciarA.os.tecnico_designado_nome, 'Técnico A'); // nunca muda num handoff

    // a linha do tempo pública mostra a tag de quem assumiu
    const osPublicaDepoisDoHandoff = await json(await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, { usuario: 'gerente.handoff', senha: 'senha1234' }));
    assert.equal(osPublicaDepoisDoHandoff.os.chegada_confirmada_por_nome, 'Técnico B');
    assert.equal(osPublicaDepoisDoHandoff.os.reparo_iniciado_por_nome, 'Técnico A');

    // iniciar de novo (já em reparo) — barrado
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/iniciar-reparo`, { usuario: loginTecnicoBHandoff, senha: 'senha1234' })).status, 400);

    // pedido do usuário: "se um técnico iniciar o reparo outro não pode emitir o relatório, só o
    // mesmo que iniciou o reparo" — Técnico B (que confirmou a chegada, mas não iniciou o reparo)
    // não consegue mais mexer nessa O.S. pelo próprio login (ela foi reatribuída pro Técnico A).
    const authTecnicoB = await login(loginTecnicoBHandoff, 'senha1234');
    const bTentaRelatorio = await post(`/api/rmp/os/${osAberta.id}/relatorio`, authTecnicoB, { acoes_executadas: 'x' });
    assert.equal(bTentaRelatorio.status, 404);

    // pedido do usuário: "coloque botão de preencher relatório tbm" (no link público) — mesma
    // regra: só o Técnico A (quem iniciou o reparo) consegue, mesmo autenticando pelo link.
    const bTentaRelatorioPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, { usuario: loginTecnicoBHandoff, senha: 'senha1234', acoes_executadas: 'x' });
    assert.equal(bTentaRelatorioPub.status, 403);

    // falta descrever as ações executadas — barrado
    const semAcoes = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, { usuario: loginTecnicoAHandoff, senha: 'senha1234' });
    assert.equal(semAcoes.status, 400);

    // Técnico A envia o relatório pelo link público, sem precisar logar no app
    const relatorioPorAPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, { usuario: loginTecnicoAHandoff, senha: 'senha1234', acoes_executadas: 'Resistência trocada.' });
    assert.equal(relatorioPorAPub.status, 200);
    const osAposRelatorio = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAposRelatorio.os.situacao, 'aguardando_aprovacao');
    assert.equal(osAposRelatorio.os.relatorio.acoes_executadas, 'Resistência trocada.');
    assert.equal(osAposRelatorio.os.relatorio.preenchido_por_nome, 'Técnico A');

    // depois de enviado o relatório, a O.S. não está mais "executando_reparo" — nem A nem B
    // conseguem mandar outro pelo link público
    const aTentaDeNovo = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, { usuario: loginTecnicoAHandoff, senha: 'senha1234', acoes_executadas: 'y' });
    assert.equal(aTentaDeNovo.status, 400);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "libera para que outro usuário possa fazer sua função na o.s como se
// estivesse logado ex: o gerente coordenador ou consultor pode aprovar a solicitação da compra da
// peça pelo link público autenticando com usuário e senha"
test('RMP — Link público: gerente/coordenador/consultor aprova peça e conclusão pelo link, autenticando com usuário e senha', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-operador-pub-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };
    const postPub = (caminho, corpo) => post(caminho, {}, corpo);

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Op' }));
    const { setor: setorOutro } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Op Outro' }));
    const { unidade: loja } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Op' }));
    await fetch(`${base}/api/rmp/unidades/${loja.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Op', setor_id: setor.id }) });
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Op', usuario: 'gerente.op', email: 'gerente.op@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: loja.id });
    const authGerente = await login('gerente.op', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Op', usuario: 'coord.op', email: 'coord.op@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.op', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Outro', usuario: 'coord.op.outro', email: 'coord.op.outro@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorOutro.id });

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Op', unidade_id: loja.id }));
    const loginTecnicoOp = await criarLoginTecnicoRmp(base, tecnico.id, authCoord);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoOp, 'senha1234');

    const { solicitacao } = await json(await post('/api/rmp/solicitacoes', authGerente, { tipo: 'inclusao', nome: 'Micro-ondas', modelo: 'MO-1' }));
    const { solicitacao: solicitacaoAprovada } = await json(await post(`/api/rmp/solicitacoes/${solicitacao.id}/aprovar`, authCoord));
    const equipamentoId = solicitacaoAprovada.equipamento_id;
    const { demanda } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoId}/demandas`, authGerente, { problema: 'Não esquenta', status: 'defeito' }));
    const { os: osAberta } = await json(await post(`/api/rmp/demandas/${demanda.id}/aprovar`, authCoord, { defeito_tecnico: 'Fusível queimado', urgente: false, tecnico_id: tecnico.id }));

    const { equipamentos } = await json(await get('/api/rmp/meus-equipamentos', authGerente));
    const equipPublico = equipamentos.find((e) => e.id === equipamentoId);

    // técnico avança a O.S. até executando_reparo e pede uma peça no relatório, pelo link público
    await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, { usuario: loginTecnicoOp, senha: 'senha1234' });
    await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/iniciar-reparo`, { usuario: loginTecnicoOp, senha: 'senha1234' });
    const relatorioComPeca = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, {
      usuario: loginTecnicoOp, senha: 'senha1234', acoes_executadas: 'Diagnóstico feito, precisa trocar o fusível.',
      precisa_peca: true, pecas: [{ codigo: 'FUS-1', nome: 'Fusível', fornecedor: 'Fornecedor Y', quantidade: 1, valor_unitario: 20 }],
    });
    assert.equal(relatorioComPeca.status, 200);
    const { pecas: pecasAntes } = await json(await get('/api/rmp/pecas-compra', authCoord));
    const peca = pecasAntes.find((p) => p.os_id === osAberta.id);
    assert.equal(peca.status, 'pendente');

    // técnico não pode aprovar peça (não opera loja/setor)
    const tecnicoTentaAprovar = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/aprovar`, { usuario: loginTecnicoOp, senha: 'senha1234' });
    assert.equal(tecnicoTentaAprovar.status, 403);
    // coordenador de outro setor não enxerga essa solicitação (fora do escopo)
    const foraDoEscopo = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/aprovar`, { usuario: 'coord.op.outro', senha: 'senha1234' });
    assert.equal(foraDoEscopo.status, 404);
    // recusar sem motivo é barrado
    const semMotivo = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/recusar`, { usuario: 'gerente.op', senha: 'senha1234' });
    assert.equal(semMotivo.status, 400);
    // gerente da própria loja aprova, pelo link público
    const aprovarPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/aprovar`, { usuario: 'gerente.op', senha: 'senha1234' });
    assert.equal(aprovarPub.status, 200);
    const { pecas: pecasAprovadas } = await json(await get('/api/rmp/pecas-compra', authCoord));
    assert.equal(pecasAprovadas.find((p) => p.id === peca.id).status, 'aprovada');
    assert.equal(pecasAprovadas.find((p) => p.id === peca.id).aprovado_por_nome, 'Gerente Op');
    // já aprovada — não aprova de novo
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/aprovar`, { usuario: 'gerente.op', senha: 'senha1234' })).status, 400);
    // coordenador do mesmo setor marca como comprado, pelo link público
    const compradoPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/comprado`, { usuario: 'coord.op', senha: 'senha1234' });
    assert.equal(compradoPub.status, 200);
    // gerente marca como recebida na loja, pelo link público — e a O.S. reabre pro técnico voltar
    const recebidoPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/pecas-compra/${peca.id}/recebido`, { usuario: 'gerente.op', senha: 'senha1234' });
    assert.equal(recebidoPub.status, 200);
    const { pecas: pecasFinal } = await json(await get('/api/rmp/pecas-compra', authCoord));
    assert.equal(pecasFinal.find((p) => p.id === peca.id).status, 'na_loja');
    const osAposRecebido = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAposRecebido.os.situacao, 'aberta');

    // 2ª visita do técnico (peça já na loja) — sem precisar de outra peça, fecha a O.S.
    await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/confirmar-chegada`, { usuario: loginTecnicoOp, senha: 'senha1234' });
    await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/iniciar-reparo`, { usuario: loginTecnicoOp, senha: 'senha1234' });
    await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/relatorio`, { usuario: loginTecnicoOp, senha: 'senha1234', acoes_executadas: 'Fusível trocado.' });
    const osAguardandoAprovacao = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osAguardandoAprovacao.os.situacao, 'aguardando_aprovacao');

    // mesma ideia pra aprovar a conclusão da O.S. — técnico não pode, coordenador de outro setor
    // não enxerga, coordenador do setor certo aprova pelo link público
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/aprovar-conclusao`, { usuario: loginTecnicoOp, senha: 'senha1234' })).status, 403);
    assert.equal((await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/aprovar-conclusao`, { usuario: 'coord.op.outro', senha: 'senha1234' })).status, 404);
    const conclusaoPub = await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}/aprovar-conclusao`, { usuario: 'coord.op', senha: 'senha1234' });
    assert.equal(conclusaoPub.status, 200);
    const osConcluida = await json(await get(`/api/rmp/os/${osAberta.id}`, authCoord));
    assert.equal(osConcluida.os.situacao, 'concluida');
    assert.equal(osConcluida.os.aprovado_conclusao_por_nome, 'Coordenador Op');

    // a própria tela da O.S. (POST .../os/:osId) também manda o "operador" certo (quem autenticou,
    // se é gerente/coordenador/consultor e está no escopo) e os dados completos da(s) peça(s)
    const osPublicaComoGerente = await json(await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, { usuario: 'gerente.op', senha: 'senha1234' }));
    assert.equal(osPublicaComoGerente.operador.nome, 'Gerente Op');
    assert.equal(osPublicaComoGerente.pecasCompra.find((p) => p.id === peca.id).status, 'na_loja');
    const osPublicaComoTecnico = await json(await postPub(`/api/rmp/equip-publico/${equipPublico.qr_token}/os/${osAberta.id}`, { usuario: loginTecnicoOp, senha: 'senha1234' }));
    assert.equal(osPublicaComoTecnico.operador, null);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "serviços dentro de um restaurante que não necessita de aprovação de
// coordenador... o próprio técnico, o gerente da loja, coordenador ou consultor pode abrir esse
// pedido" + "técnico fica responsável por mais de uma loja" + "quem abrir o chamado pode indicar
// [um técnico]... se a loja for de outro setor ou que ele não esteja responsável, mas se ele for
// indicado ele conseguirá visualizar esse chamado... com cores diferentes... mas ele terá a opção
// de aceitar ou não" — cobre o ciclo completo: abrir (sem aprovação) → indicação cross-setor
// (visível/aceitar/recusar) → agendar (respeitando setor+escala, com bypass pra quem foi indicado)
// → concluir (observação+foto).
test('RMP — Chamados: abertura sem aprovação, loja fixa/responsável do técnico, indicação cross-setor e agendamento sujeito à escala', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-chamados-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor: setorNorte } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Norte Chamado' }));
    const { setor: setorSul } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Sul Chamado' }));
    const { unidade: lojaNorte } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Norte Chamado' }));
    const { unidade: lojaNorte2 } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Norte 2 Chamado' }));
    await fetch(`${base}/api/rmp/unidades/${lojaNorte.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Norte Chamado', setor_id: setorNorte.id }) });
    await fetch(`${base}/api/rmp/unidades/${lojaNorte2.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Norte 2 Chamado', setor_id: setorNorte.id }) });
    const { unidade: lojaSul } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Sul Chamado' }));
    await fetch(`${base}/api/rmp/unidades/${lojaSul.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Sul Chamado', setor_id: setorSul.id }) });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Norte Chamado', usuario: 'coord.norte.cham', email: 'coord.norte.cham@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorNorte.id });
    const authCoordNorte = await login('coord.norte.cham', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Norte Chamado', usuario: 'gerente.norte.cham', email: 'gerente.norte.cham@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: lojaNorte.id });
    const authGerenteNorte = await login('gerente.norte.cham', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Sul Chamado', usuario: 'coord.sul.cham', email: 'coord.sul.cham@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setorSul.id });
    const authCoordSul = await login('coord.sul.cham', 'senha1234');

    // pedido do usuário: "um técnico é cadastrado dentro de uma loja... vai ter a loja fixa mais
    // as lojas responsável" — técnico do Norte com loja fixa (Loja Norte) + loja responsável
    // (Loja Norte 2), do mesmo setor do coordenador que cadastra.
    const { tecnico: tecnicoNorte } = await json(await post('/api/rmp/tecnicos', authCoordNorte, { nome: 'Técnico Norte Chamado', unidade_id: lojaNorte.id, unidades_responsavel_ids: [lojaNorte2.id] }));
    const loginTecnicoNorteCham = await criarLoginTecnicoRmp(base, tecnicoNorte.id, authCoordNorte);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoNorteCham, 'senha1234');
    const authTecnicoNorte = await login(loginTecnicoNorteCham, 'senha1234');
    const { tecnico: tecnicoSul } = await json(await post('/api/rmp/tecnicos', authCoordSul, { nome: 'Técnico Sul Chamado', unidade_id: lojaSul.id }));
    const loginTecnicoSulCham = await criarLoginTecnicoRmp(base, tecnicoSul.id, authCoordSul);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoSulCham, 'senha1234');
    const authTecnicoSul = await login(loginTecnicoSulCham, 'senha1234');

    // loja fixa+responsável vieram certas do cadastro
    assert.equal(tecnicoNorte.unidade_id, lojaNorte.id);
    assert.deepEqual(tecnicoNorte.unidades_responsavel_ids, [lojaNorte2.id]);

    // coordenador abre um chamado na Loja Norte 2 (loja responsável do técnico Norte, não a
    // fixa — gerente só abre chamado da própria loja, por isso quem abre aqui é o coordenador,
    // que enxerga o setor inteiro) — nasce liberado, sem aprovação, com foto.
    const abrirChamado = await post('/api/rmp/chamados', authCoordNorte, {
      unidade_id: lojaNorte2.id, problema: 'Vazamento no cano da cozinha', classificacao: 'hidraulica', urgente: false, fotos: [FOTO_1X1_PNG],
    });
    assert.equal(abrirChamado.status, 201);
    const { chamado } = await abrirChamado.json();
    assert.equal(chamado.situacao, 'aberto');
    assert.ok(chamado.fotos[0].startsWith('data:image/'));

    // técnico Norte enxerga (loja responsável dele), técnico Sul não enxerga ainda (fora do
    // escopo dele, sem indicação)
    const { chamados: chamadosTecNorte1 } = await json(await get('/api/rmp/chamados', authTecnicoNorte));
    assert.ok(chamadosTecNorte1.some((c) => c.id === chamado.id && !c.fora_do_escopo));
    const { chamados: chamadosTecSul1 } = await json(await get('/api/rmp/chamados', authTecnicoSul));
    assert.ok(!chamadosTecSul1.some((c) => c.id === chamado.id));

    // coordenador do Norte tenta agendar com um técnico de outro setor, sem indicação, chamado
    // não urgente — barrado, igual a regra de reatribuir O.S.
    const semIndicacaoForaSetor = await put(`/api/rmp/chamados/${chamado.id}/agendar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_agendada: '2027-02-10' });
    assert.equal(semIndicacaoForaSetor.status, 400);

    // pedido do usuário: "quem abrir o chamado pode indicar... se ele for indicado ele conseguirá
    // visualizar esse chamado... com cores diferentes" — gerente indica o Técnico Sul num 2º
    // chamado, urgente dessa vez (pra confirmar que indicação funciona em ambos os casos).
    const abrirChamado2 = await post('/api/rmp/chamados', authGerenteNorte, {
      unidade_id: lojaNorte.id, problema: 'Lâmpada queimada no salão', classificacao: 'eletrica', urgente: true, tecnico_indicado_id: tecnicoSul.id,
    });
    const { chamado: chamado2 } = await abrirChamado2.json();
    assert.equal(chamado2.tecnico_indicado_nome, 'Técnico Sul Chamado');

    const { chamados: chamadosTecSul2 } = await json(await get('/api/rmp/chamados', authTecnicoSul));
    const visto2 = chamadosTecSul2.find((c) => c.id === chamado2.id);
    assert.ok(visto2 && visto2.fora_do_escopo === true);

    // coordenador do Norte indica o Técnico Sul no chamado 1 (não urgente) — "fica facultado a
    // aceitar": enquanto ele não aceita, nem ele mesmo nem o coordenador conseguem agendar.
    const indicarDepois = await put(`/api/rmp/chamados/${chamado.id}/indicar`, authCoordNorte, { tecnico_id: tecnicoSul.id });
    assert.equal(indicarDepois.status, 200);
    assert.equal((await put(`/api/rmp/chamados/${chamado.id}/agendar`, authTecnicoSul, { data_agendada: '2027-02-10' })).status, 403);
    assert.equal((await put(`/api/rmp/chamados/${chamado.id}/agendar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_agendada: '2027-02-10' })).status, 400);
    // outro técnico não pode aceitar uma indicação que não é dele
    assert.equal((await post(`/api/rmp/chamados/${chamado.id}/aceitar-indicacao`, authTecnicoNorte)).status, 404);
    // Técnico Sul aceita — "após aceitar ele ficará disponível para inserir em sua agenda"
    const aceitar = await post(`/api/rmp/chamados/${chamado.id}/aceitar-indicacao`, authTecnicoSul);
    assert.equal(aceitar.status, 200);
    const chamadoAceito = (await aceitar.json()).chamado;
    assert.equal(chamadoAceito.tecnico_nome, 'Técnico Sul Chamado');
    assert.equal(chamadoAceito.tecnico_indicado_id, null);
    assert.equal(chamadoAceito.situacao, 'aberto'); // continua "flutuando" até alguém pôr uma data
    // depois de aceito, não dá mais pra indicar outro técnico nesse chamado
    assert.equal((await put(`/api/rmp/chamados/${chamado.id}/indicar`, authCoordNorte, { tecnico_id: tecnicoNorte.id })).status, 400);
    // agora sim o coordenador consegue agendar o Técnico Sul (não urgente, fora do setor, mas já aceitou)
    const comIndicacaoForaSetor = await put(`/api/rmp/chamados/${chamado.id}/agendar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_agendada: '2027-02-10' });
    assert.equal(comIndicacaoForaSetor.status, 200);
    const chamadoAgendado1 = (await comIndicacaoForaSetor.json()).chamado;
    assert.equal(chamadoAgendado1.situacao, 'agendado');
    assert.equal(chamadoAgendado1.tecnico_nome, 'Técnico Sul Chamado');
    assert.equal(chamadoAgendado1.tecnico_indicado_id, null);

    // depois de agendado com outro técnico, o chamado 1 some do menu de quem não é mais
    // indicado/responsável/designado (não se aplica aqui porque o próprio Sul é quem ficou — testa
    // com um 3º chamado onde a indicação é recusada em vez de aceita)
    const abrirChamado3 = await post('/api/rmp/chamados', authGerenteNorte, {
      unidade_id: lojaNorte.id, problema: 'Porta emperrada', classificacao: 'estrutura', urgente: false, tecnico_indicado_id: tecnicoSul.id,
    });
    const { chamado: chamado3 } = await abrirChamado3.json();
    const recusar = await post(`/api/rmp/chamados/${chamado3.id}/recusar-indicacao`, authTecnicoSul);
    assert.equal(recusar.status, 200);
    const { chamados: chamadosTecSul3 } = await json(await get('/api/rmp/chamados', authTecnicoSul));
    assert.ok(!chamadosTecSul3.some((c) => c.id === chamado3.id));
    // e o coordenador do Norte não consegue mais agendar o Sul nesse chamado (indicação já foi
    // recusada/limpa, não é urgente, não é do setor dele)
    assert.equal((await put(`/api/rmp/chamados/${chamado3.id}/agendar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_agendada: '2027-02-11' })).status, 400);

    // técnico Norte se autoagenda no chamado 2 (urgente, mas a loja é a dele mesmo — a indicação
    // ao Sul nem chegou a ser usada nesse); pedido do usuário: "fica sujeito à agenda disponível
    // do técnico" — marca folga no mesmo dia e confirma que bloqueia.
    await post('/api/rmp/tecnico-escalas', authCoordNorte, { tecnico_id: tecnicoNorte.id, data: '2027-03-05', tipo: 'dsr' });
    const agendarEmFolga = await put(`/api/rmp/chamados/${chamado2.id}/agendar`, authTecnicoNorte, { data_agendada: '2027-03-05' });
    assert.equal(agendarEmFolga.status, 400);
    const agendarOk = await put(`/api/rmp/chamados/${chamado2.id}/agendar`, authTecnicoNorte, { data_agendada: '2027-03-06' });
    assert.equal(agendarOk.status, 200);
    const chamado2Agendado = (await agendarOk.json()).chamado;
    assert.equal(chamado2Agendado.tecnico_nome, 'Técnico Norte Chamado');
    assert.equal(chamado2Agendado.tecnico_indicado_id, null);

    // técnico Sul conclui o chamado 1 (dele agora) com observação + foto
    const concluirOutroTecnico = await post(`/api/rmp/chamados/${chamado.id}/concluir`, authTecnicoNorte, { observacao: 'Não sou eu' });
    assert.equal(concluirOutroTecnico.status, 404);
    const concluir = await post(`/api/rmp/chamados/${chamado.id}/concluir`, authTecnicoSul, { observacao: 'Vazamento resolvido, troquei a conexão do cano.', fotos: [FOTO_1X1_PNG] });
    assert.equal(concluir.status, 200);
    const chamadoConcluido = (await concluir.json()).chamado;
    assert.equal(chamadoConcluido.situacao, 'concluido');
    assert.equal(chamadoConcluido.concluido_por_nome, 'Técnico Sul Chamado');
    assert.ok(chamadoConcluido.conclusao_fotos[0].startsWith('data:image/'));

    // pedido do usuário: "pra designar um técnico, só poderá aparecer na lista nomes de usuários
    // cadastrados como técnico" — a lista de "indicar técnico" (usada no form de Novo chamado)
    // não pode trazer técnico sem login (criação do acesso nunca rodada) nem técnico demitido.
    const listaIndicarAntes = await json(await get('/api/rmp/chamados/tecnicos-para-indicar', authCoordNorte));
    assert.ok(listaIndicarAntes.tecnicos.some((t) => t.id === tecnicoNorte.id));
    assert.ok(listaIndicarAntes.tecnicos.some((t) => t.id === tecnicoSul.id));

    const { tecnico: tecnicoSemLoginCham } = await json(await post('/api/rmp/tecnicos', authCoordNorte, { nome: 'Técnico Sem Login Chamado', unidade_id: lojaNorte.id }));
    const listaComSemLogin = await json(await get('/api/rmp/chamados/tecnicos-para-indicar', authCoordNorte));
    assert.ok(!listaComSemLogin.tecnicos.some((t) => t.id === tecnicoSemLoginCham.id));

    await post(`/api/rmp/tecnicos/${tecnicoSul.id}/demitir`, authCoordSul);
    const listaAposDemitir = await json(await get('/api/rmp/chamados/tecnicos-para-indicar', authCoordNorte));
    assert.ok(!listaAposDemitir.tecnicos.some((t) => t.id === tecnicoSul.id));
    await post(`/api/rmp/tecnicos/${tecnicoSul.id}/readmitir`, authCoordSul);
    const listaAposReadmitir = await json(await get('/api/rmp/chamados/tecnicos-para-indicar', authCoordNorte));
    assert.ok(listaAposReadmitir.tecnicos.some((t) => t.id === tecnicoSul.id));

    // pedido do usuário: "o coordenador, gerente, consultor precisa indicar o técnico de outro
    // setor [depois de aberto]... se um dos três acessos colocar uma data o técnico ao aceitar
    // poderá modificar a data ao aceitar" — chamado 4 nasce sem indicação nenhuma (igual o caso
    // do Pedro no pedido original), e só depois o coordenador indica o Técnico Sul com uma data
    // sugerida (sujeita à escala dele, mesma regra de agendar/DSR).
    const { chamado: chamado4 } = await json(await post('/api/rmp/chamados', authCoordNorte, {
      unidade_id: lojaNorte.id, problema: 'Disjuntor desarmando', classificacao: 'eletrica', urgente: false,
    }));
    assert.equal(chamado4.tecnico_indicado_id, null);
    await post('/api/rmp/tecnico-escalas', authCoordSul, { tecnico_id: tecnicoSul.id, data: '2027-04-12', tipo: 'dsr' });
    // dia de folga do técnico indicado é barrado na hora de indicar, igual já barra no agendar
    const indicarEmFolga = await put(`/api/rmp/chamados/${chamado4.id}/indicar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_proposta: '2027-04-12' });
    assert.equal(indicarEmFolga.status, 400);
    const indicarComData = await put(`/api/rmp/chamados/${chamado4.id}/indicar`, authCoordNorte, { tecnico_id: tecnicoSul.id, data_proposta: '2027-04-13' });
    assert.equal(indicarComData.status, 200);
    const chamado4Indicado = (await indicarComData.json()).chamado;
    assert.equal(chamado4Indicado.data_proposta, '2027-04-13');
    assert.equal(chamado4Indicado.tecnico_indicado_id, tecnicoSul.id);
    // o Técnico Sul vê a data sugerida antes mesmo de aceitar
    const { chamados: chamadosTecSul4 } = await json(await get('/api/rmp/chamados', authTecnicoSul));
    assert.equal(chamadosTecSul4.find((c) => c.id === chamado4.id).data_proposta, '2027-04-13');
    // aceita — a data sugerida continua ali (só é um palpite, ele ajusta se quiser ao agendar)
    const aceitarChamado4 = (await (await post(`/api/rmp/chamados/${chamado4.id}/aceitar-indicacao`, authTecnicoSul)).json()).chamado;
    assert.equal(aceitarChamado4.data_proposta, '2027-04-13');
    const agendarChamado4 = await put(`/api/rmp/chamados/${chamado4.id}/agendar`, authTecnicoSul, { data_agendada: '2027-04-20' });
    assert.equal(agendarChamado4.status, 200);
    assert.equal((await agendarChamado4.json()).chamado.data_agendada, '2027-04-20');

    // pedido do usuário: "o dia do atendimento é facultado na hora de abrir o chamado" — dá pra já
    // indicar o técnico e sugerir o dia na própria criação do chamado (mesma validação de escala).
    const abrirComProposta = await post('/api/rmp/chamados', authCoordNorte, {
      unidade_id: lojaNorte.id, problema: 'Ar-condicionado gelando pouco', classificacao: 'eletrica', urgente: false,
      tecnico_indicado_id: tecnicoNorte.id, data_proposta: '2027-04-15',
    });
    assert.equal(abrirComProposta.status, 201);
    const { chamado: chamado5 } = await abrirComProposta.json();
    assert.equal(chamado5.data_proposta, '2027-04-15');
    assert.equal(chamado5.tecnico_indicado_id, tecnicoNorte.id);
    // recusar limpa a data sugerida também (não é só a indicação) — senão um técnico diferente
    // que depois for designado direto nesse mesmo chamado veria o palpite de outra pessoa.
    assert.equal((await post(`/api/rmp/chamados/${chamado5.id}/recusar-indicacao`, authTecnicoNorte)).status, 200);
    const { chamados: chamadosAposRecusar5 } = await json(await get('/api/rmp/chamados', authCoordNorte));
    assert.equal(chamadosAposRecusar5.find((c) => c.id === chamado5.id).data_proposta, null);

    // pedido do usuário: "um botão para chamados flutuando dentro de seu setor" — chamado aberto
    // de OUTRA loja do mesmo setor, sem técnico nem indicação, que qualquer técnico do setor pode
    // pegar pra si (sem precisar que alguém indique primeiro).
    const { unidade: lojaNorte3 } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Norte 3 Chamado' }));
    await fetch(`${base}/api/rmp/unidades/${lojaNorte3.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Norte 3 Chamado', setor_id: setorNorte.id }) });
    const { tecnico: tecnicoNorteB } = await json(await post('/api/rmp/tecnicos', authCoordNorte, { nome: 'Técnico Norte B', unidade_id: lojaNorte3.id }));
    const loginTecnicoNorteB = await criarLoginTecnicoRmp(base, tecnicoNorteB.id, authCoordNorte);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoNorteB, 'senha1234');
    const authTecnicoNorteB = await login(loginTecnicoNorteB, 'senha1234');

    const { chamado: chamado6 } = await json(await post('/api/rmp/chamados', authCoordNorte, {
      unidade_id: lojaNorte.id, problema: 'Tomada sem energia', classificacao: 'eletrica', urgente: false,
    }));
    // Técnico Norte B não enxerga no escopo normal (não é loja fixa/responsável dele, sem
    // indicação), mas aparece como flutuante por ser do mesmo setor.
    const { chamados: chamadosNorteBAntes, chamadosFlutuantes: flutuantesNorteB } = await json(await get('/api/rmp/chamados', authTecnicoNorteB));
    assert.ok(!chamadosNorteBAntes.some((c) => c.id === chamado6.id));
    assert.ok(flutuantesNorteB.some((c) => c.id === chamado6.id));
    // Técnico Sul (outro setor) não vê esse chamado como flutuante
    const { chamadosFlutuantes: flutuantesSul } = await json(await get('/api/rmp/chamados', authTecnicoSul));
    assert.ok(!flutuantesSul.some((c) => c.id === chamado6.id));
    // coordenador/gerente (não é técnico) não tem lista de flutuantes
    const { chamadosFlutuantes: flutuantesCoord } = await json(await get('/api/rmp/chamados', authCoordNorte));
    assert.deepEqual(flutuantesCoord, []);

    // Técnico Sul não consegue pegar (não é do setor dele)
    assert.equal((await post(`/api/rmp/chamados/${chamado6.id}/pegar`, authTecnicoSul)).status, 404);
    // Técnico Norte B pega pra si — vira igual um chamado próprio dele a partir daqui
    const pegou = await post(`/api/rmp/chamados/${chamado6.id}/pegar`, authTecnicoNorteB);
    assert.equal(pegou.status, 200);
    const chamado6Pego = (await pegou.json()).chamado;
    assert.equal(chamado6Pego.tecnico_id, tecnicoNorteB.id);
    // depois de pego, some da lista de flutuantes (de quem quer que olhe) e aparece no escopo dele
    const { chamados: chamadosNorteBDepois, chamadosFlutuantes: flutuantesDepois } = await json(await get('/api/rmp/chamados', authTecnicoNorteB));
    assert.ok(chamadosNorteBDepois.some((c) => c.id === chamado6.id));
    assert.ok(!flutuantesDepois.some((c) => c.id === chamado6.id));
    // outro técnico não consegue mais pegar o mesmo chamado (já foi pego)
    assert.equal((await post(`/api/rmp/chamados/${chamado6.id}/pegar`, authTecnicoNorte)).status, 400);
    // já pego, ele organiza normalmente na agenda (mesma tela de Agendar)
    const agendarChamado6 = await put(`/api/rmp/chamados/${chamado6.id}/agendar`, authTecnicoNorteB, { data_agendada: '2027-05-10' });
    assert.equal(agendarChamado6.status, 200);

    // pedido do usuário: "coloque opção de reagendar. Ao reagendar vai ficar com uns tags
    // reagendado e aparecer a data antiga... todos até abrir o chamado deverá saber que foi
    // reagendado" — só muda a data (o técnico já está definido), guarda a data anterior e marca
    // `reagendado` (aparece já na listagem, sem precisar abrir o chamado).
    const outroTecnicoReagenda = await put(`/api/rmp/chamados/${chamado6.id}/reagendar`, authTecnicoNorte, { data_agendada: '2027-05-20' });
    assert.equal(outroTecnicoReagenda.status, 403);
    const reagendarMesmaData = await put(`/api/rmp/chamados/${chamado6.id}/reagendar`, authTecnicoNorteB, { data_agendada: '2027-05-10' });
    assert.equal(reagendarMesmaData.status, 400);
    await post('/api/rmp/tecnico-escalas', authCoordNorte, { tecnico_id: tecnicoNorteB.id, data: '2027-05-15', tipo: 'dsr' });
    const reagendarEmDsr = await put(`/api/rmp/chamados/${chamado6.id}/reagendar`, authTecnicoNorteB, { data_agendada: '2027-05-15' });
    assert.equal(reagendarEmDsr.status, 400);
    const reagendarOk = await put(`/api/rmp/chamados/${chamado6.id}/reagendar`, authTecnicoNorteB, { data_agendada: '2027-05-20' });
    assert.equal(reagendarOk.status, 200);
    const chamado6Reagendado = (await reagendarOk.json()).chamado;
    assert.equal(chamado6Reagendado.data_agendada, '2027-05-20');
    assert.equal(chamado6Reagendado.data_agendada_anterior, '2027-05-10');
    assert.equal(chamado6Reagendado.reagendado, true);
    // o coordenador também pode reagendar (não só o próprio técnico)
    const coordReagenda = await put(`/api/rmp/chamados/${chamado6.id}/reagendar`, authCoordNorte, { data_agendada: '2027-05-21' });
    assert.equal(coordReagenda.status, 200);
    // já aparece na listagem (tag + data antiga), sem precisar abrir o chamado
    const { chamados: chamadosAposReagendar } = await json(await get('/api/rmp/chamados', authCoordNorte));
    const chamado6NaLista = chamadosAposReagendar.find((c) => c.id === chamado6.id);
    assert.equal(chamado6NaLista.reagendado, true);
    assert.equal(chamado6NaLista.data_agendada_anterior, '2027-05-20');
    // só dá pra reagendar um chamado que já está agendado (chamado5 voltou pra 'aberto' ao recusar)
    const reagendarAberto = await put(`/api/rmp/chamados/${chamado5.id}/reagendar`, authCoordNorte, { data_agendada: '2027-05-01' });
    assert.equal(reagendarAberto.status, 400);

    // gerente/coordenador que não é RMP (outro papel) não acessa Chamados
    const auxOutra = await json(await post('/api/login', {}, { email: 'admin@outra-teste.com', senha: 'senha1234' }));
    assert.equal((await get('/api/rmp/chamados', { Authorization: `Bearer ${auxOutra.token}` })).status, 403);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "quando tiver alguma atualização no menu solicitações deverá aparecer um
// sininho verde... até teve uma solicitação demanda etc feita recentemente. O sininho sumirá
// quando o usuário abrir o template widgets e visualizar, se tiver mais widgets com sininhos e
// ele não visualizar todos o sininho verde no menu inicial continua aparecendo. Até que ele
// visualize todas atualizações" — GET /api/rmp/notificacoes (pendência por área + `algum`
// agregado) e POST /api/rmp/notificacoes/:area/visualizar (zera só aquela área).
test('RMP — Notificações: sininho por widget da central de Solicitações, só some quando visualiza todos', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-notificacoes-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Notificações' }));
    const { unidade: loja } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Notificações' }));
    await fetch(`${base}/api/rmp/unidades/${loja.id}`, { method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Loja Notificações', setor_id: setor.id }) });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Notif', usuario: 'coord.notif', email: 'coord.notif@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.notif', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Notif', usuario: 'gerente.notif', email: 'gerente.notif@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: loja.id });
    const authGerente = await login('gerente.notif', 'senha1234');

    // gerente/coordenador não autorizado nessa API (só o coordenador técnico usa a central).
    assert.equal((await get('/api/rmp/notificacoes', authGerente)).status, 403);

    // nada criado ainda — sem pendência em área nenhuma.
    const inicial = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.deepEqual(inicial, { solicitacoes: false, demandas: false, pecas: false, conclusoes: false, chamados: false, os: false, biblioteca: false, algum: false });

    // Chamados: gerente abre um chamado novo → sininho acende em "chamados" e no agregado.
    const { chamado } = await json(await post('/api/rmp/chamados', authGerente, { unidade_id: loja.id, problema: 'Lâmpada queimada', classificacao: 'eletrica' }));
    let notif = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(notif.chamados, true);
    assert.equal(notif.algum, true);
    assert.equal(notif.demandas, false);

    // Demandas: gerente abre uma demanda nova (equipamento próprio) → sininho acende em "demandas"
    // tb, sem apagar o de "chamados" que ainda não foi visualizado.
    const { equipamento } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Forno', modelo: 'F-10', unidade_id: loja.id }));
    await post(`/api/rmp/meus-equipamentos/${equipamento.id}/demandas`, authGerente, { problema: 'Não liga', status: 'defeito' });
    notif = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(notif.demandas, true);
    assert.equal(notif.chamados, true);

    // Solicitações (Alteração de Equipamentos): gerente pede inclusão de um equipamento.
    await post('/api/rmp/solicitacoes', authGerente, { tipo: 'inclusao', nome: 'Micro-ondas', modelo: 'MO-1' });
    notif = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(notif.solicitacoes, true);

    // visualizar só "chamados" apaga esse sininho, mas o agregado continua aceso (ainda tem
    // demandas e solicitações pendentes) — exatamente o pedido do usuário.
    const apósVisualizarChamados = await json(await post('/api/rmp/notificacoes/chamados/visualizar', authCoord));
    assert.equal(apósVisualizarChamados.chamados, false);
    assert.equal(apósVisualizarChamados.algum, true);
    assert.equal(apósVisualizarChamados.demandas, true);

    // um chamado novo depois de visualizar acende de novo só esse widget.
    await post('/api/rmp/chamados', authGerente, { unidade_id: loja.id, problema: 'Vazamento', classificacao: 'hidraulica' });
    notif = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(notif.chamados, true);
    await post('/api/rmp/notificacoes/chamados/visualizar', authCoord);

    // visualizar as áreas restantes — só quando TODAS forem vistas o agregado apaga.
    await post('/api/rmp/notificacoes/demandas/visualizar', authCoord);
    let restante = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(restante.algum, true); // solicitações ainda pendente
    await post('/api/rmp/notificacoes/solicitacoes/visualizar', authCoord);
    restante = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.deepEqual(restante, { solicitacoes: false, demandas: false, pecas: false, conclusoes: false, chamados: false, os: false, biblioteca: false, algum: false });

    // Conclusões e Peças: fluxo de O.S. com relatório indicando peça necessária (cria peça pendente
    // de compra e deixa a O.S. em 'em_analise') e outro sem peça (vira 'aguardando_aprovacao').
    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Notif', unidade_id: loja.id }));
    const loginTecnicoNotif = await criarLoginTecnicoRmp(base, tecnico.id, authCoord);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoNotif, 'senha1234');
    const authTecnico = await login(loginTecnicoNotif, 'senha1234');
    const { equipamento: eq2 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Geladeira', modelo: 'G-1', unidade_id: loja.id }));
    const { equipamento: eq3 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Fogão', modelo: 'FG-1', unidade_id: loja.id }));
    const { demanda: dPeca } = await json(await post(`/api/rmp/meus-equipamentos/${eq2.id}/demandas`, authGerente, { problema: 'Compressor', status: 'falha' }));
    const { os: osPeca } = await json(await post(`/api/rmp/demandas/${dPeca.id}/aprovar`, authCoord, { defeito_tecnico: 'Compressor queimado', urgente: false, tecnico_id: tecnico.id }));
    await post(`/api/rmp/os/${osPeca.id}/confirmar-chegada`, authTecnico);
    await post(`/api/rmp/os/${osPeca.id}/iniciar-reparo`, authTecnico);
    await post(`/api/rmp/os/${osPeca.id}/relatorio`, authTecnico, {
      acoes_executadas: 'Precisa trocar o compressor.', precisa_peca: true,
      pecas: [{ codigo: 'C-1', nome: 'Compressor', fornecedor: 'Fornecedor X', quantidade: 1, valor_unitario: 100, valor_total: 100 }],
    });
    const { demanda: dConclusao } = await json(await post(`/api/rmp/meus-equipamentos/${eq3.id}/demandas`, authGerente, { problema: 'Não acende', status: 'defeito' }));
    const { os: osConclusao } = await json(await post(`/api/rmp/demandas/${dConclusao.id}/aprovar`, authCoord, { defeito_tecnico: 'Vela de ignição', urgente: false, tecnico_id: tecnico.id }));
    await post(`/api/rmp/os/${osConclusao.id}/confirmar-chegada`, authTecnico);
    await post(`/api/rmp/os/${osConclusao.id}/iniciar-reparo`, authTecnico);
    await post(`/api/rmp/os/${osConclusao.id}/relatorio`, authTecnico, { acoes_executadas: 'Troquei a vela.' });

    notif = await json(await get('/api/rmp/notificacoes', authCoord));
    // demandas acende nos 2 novos pedidos (dPeca/dConclusao), além de peças e conclusões.
    assert.equal(notif.demandas, true);
    assert.equal(notif.pecas, true);
    assert.equal(notif.conclusoes, true);
    // pedido do usuário (2ª rodada): "ordem de serviços que tiver uma atualização na linha do
    // tempo" — osPeca e osConclusao tiveram chegada/início de reparo/relatório, então "os" acende.
    assert.equal(notif.os, true);
    assert.equal(notif.algum, true); // "os" e "biblioteca" não entram no agregado da central

    // Biblioteca: técnico envia um caso novo pra aprovação → sininho em "biblioteca" (pedido do
    // usuário: "biblioteca que tiver aprovação que esteja pendente e não foi visualizada").
    await post('/api/rmp/registros', authTecnico, {
      titulo: 'Compressor queimado', equipamento_tipo: 'Geladeira',
      sintoma: 'Não gela', causa: 'Compressor queimado', solucao: 'Troca do compressor',
    });
    notif = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(notif.biblioteca, true);

    await post('/api/rmp/notificacoes/demandas/visualizar', authCoord);
    await post('/api/rmp/notificacoes/pecas/visualizar', authCoord);
    await post('/api/rmp/notificacoes/os/visualizar', authCoord);
    await post('/api/rmp/notificacoes/biblioteca/visualizar', authCoord);
    const faltaConclusoes = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(faltaConclusoes.conclusoes, true);
    assert.equal(faltaConclusoes.algum, true); // falta só "conclusões"
    const tudoVisto = await json(await post('/api/rmp/notificacoes/conclusoes/visualizar', authCoord));
    assert.deepEqual(tudoVisto, { solicitacoes: false, demandas: false, pecas: false, conclusoes: false, chamados: false, os: false, biblioteca: false, algum: false });

    // um registro novo depois de visualizar acende de novo só "biblioteca".
    await post('/api/rmp/registros', authTecnico, {
      titulo: 'Rolamento gasto', equipamento_tipo: 'Fritadeira',
      sintoma: 'Barulho', causa: 'Rolamento gasto', solucao: 'Troca do rolamento',
    });
    const comRegistroNovo = await json(await get('/api/rmp/notificacoes', authCoord));
    assert.equal(comRegistroNovo.biblioteca, true);
    assert.equal(comRegistroNovo.algum, false); // confirma: biblioteca não entra no agregado
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "a ficha cadastral... dados individual total de atendimentos, total de
// atendimentos pendentes, dias ociosos onde não tem atendimentos agendados, atendimentos
// vencidos não realizados na data agendada" — GET /api/rmp/tecnicos/:id/indicadores.
test('RMP — Ficha do técnico: indicadores individuais (total, pendentes, vencidos, dias ociosos) e escopo', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-indicadores-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Indicadores' }));
    const { setor: outroSetor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Outro Setor' }));
    const { unidade: loja } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja Indicadores' }));
    await put(`/api/rmp/unidades/${loja.id}`, authNsa, { nome: 'Loja Indicadores', setor_id: setor.id });

    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador Indic', usuario: 'coord.indic', email: 'coord.indic@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.indic', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Outro Coordenador', usuario: 'coord.outro.indic', email: 'coord.outro.indic@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: outroSetor.id });
    const authOutroCoord = await login('coord.outro.indic', 'senha1234');
    await post('/api/rmp/usuarios', authNsa, { nome: 'Gerente Indic', usuario: 'gerente.indic', email: 'gerente.indic@nsa-teste.com', senha: 'senha1234', papel: 'rmp_gerente_loja', unidade_id: loja.id });
    const authGerente = await login('gerente.indic', 'senha1234');

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Indicadores', unidade_id: loja.id }));
    const loginTecnicoIndic = await criarLoginTecnicoRmp(base, tecnico.id, authCoord);
    await loginTecnicoPrimeiroAcesso(base, loginTecnicoIndic, 'senha1234');
    const authTecnico = await login(loginTecnicoIndic, 'senha1234');

    // escopo: outro coordenador (outro setor) não acessa; técnico logado também não (rota é só
    // pra quem opera uma loja/setor — RMP_PAPEIS não inclui rmp_tecnico).
    assert.equal((await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authOutroCoord)).status, 404);
    assert.equal((await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authTecnico)).status, 403);

    // nada criado ainda — tudo zerado.
    const inicial = await json(await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authCoord));
    assert.equal(inicial.total_atendimentos, 0);
    assert.equal(inicial.pendentes, 0);
    assert.equal(inicial.vencidos, 0);
    assert.deepEqual(inicial.detalhe.concluidos, []);

    // O.S. 1: fluxo completo sem peça até concluída — conta em "total_atendimentos", some de
    // "pendentes".
    const { equipamento: eq1 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Forno', modelo: 'F-10', unidade_id: loja.id }));
    const { demanda: d1 } = await json(await post(`/api/rmp/meus-equipamentos/${eq1.id}/demandas`, authGerente, { problema: 'Não liga', status: 'defeito' }));
    const { os: os1 } = await json(await post(`/api/rmp/demandas/${d1.id}/aprovar`, authCoord, { defeito_tecnico: 'Fiação queimada', urgente: false, tecnico_id: tecnico.id }));
    await post(`/api/rmp/os/${os1.id}/confirmar-chegada`, authTecnico);
    await post(`/api/rmp/os/${os1.id}/iniciar-reparo`, authTecnico);
    await post(`/api/rmp/os/${os1.id}/relatorio`, authTecnico, { acoes_executadas: 'Troquei a fiação.' });
    await post(`/api/rmp/os/${os1.id}/aprovar-conclusao`, authCoord);

    const aposOs1 = await json(await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authCoord));
    assert.equal(aposOs1.total_atendimentos, 1);
    assert.equal(aposOs1.pendentes, 0);
    assert.equal(aposOs1.detalhe.concluidos.length, 1);
    assert.equal(aposOs1.detalhe.concluidos[0].tipo, 'os');
    assert.equal(aposOs1.detalhe.concluidos[0].numero, os1.numero);

    // O.S. 2: aberta, sem data agendada — some em "pendentes", mas NÃO em "vencidos" (sem data
    // agendada não tem como estar vencida).
    const { equipamento: eq2 } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Geladeira', modelo: 'G-1', unidade_id: loja.id }));
    const { demanda: d2 } = await json(await post(`/api/rmp/meus-equipamentos/${eq2.id}/demandas`, authGerente, { problema: 'Não gela', status: 'falha' }));
    await post(`/api/rmp/demandas/${d2.id}/aprovar`, authCoord, { defeito_tecnico: 'Compressor', urgente: false, tecnico_id: tecnico.id });

    // Chamado 1: agendado pra ontem, ainda não concluído — pendente E vencido.
    const ontem = new Date(); ontem.setDate(ontem.getDate() - 1);
    const ontemISO = ontem.toISOString().slice(0, 10);
    const { chamado: chamadoVencido } = await json(await post('/api/rmp/chamados', authGerente, { unidade_id: loja.id, problema: 'Vazamento', classificacao: 'hidraulica' }));
    await put(`/api/rmp/chamados/${chamadoVencido.id}/agendar`, authCoord, { tecnico_id: tecnico.id, data_agendada: ontemISO });

    // Chamado 2: agendado pra daqui a 5 dias — pendente, mas não vencido, e esse dia não deve
    // aparecer na lista de dias ociosos.
    const emCinco = new Date(); emCinco.setDate(emCinco.getDate() + 5);
    const emCincoISO = emCinco.toISOString().slice(0, 10);
    const { chamado: chamadoFuturo } = await json(await post('/api/rmp/chamados', authGerente, { unidade_id: loja.id, problema: 'Lâmpada queimada', classificacao: 'eletrica' }));
    await put(`/api/rmp/chamados/${chamadoFuturo.id}/agendar`, authCoord, { tecnico_id: tecnico.id, data_agendada: emCincoISO });

    const aposChamados = await json(await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authCoord));
    assert.equal(aposChamados.total_atendimentos, 1); // ainda só a O.S. 1
    assert.equal(aposChamados.pendentes, 3); // O.S. 2 + chamado vencido + chamado futuro
    assert.equal(aposChamados.vencidos, 1);
    assert.equal(aposChamados.detalhe.vencidos.length, 1);
    assert.equal(aposChamados.detalhe.vencidos[0].tipo, 'chamado');
    assert.equal(aposChamados.detalhe.vencidos[0].id, chamadoVencido.id);
    assert.ok(!aposChamados.detalhe.dias_ociosos.includes(emCincoISO)); // tem atendimento agendado nesse dia

    // dias ociosos: marca um DSR daqui a 2 dias — esse dia sai da lista de ociosos (o técnico tá
    // de folga, não "ocioso"); confirma que também não dava pra agendar um chamado nesse dia.
    const emDois = new Date(); emDois.setDate(emDois.getDate() + 2);
    const emDoisISO = emDois.toISOString().slice(0, 10);
    await post('/api/rmp/tecnico-escalas', authCoord, { tecnico_id: tecnico.id, data: emDoisISO, tipo: 'dsr' });
    const { chamado: chamadoNoDsr } = await json(await post('/api/rmp/chamados', authGerente, { unidade_id: loja.id, problema: 'Outro problema', classificacao: 'eletrica' }));
    const tentaAgendarNoDsr = await put(`/api/rmp/chamados/${chamadoNoDsr.id}/agendar`, authCoord, { tecnico_id: tecnico.id, data_agendada: emDoisISO });
    assert.equal(tentaAgendarNoDsr.status, 400);

    const aposDsr = await json(await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authCoord));
    assert.ok(!aposDsr.detalhe.dias_ociosos.includes(emDoisISO)); // de folga, não ocioso
    assert.ok(!aposDsr.detalhe.dias_ociosos.includes(emCincoISO)); // tem atendimento agendado

    // gerente também enxerga (só não edita) — mesma rota, mesmo escopo de "ver o técnico".
    assert.equal((await get(`/api/rmp/tecnicos/${tecnico.id}/indicadores`, authGerente)).status, 200);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});

// pedido do usuário: "ao clicar a senha padrão e deixar em branco e entrar só logar o sistema
// pedir uma nova senha confirmar senha ao salvar já entra... o sistema mostrará um termo de
// aceite de confidencialidade e política de uso de dados, o sistema pedirá telefone, e-mail, e no
// final uma selfie rubrica... tirar a foto dessa etapa não é obrigatório"
test('RMP — Primeiro acesso do técnico: senha em branco, defina sua senha, onboarding (termo, contato, assinatura — selfie opcional)', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-rmp-primeiro-acesso-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosComNsa()));
  const porta = 39000 + Math.floor(Math.random() * 5000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '', SUPERADMIN_EMAIL: '', SUPERADMIN_SENHA: '' },
    stdio: 'ignore',
  });
  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;
    const json = (r) => r.json();
    const post = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const put = (caminho, headers, corpo) => fetch(`${base}${caminho}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    const get = (caminho, headers) => fetch(`${base}${caminho}`, { headers });
    const login = async (email, senha) => {
      const { token } = await json(await post('/api/login', {}, { email, senha }));
      return { Authorization: `Bearer ${token}` };
    };

    const { token: tokenNsa } = await json(await post('/api/login', {}, { email: 'admin@nsa-teste.com', senha: 'senha1234' }));
    const authNsa = { Authorization: `Bearer ${tokenNsa}` };
    const { setor } = await json(await post('/api/rmp/setores', authNsa, { nome: 'Setor Primeiro Acesso' }));
    const { unidade: lojaPa } = await json(await post('/api/rmp/unidades', authNsa, { nome: 'Loja PA' }));
    await put(`/api/rmp/unidades/${lojaPa.id}`, authNsa, { nome: 'Loja PA', setor_id: setor.id });
    await post('/api/rmp/usuarios', authNsa, { nome: 'Coordenador PA', usuario: 'coord.pa', email: 'coord.pa@nsa-teste.com', senha: 'senha1234', papel: 'rmp_coordenador_tecnico', setor_id: setor.id });
    const authCoord = await login('coord.pa', 'senha1234');

    const { tecnico } = await json(await post('/api/rmp/tecnicos', authCoord, { nome: 'Técnico Primeiro Acesso', unidade_id: lojaPa.id }));
    // cria acesso sem mandar senha nenhuma — o coordenador não digita mais senha do técnico.
    const criarLogin = await post(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoord, { email: 'tecnico.pa@contato.com' });
    assert.equal(criarLogin.status, 201);
    const { usuario: loginCriado } = await json(criarLogin);
    assert.equal(loginCriado.precisa_definir_senha, true);
    assert.equal(loginCriado.termos_aceitos_em, null);

    // senha em branco = sinal de primeiro acesso — devolve aviso, sem token.
    const tentaBranco = await post('/api/login', {}, { email: loginCriado.email, senha: '' });
    assert.equal(tentaBranco.status, 200);
    const corpoBranco = await json(tentaBranco);
    assert.equal(corpoBranco.precisa_definir_senha, true);
    assert.ok(!corpoBranco.token);

    // preencher qualquer coisa continua "inválido" (ainda não existe senha nenhuma pra conferir).
    const tentaChute = await post('/api/login', {}, { email: loginCriado.email, senha: 'qualquercoisa' });
    assert.equal(tentaChute.status, 401);

    // defina sua senha: valida tamanho mínimo e confirmação batendo.
    const curta = await post('/api/definir-senha-inicial', {}, { email: loginCriado.email, senha: '123', confirmar_senha: '123' });
    assert.equal(curta.status, 400);
    const naoConfere = await post('/api/definir-senha-inicial', {}, { email: loginCriado.email, senha: 'senha1234', confirmar_senha: 'outraSenha' });
    assert.equal(naoConfere.status, 400);

    const definiu = await post('/api/definir-senha-inicial', {}, { email: loginCriado.email, senha: 'senha1234', confirmar_senha: 'senha1234' });
    assert.equal(definiu.status, 200);
    const corpoDefiniu = await json(definiu);
    assert.ok(corpoDefiniu.token); // "ao salvar já entra" — já volta logado, sem precisar logar nova vez
    assert.equal(corpoDefiniu.usuario.papel, 'rmp_tecnico');
    assert.equal(corpoDefiniu.usuario.precisa_definir_senha, false);
    assert.ok(!corpoDefiniu.usuario.termos_aceitos_em); // onboarding ainda pendente
    const authTecnico = { Authorization: `Bearer ${corpoDefiniu.token}` };

    // F5/reload: GET /api/me também mostra onboarding pendente (é o que o front usa pra decidir
    // se mostra o assistente de novo ao recarregar a página).
    const meAntes = await json(await get('/api/me', authTecnico));
    assert.ok(!meAntes.usuario.termos_aceitos_em);

    // onboarding: termo -> contato -> selfie (opcional) + assinatura (obrigatória).
    const semTermo = await post('/api/rmp/meu-onboarding', authTecnico, { telefone: '11999990000', email: 'tecnico.pa@contato.com', assinatura_img: 'data:image/png;base64,abc' });
    assert.equal(semTermo.status, 400);
    const semTelefone = await post('/api/rmp/meu-onboarding', authTecnico, { email: 'tecnico.pa@contato.com', assinatura_img: 'data:image/png;base64,abc', termos_aceito: true });
    assert.equal(semTelefone.status, 400);
    const semEmail = await post('/api/rmp/meu-onboarding', authTecnico, { telefone: '11999990000', assinatura_img: 'data:image/png;base64,abc', termos_aceito: true });
    assert.equal(semEmail.status, 400);
    const semAssinatura = await post('/api/rmp/meu-onboarding', authTecnico, { telefone: '11999990000', email: 'tecnico.pa@contato.com', termos_aceito: true });
    assert.equal(semAssinatura.status, 400);

    // falta o nome completo — coordenador só digitou um nome provisório ("Técnico Primeiro
    // Acesso"), o nome de verdade é pedido aqui junto do resto.
    const semNome = await post('/api/rmp/meu-onboarding', authTecnico, { telefone: '11999990000', email: 'tecnico.pa@contato.com', assinatura_img: 'data:image/png;base64,abc', termos_aceito: true });
    assert.equal(semNome.status, 400);

    // selfie (foto_perfil) de propósito OMITIDA — "tirar a foto dessa etapa não é obrigatório".
    const concluiu = await post('/api/rmp/meu-onboarding', authTecnico, {
      nome: 'Pedro Primeiro Acesso', telefone: '11999990000', email: 'tecnico.pa@contato.com', assinatura_img: 'data:image/png;base64,abc', termos_aceito: true,
    });
    assert.equal(concluiu.status, 200);
    const { usuario: aposOnboarding } = await json(concluiu);
    assert.ok(aposOnboarding.termos_aceitos_em);
    assert.equal(aposOnboarding.nome, 'Pedro Primeiro Acesso'); // "nome completo" definido pelo próprio técnico, não mais pelo coordenador
    assert.equal(aposOnboarding.celular, '11999990000');
    assert.equal(aposOnboarding.email_contato, 'tecnico.pa@contato.com');
    assert.equal(aposOnboarding.assinatura_img, 'data:image/png;base64,abc');
    assert.equal(aposOnboarding.foto_perfil, ''); // selfie pulada — continua em branco, sem quebrar nada

    // pedido do usuário: "esses dados serão usados automático para finalizar os dados da ficha
    // cadastral" — nome completo e telefone definidos no onboarding atualizam o cadastro do
    // técnico (rmp_tecnicos), não só o usuário; e a rubrica também aparece na ficha (não só no
    // preenchimento automático do relatório).
    const { tecnicos: tecnicosAposOnboarding } = await json(await get('/api/rmp/tecnicos', authCoord));
    const tecnicoFichaAposOnboarding = tecnicosAposOnboarding.find((t) => t.id === tecnico.id);
    assert.equal(tecnicoFichaAposOnboarding.nome, 'Pedro Primeiro Acesso');
    assert.equal(tecnicoFichaAposOnboarding.telefone, '11999990000');
    assert.equal(tecnicoFichaAposOnboarding.assinatura_img, 'data:image/png;base64,abc');

    // pedido do usuário: "a rubrica é pra usar como preenchimento automático nos relatórios no
    // campo onde pede assinatura do técnico" — a rubrica coletada ali em cima entra sozinha no
    // relatório, sem o técnico assinar de novo (ver preencherRelatorioOsRmp). Reaproveita a
    // mesma Loja PA já criada lá em cima (loja fixa do técnico, agora obrigatória pro login).
    const { equipamento: equipamentoPa } = await json(await post('/api/rmp/meus-equipamentos', authCoord, { nome: 'Forno', modelo: 'F-1', unidade_id: lojaPa.id }));
    const { demanda: demandaPa } = await json(await post(`/api/rmp/meus-equipamentos/${equipamentoPa.id}/demandas`, authCoord, { problema: 'Não liga', status: 'defeito' }));
    const { os: osPa } = await json(await post(`/api/rmp/demandas/${demandaPa.id}/aprovar`, authCoord, { defeito_tecnico: 'Fiação solta', urgente: false, tecnico_id: tecnico.id }));
    await post(`/api/rmp/os/${osPa.id}/confirmar-chegada`, authTecnico);
    await post(`/api/rmp/os/${osPa.id}/iniciar-reparo`, authTecnico);
    const relatorioPa = await json(await post(`/api/rmp/os/${osPa.id}/relatorio`, authTecnico, { acoes_executadas: 'Fiação refeita.' }));
    assert.equal(relatorioPa.os.relatorio.assinatura_tecnico_img, 'data:image/png;base64,abc');

    // login normal (senha de verdade) continua funcionando depois disso.
    const authTecnico2 = await login(loginCriado.email, 'senha1234');
    assert.ok(authTecnico2.Authorization);

    // coordenador redefine a senha (botão "Redefinir senha") — não manda mais senha nenhuma no
    // corpo, só zera o acesso.
    const redefiniu = await put(`/api/rmp/tecnicos/${tecnico.id}/login`, authCoord);
    assert.equal(redefiniu.status, 200);
    const { usuario: aposRedefinir } = await json(redefiniu);
    assert.equal(aposRedefinir.precisa_definir_senha, true);

    // a senha antiga já não funciona mais...
    const loginComSenhaAntiga = await post('/api/login', {}, { email: loginCriado.email, senha: 'senha1234' });
    assert.equal(loginComSenhaAntiga.status, 401);
    // ...mas o onboarding (termo/contato/assinatura) continua concluído — só a senha reinicia.
    const brancoDeNovo = await json(await post('/api/login', {}, { email: loginCriado.email, senha: '' }));
    assert.equal(brancoDeNovo.precisa_definir_senha, true);
    const definiuDeNovo = await json(await post('/api/definir-senha-inicial', {}, { email: loginCriado.email, senha: 'novaSenha1', confirmar_senha: 'novaSenha1' }));
    assert.ok(definiuDeNovo.token);
    assert.ok(definiuDeNovo.usuario.termos_aceitos_em); // segue concluído — assistente não aparece de novo
    const authTecnico3 = { Authorization: `Bearer ${definiuDeNovo.token}` };

    // pedido do usuário: "ao clicar o quadrado com o nome do usuário... aparecerá os dados da
    // ficha cadastral do usuário. E ele poderá editar e-mail, telefone e rubrica assinatura para
    // os relatórios" — depois do onboarding, o próprio técnico edita esses 3 campos quando quiser.
    const semTelefonePerfil = await put('/api/rmp/meu-perfil-tecnico', authTecnico3, { email: 'novo@contato.com' });
    assert.equal(semTelefonePerfil.status, 400);
    const semEmailPerfil = await put('/api/rmp/meu-perfil-tecnico', authTecnico3, { telefone: '11988880000' });
    assert.equal(semEmailPerfil.status, 400);
    // só o coordenador/admin dá POST .../login — o próprio técnico não acessa essa rota.
    const coordNaoAcessa = await put('/api/rmp/meu-perfil-tecnico', authCoord, { telefone: '11988880000', email: 'novo@contato.com' });
    assert.equal(coordNaoAcessa.status, 403);

    const atualizouPerfil = await put('/api/rmp/meu-perfil-tecnico', authTecnico3, {
      telefone: '11988880000', email: 'novo@contato.com', assinatura_img: 'data:image/png;base64,nova-rubrica',
    });
    assert.equal(atualizouPerfil.status, 200);
    const { usuario: perfilAtualizado } = await json(atualizouPerfil);
    assert.equal(perfilAtualizado.celular, '11988880000');
    assert.equal(perfilAtualizado.email_contato, 'novo@contato.com');
    assert.equal(perfilAtualizado.assinatura_img, 'data:image/png;base64,nova-rubrica');
    // o login (usuário/senha de acesso) nunca muda por essa tela — continua travado.
    assert.equal(perfilAtualizado.email, loginCriado.email);

    // sem mandar rubrica nova, mantém a anterior (não apaga a assinatura à toa).
    const semMexerNaRubrica = await json(await put('/api/rmp/meu-perfil-tecnico', authTecnico3, { telefone: '11977770000', email: 'novo@contato.com' }));
    assert.equal(semMexerNaRubrica.usuario.assinatura_img, 'data:image/png;base64,nova-rubrica');

    // reflete na ficha que o coordenador vê (telefone sincroniza com o cadastro do técnico).
    const { tecnicos: tecnicosAposPerfil } = await json(await get('/api/rmp/tecnicos', authCoord));
    const tecnicoFichaAposPerfil = tecnicosAposPerfil.find((t) => t.id === tecnico.id);
    assert.equal(tecnicoFichaAposPerfil.telefone, '11977770000');
    assert.equal(tecnicoFichaAposPerfil.assinatura_img, 'data:image/png;base64,nova-rubrica');
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});
