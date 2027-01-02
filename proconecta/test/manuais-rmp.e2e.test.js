// teste de ponta a ponta do menu "Manuais" do RMP — pedido do usuário: "esses [materiais sem
// fornecedor/preço/código] pode ser manual. Crie uma pasta com manuais. E incluir esses
// materiais". Mesmo padrão de test/fornecedores-rmp.e2e.test.js.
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
    { id: 1, nome: 'Gerente X', email: 'gerente.x@nsa-manuais.com', papel: 'rmp_gerente_loja', unidade_id: 101, status: 'ativo', empresa_id: 5 },
  ].map((u) => ({ ...u, ...senha }));
  return {
    usuarios,
    clientes: [], equipamentos: [], agenda: [], visitas: [],
    rmp_setores: [{ id: 201, nome: 'Setor A', empresa_id: 5 }],
    rmp_unidades: [{ id: 101, nome: 'Loja X', endereco: '', sigla: 'X', setor_id: 201, empresa_id: 5 }],
    rmp_tecnicos: [], rmp_equipamentos: [], rmp_os: [], rmp_pecas_compra: [],
    rmp_estoque: [], rmp_estoque_movimentacoes: [], rmp_estoque_excluidos: [], rmp_fornecedores_pecas: [], rmp_manuais: [],
    _seq: {
      usuarios: 2, clientes: 1, equipamentos: 1, agenda: 1, visitas: 1, empresas: 6,
      rmp_unidades: 102, rmp_setores: 202, rmp_tecnicos: 1, rmp_equipamentos: 1, rmp_os: 1,
      rmp_pecas_compra: 1, rmp_estoque: 1, rmp_estoque_movimentacoes: 1, rmp_estoque_excluidos: 1,
      rmp_fornecedores_pecas: 1, rmp_manuais: 1,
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
async function del(base, path, auth) {
  const r = await fetch(`${base}${path}`, { method: 'DELETE', headers: auth });
  return { status: r.status, corpo: await r.json() };
}
async function get(base, path, auth) {
  const r = await fetch(`${base}${path}`, { headers: auth });
  return { status: r.status, corpo: await r.json() };
}

test('RMP — Manuais: cadastro (PDF/foto), busca/filtro, detalhe, exclusão', async () => {
  const dbTemp = path.join(os.tmpdir(), `proconecta-teste-manuais-rmp-${Date.now()}.json`);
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
    const auth = await loginComo(base, 'gerente.x@nsa-manuais.com');

    const fotoDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWMAAQAABQABDQottAAAAABJRU5ErkJggg==';

    // sem título / sem arquivo é erro 400.
    const semTitulo = await post(base, '/api/rmp/manuais', auth, { arquivo: fotoDataUri });
    assert.equal(semTitulo.status, 400);
    const semArquivo = await post(base, '/api/rmp/manuais', auth, { titulo: 'Sem arquivo' });
    assert.equal(semArquivo.status, 400);

    // cadastro com foto.
    const cadastro1 = await post(base, '/api/rmp/manuais', auth, {
      titulo: 'Treinamento Seladora', categoria: 'Seladora', arquivo: fotoDataUri,
    });
    assert.equal(cadastro1.status, 201);
    assert.ok(cadastro1.corpo.manual.arquivo.startsWith('data:image/'), 'POST já devolve o arquivo hidratado');
    const manualId = cadastro1.corpo.manual.id;

    await post(base, '/api/rmp/manuais', auth, {
      titulo: 'Catálogo WJL Proserv', categoria: 'Limpeza', arquivo: fotoDataUri,
    });

    // lista + categorias.
    const lista = await get(base, '/api/rmp/manuais', auth);
    assert.equal(lista.status, 200);
    assert.equal(lista.corpo.manuais.length, 2);
    assert.ok(lista.corpo.categorias.includes('Seladora'));
    lista.corpo.manuais.forEach((m) => assert.ok(m.arquivo.startsWith('data:image/'), 'GET lista devolve arquivo hidratado, não a referência crua'));

    // busca por título.
    const busca = await get(base, '/api/rmp/manuais?busca=wjl', auth);
    assert.equal(busca.corpo.manuais.length, 1);
    assert.equal(busca.corpo.manuais[0].titulo, 'Catálogo WJL Proserv');

    // filtro por categoria.
    const porCategoria = await get(base, `/api/rmp/manuais?categoria=${encodeURIComponent('Seladora')}`, auth);
    assert.equal(porCategoria.corpo.manuais.length, 1);
    assert.equal(porCategoria.corpo.manuais[0].titulo, 'Treinamento Seladora');

    // detalhe.
    const detalhe = await get(base, `/api/rmp/manuais/${manualId}`, auth);
    assert.equal(detalhe.status, 200);
    assert.equal(detalhe.corpo.manual.titulo, 'Treinamento Seladora');
    assert.ok(detalhe.corpo.manual.arquivo.startsWith('data:image/'));

    // exclusão.
    const excluir = await del(base, `/api/rmp/manuais/${manualId}`, auth);
    assert.equal(excluir.status, 200);
    const detalheDepois = await get(base, `/api/rmp/manuais/${manualId}`, auth);
    assert.equal(detalheDepois.status, 404);
  } finally {
    try { servidor.kill(); } catch (e) {}
    fs.unlinkSync(dbTemp);
  }
});
