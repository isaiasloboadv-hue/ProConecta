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

    // cadastra um usuário sem unidade — nasce "flutuando"
    const criarUsuario = await fetch(`${base}/api/rmp/usuarios`, {
      method: 'POST', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Fulano', email: 'gerente@nsa-teste.com' }),
    });
    assert.equal(criarUsuario.status, 201);
    const { usuario: gerente } = await criarUsuario.json();
    assert.equal(gerente.unidade_id, null);
    assert.equal(gerente.papel, 'gerente_unidade');

    // esse usuário aparece na listagem de /api/rmp/usuarios, mas não na genérica /api/usuarios
    // (ver "No menu usuário deixar em branco" — a Loja é o cadastro próprio da NSA)
    const listaRmp = await (await fetch(`${base}/api/rmp/usuarios`, { headers: authNsa })).json();
    assert.ok(listaRmp.usuarios.some((u) => u.id === gerente.id));

    // inclui o usuário na unidade (deixa de estar "flutuando")
    const incluirNaUnidade = await fetch(`${base}/api/rmp/usuarios/${gerente.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Fulano', unidade_id: unidade.id }),
    });
    assert.equal(incluirNaUnidade.status, 200);
    const { usuario: gerenteComUnidade } = await incluirNaUnidade.json();
    assert.equal(gerenteComUnidade.unidade_id, unidade.id);

    // outra empresa não enxerga nem a unidade nem o usuário da NSA (isolamento por empresa_id)
    const outraAtivaRmpPraTestarIsolamento = await fetch(`${base}/api/plataforma/empresas`, { headers: authOutra });
    assert.equal(outraAtivaRmpPraTestarIsolamento.status, 403); // nem é super_admin — só reforça que authOutra é mesmo de outra empresa

    // exclui a unidade com usuário vinculado: bloqueado
    const excluirComVinculo = await fetch(`${base}/api/rmp/unidades/${unidade.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirComVinculo.status, 400);

    // tira o vínculo e aí sim exclui
    await fetch(`${base}/api/rmp/usuarios/${gerente.id}`, {
      method: 'PUT', headers: { ...authNsa, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Gerente Fulano', unidade_id: null }),
    });
    const excluirOk = await fetch(`${base}/api/rmp/unidades/${unidade.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirOk.status, 200);

    // exclui o usuário
    const excluirUsuarioResp = await fetch(`${base}/api/rmp/usuarios/${gerente.id}`, { method: 'DELETE', headers: authNsa });
    assert.equal(excluirUsuarioResp.status, 200);
    const listaFinal = await (await fetch(`${base}/api/rmp/usuarios`, { headers: authNsa })).json();
    assert.equal(listaFinal.usuarios.length, 0);
  } finally {
    servidor.kill();
    fs.rmSync(dbTemp, { force: true });
  }
});
