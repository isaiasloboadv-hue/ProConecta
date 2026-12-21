const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../db.js');

function empresaFake(modulosAtivos) {
  return {
    empresas: [{ id: 1, nome: 'Empresa Teste', modulos_ativos: modulosAtivos }],
  };
}

test('moduloAtivo devolve true só pro módulo que está na lista da empresa', () => {
  const data = empresaFake(['os_chamados', 'biblioteca']);
  assert.equal(db.moduloAtivo(data, 1, 'os_chamados'), true);
  assert.equal(db.moduloAtivo(data, 1, 'biblioteca'), true);
  assert.equal(db.moduloAtivo(data, 1, 'comercial'), false);
});

// zerarDadosEmpresa percorre toda coleção-array de `data` por conta própria (não uma lista
// hardcoded) — esse teste usa uma coleção qualquer (inclusive uma inventada, "coisa_nova", pra
// provar que não precisa estar numa lista fixa) pra garantir que isso realmente cobre o sistema
// inteiro, inclusive módulos que ainda nem existiam quando esse helper foi escrito.
test('zerarDadosEmpresa apaga só o dado da empresa alvo, preserva outras empresas e respeita manterAdministradores', () => {
  const data = {
    empresas: [{ id: 1, nome: 'Alvo', modulos_ativos: ['rmp'] }, { id: 2, nome: 'Outra', modulos_ativos: ['biblioteca'] }],
    usuarios: [
      { id: 1, empresa_id: 1, papel: 'administrador' },
      { id: 2, empresa_id: 1, papel: 'tecnico' },
      { id: 3, empresa_id: 2, papel: 'tecnico' },
    ],
    coisa_nova: [{ id: 1, empresa_id: 1 }, { id: 2, empresa_id: 2 }],
    _seq: { usuarios: 4 }, // não é array — tem que ser ignorado, não quebrar
  };
  db.zerarDadosEmpresa(data, 1, { manterAdministradores: true });
  assert.deepEqual(data.usuarios.map((u) => u.id), [1, 3]); // administrador da empresa 1 fica, técnico da 1 some, empresa 2 intacta
  assert.deepEqual(data.coisa_nova.map((r) => r.id), [2]); // empresa 1 some mesmo numa coleção não listada em lugar nenhum
  assert.equal(data.empresas.length, 2); // empresas não são tocadas por esse helper (quem decide apagar a empresa é o chamador)

  // sem manterAdministradores (caso do DELETE de empresa): ninguém da empresa 1 sobra
  const data2 = { empresas: data.empresas, usuarios: [{ id: 1, empresa_id: 1, papel: 'administrador' }, { id: 2, empresa_id: 2, papel: 'tecnico' }] };
  db.zerarDadosEmpresa(data2, 1);
  assert.deepEqual(data2.usuarios.map((u) => u.id), [2]);
});

test('RMP está no catálogo, mas não integra a cascata de planos padrão', () => {
  assert.ok(db.CHAVES_MODULOS.includes('rmp'));
  assert.ok(!db.CHAVES_MODULOS_CASCATA_PADRAO.includes('rmp'));
});

test('moduloAtivo devolve false pra chave de módulo que não existe', () => {
  const data = empresaFake(['os_chamados']);
  assert.equal(db.moduloAtivo(data, 1, 'modulo_inventado'), false);
});

test('moduloAtivo devolve false pra empresa que não existe', () => {
  const data = empresaFake(['os_chamados']);
  assert.equal(db.moduloAtivo(data, 999, 'os_chamados'), false);
});

test('moduloAtivo devolve false se a empresa não tem modulos_ativos definido', () => {
  const data = { empresas: [{ id: 1, nome: 'Sem módulos' }] };
  assert.equal(db.moduloAtivo(data, 1, 'os_chamados'), false);
});

test('desativar um módulo não afeta os outros da mesma empresa', () => {
  const data = empresaFake(['os_chamados', 'smp_preventivas', 'biblioteca']);
  data.empresas[0].modulos_ativos = data.empresas[0].modulos_ativos.filter((m) => m !== 'smp_preventivas');
  assert.equal(db.moduloAtivo(data, 1, 'os_chamados'), true);
  assert.equal(db.moduloAtivo(data, 1, 'biblioteca'), true);
  assert.equal(db.moduloAtivo(data, 1, 'smp_preventivas'), false);
});

