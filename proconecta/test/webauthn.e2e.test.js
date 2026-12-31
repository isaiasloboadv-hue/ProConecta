// pedido do usuário: "coloque no sistema o pedido pra entrar com a senha do celular... logar no
// app pede a biometria e loga" — login por biometria/PIN do aparelho (WebAuthn/passkey), pra todo
// mundo. A cerimônia criptográfica de verdade (navigator.credentials.create/get) só roda num
// navegador de verdade — coberta pelo smoke test Playwright com o Virtual Authenticator do Chrome
// DevTools Protocol. Aqui, pela API HTTP direta, prova a "canalização": quais rotas exigem login e
// quais são públicas (são o próprio mecanismo de login), e as validações de entrada/erro.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hashSenha } = require('../db.js');

function dadosBase() {
  const senha = hashSenha('senha1234');
  return {
    usuarios: [
      { id: 1, nome: 'Admin Teste', email: 'admin@webauthn-teste.com', papel: 'administrador', status: 'ativo', empresa_id: 1, ...senha },
    ],
    clientes: [], equipamentos: [], agenda: [], visitas: [], webauthn_credenciais: [],
    _seq: { usuarios: 2, clientes: 1, equipamentos: 1, agenda: 1, visitas: 1, empresas: 2, webauthn_credenciais: 1 },
    empresas: [
      { id: 1, nome: 'Empresa Teste', site: '', whatsapp: '', telefone: '', emails: [], cor_primaria: '#000', cor_secundaria: '#000' },
    ],
    versoes: [{ id: 1, nome: 'Manutenção', modulos: ['os_chamados', 'biblioteca'] }],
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

test('WebAuthn: registro exige login; login por biometria é público; validações de entrada', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-webauthn-${Date.now()}.json`);
  fs.writeFileSync(dbTemp, JSON.stringify(dadosBase()));
  const porta = 39800 + Math.floor(Math.random() * 900);

  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DB_PATH_ARQUIVO: dbTemp, PORT: String(porta), ADMIN_EMAIL: '', ADMIN_SENHA: '' },
    stdio: 'ignore',
  });

  try {
    await aguardarServidorSubir(porta);
    const base = `http://localhost:${porta}`;

    const login = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@webauthn-teste.com', senha: 'senha1234' }),
    }).then((r) => r.json());
    const token = login.token;
    assert.ok(token, 'login normal precisa funcionar antes de ativar biometria');
    const auth = { Authorization: `Bearer ${token}` };

    // registro-opcoes sem token nenhum: 401 (não é a rota de login, exige já estar autenticado)
    const semAuth = await fetch(`${base}/api/webauthn/registro-opcoes`);
    assert.equal(semAuth.status, 401);

    // autenticado: devolve as opções pro navigator.credentials.create(), com desafio e userID
    const opcoes = await fetch(`${base}/api/webauthn/registro-opcoes`, { headers: auth });
    assert.equal(opcoes.status, 200);
    const { options } = await opcoes.json();
    assert.ok(options.challenge, 'precisa vir um desafio pro aparelho assinar');
    assert.equal(options.rp.name, 'Nexor Connect');
    assert.equal(options.user.name, 'admin@webauthn-teste.com');
    assert.equal(options.authenticatorSelection.userVerification, 'required');

    // registro-verificar sem nenhum registro em andamento (challenge não bate/não existe): 400
    const verificarSemDesafio = await fetch(`${base}/api/webauthn/registro-verificar`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ response: { id: 'qualquer-coisa' } }),
    });
    // consome o desafio gerado em "opcoes" acima só uma vez — então essa chamada (que manda uma
    // resposta inválida/incompleta) tem que ser recusada de algum jeito, nunca aceita como válida.
    assert.notEqual(verificarSemDesafio.status, 200);

    // lista de credenciais: autenticado, começa vazia
    const lista = await fetch(`${base}/api/webauthn/credenciais`, { headers: auth });
    assert.equal(lista.status, 200);
    const { credenciais } = await lista.json();
    assert.deepEqual(credenciais, []);

    // remover credencial que não existe: 404
    const remover = await fetch(`${base}/api/webauthn/credenciais/999`, { method: 'DELETE', headers: auth });
    assert.equal(remover.status, 404);

    // login-opcoes é PÚBLICO (sem Bearer nenhum) — é o próprio mecanismo de login
    const loginOpcoes = await fetch(`${base}/api/webauthn/login-opcoes`, { method: 'POST' });
    assert.equal(loginOpcoes.status, 200);
    const { sessionId, options: optsLogin } = await loginOpcoes.json();
    assert.ok(sessionId);
    assert.ok(optsLogin.challenge);
    assert.equal(optsLogin.userVerification, 'required');

    // login-verificar com sessionId inválido/expirado: 400
    const verificarSessaoRuim = await fetch(`${base}/api/webauthn/login-verificar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'nao-existe', response: { id: 'x' } }),
    });
    assert.equal(verificarSessaoRuim.status, 400);

    // login-verificar com sessionId válido mas credencial desconhecida (ninguém registrou ainda
    // nesse servidor): 401 — nunca cai num 500 nem revela se a credencial existe ou não.
    const loginOpcoes2 = await fetch(`${base}/api/webauthn/login-opcoes`, { method: 'POST' }).then((r) => r.json());
    const verificarCredDesconhecida = await fetch(`${base}/api/webauthn/login-verificar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: loginOpcoes2.sessionId, response: { id: 'credencial-que-nao-existe' } }),
    });
    assert.equal(verificarCredDesconhecida.status, 401);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});