// "relatorios" e "equipe_avancado" entraram no catálogo pedido do usuário: "nosso sistema deve
// ser do mais simples ao completo" — Relatório/Equipamentos/IA e Equipe/Escala/KPIs/FMEA saíram
// de dentro de "os_chamados" e viraram módulos próprios (ver rotas-modulo.js). "pmoc" (pacote
// Climatização/PMOC) entrou depois — exclusivo de empresas com `perfil: 'refrigeracao'`, ver
// comentário em MODULOS_DISPONIVEIS (db.js). Controle financeiro da família é `perfil`
// (`financas_familiar`, ver PERFIS_DISPONIVEIS em db.js), não módulo — não entra nesta lista.
test('MODULOS_DISPONIVEIS lista todos os 14 módulos da spec', () => {
  const chaves = db.MODULOS_DISPONIVEIS.map((m) => m.chave).sort();
  assert.deepEqual(chaves, [
    'agendamento', 'assistente_ia', 'atividades', 'biblioteca', 'comercial', 'equipe_avancado',
    'financeiro', 'filiais', 'os_chamados', 'pmoc', 'prestacao_contas', 'relatorios', 'rmp', 'smp_preventivas',
  ].sort());
});

// categorias de plano em cascata — pedido do usuário: "ajude a criar categorias de plano. Ao
// selecionar já é selecionado automático o que é liberado até o plano em que todas as funções é
// liberada". recalcularModulosVersoes é a função que garante isso: cada versão só guarda em
// modulos_proprios o que ELA introduz, e o campo modulos (consumido por toda troca de plano) vira
// sempre o acumulado por ordem.
test('recalcularModulosVersoes: versão de ordem maior acumula os módulos de todas as de ordem menor', () => {
  const data = {
    versoes: [
      { id: 1, nome: 'Básico', ordem: 1, modulos_proprios: ['os_chamados'] },
      { id: 2, nome: 'Intermediário', ordem: 2, modulos_proprios: ['biblioteca'] },
      { id: 3, nome: 'Completo', ordem: 3, modulos_proprios: ['comercial', 'financeiro'] },
    ],
  };
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 1).modulos, ['os_chamados']);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos, ['os_chamados', 'biblioteca']);
  assert.deepEqual(data.versoes.find((v) => v.id === 3).modulos, ['os_chamados', 'biblioteca', 'comercial', 'financeiro']);
});

test('recalcularModulosVersoes: plano de maior ordem com todos os módulos próprios do catálogo libera tudo', () => {
  const data = {
    versoes: [
      { id: 1, nome: 'Básico', ordem: 1, modulos_proprios: ['os_chamados'] },
      { id: 2, nome: 'Completo', ordem: 2, modulos_proprios: db.CHAVES_MODULOS.filter((c) => c !== 'os_chamados') },
    ],
  };
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos.sort(), [...db.CHAVES_MODULOS].sort());
});

test('recalcularModulosVersoes: editar os módulos próprios de uma versão de ordem baixa reflete nas de ordem mais alta', () => {
  const data = {
    versoes: [
      { id: 1, nome: 'Básico', ordem: 1, modulos_proprios: ['os_chamados'] },
      { id: 2, nome: 'Completo', ordem: 2, modulos_proprios: ['comercial'] },
    ],
  };
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos, ['os_chamados', 'comercial']);
  // admin acrescenta "biblioteca" no plano Básico (ordem 1)
  data.versoes.find((v) => v.id === 1).modulos_proprios.push('biblioteca');
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos, ['os_chamados', 'biblioteca', 'comercial']);
});

test('recalcularModulosVersoes: módulo repetido em modulos_proprios de versões diferentes não duplica no acumulado', () => {
  const data = {
    versoes: [
      { id: 1, nome: 'Básico', ordem: 1, modulos_proprios: ['os_chamados'] },
      { id: 2, nome: 'Completo', ordem: 2, modulos_proprios: ['os_chamados', 'comercial'] },
    ],
  };
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos, ['os_chamados', 'comercial']);
});

test('recalcularModulosVersoes: ordem de entrada no array não importa, só o campo ordem', () => {
  const data = {
    versoes: [
      { id: 2, nome: 'Completo', ordem: 2, modulos_proprios: ['comercial'] },
      { id: 1, nome: 'Básico', ordem: 1, modulos_proprios: ['os_chamados'] },
    ],
  };
  db.recalcularModulosVersoes(data);
  assert.deepEqual(data.versoes.find((v) => v.id === 2).modulos, ['os_chamados', 'comercial']);
});
