// rotas-modulo.js — decide a que módulo cada rota da API pertence, a partir do próprio caminho
// (regex) com que ela foi registrada em server.js. Não precisa marcar módulo rota por rota: o
// namespace de URL do sistema já nasceu organizado por área (/api/agenda, /api/registros, ...),
// então um prefixo por módulo cobre todas as rotas de uma vez, e uma rota nova só precisa nascer
// com o prefixo certo pra já cair no módulo certo, sem esquecimento possível.
//
// 'publico' = nem passa pela checagem de autenticação (login, dados de marca da empresa, convite).
// 'nucleo' = exige login, mas não passa pela checagem de módulo ativo (sempre disponível).
// qualquer outra string = chave de um módulo ativável (ver MODULOS_DISPONIVEIS em db.js) — exige
// login E que a empresa do usuário tenha esse módulo ativo.

// /api/whatsapp/webhook é chamado pelos servidores da Meta direto, sem Bearer token — a
// verificação lá é o hub.verify_token da própria Meta (ver whatsapp.js), não o login do sistema.
// /api/outlook/callback é chamado pelo navegador vindo direto do redirect da Microsoft (fora do
// fluxo normal de login do sistema) — não carrega o Bearer token da sessão, por isso tem que ser
// público; quem autentica ali é o próprio "state" assinado (ver GET /api/outlook/callback).
// /api/cadastro (SaaS, passo 1 — cadastro/trial self-service) também é público: quem ainda não é
// cliente nenhum precisa criar a própria empresa + primeiro administrador antes de ter qualquer
// login pra autenticar.
// /api/os-refrigeracao-assinar/:token é o link público (sem login) que o cliente usa pra assinar
// a O.S. do perfil Refrigeração — mesmo padrão de /api/entregas (token próprio, gerado na
// criação). /api/os-refrigeracao-orcamentos-assinar/:token é o equivalente pro Orçamento (ver
// orcamentoRefrigeracaoResumoPublico em server.js). As rotas autenticadas (/api/os-refrigeracao,
// /api/os-refrigeracao-clientes, /api/os-refrigeracao-orcamentos, prefixos diferentes, de
// propósito) NÃO entram aqui — continuam exigindo login normal, caem em "núcleo" por omissão
// (não há módulo de plano pra isso: o acesso é por `perfil` da empresa, checado nos próprios
// handlers em server.js — ver PAPEIS_OS_REFRIGERACAO/empresaPerfilRefrigeracao).
// pedido do usuário (pacote "Climatização / PMOC", Fase 5, item 6): "Sem login: página pública
// mínima com a data da última manutenção e o nome da empresa". Só esse prefixo específico
// (/api/pmoc/qr/...) é público — o resto de /api/pmoc continua exigindo login + módulo 'pmoc'
// normalmente (ver PREFIXO_MODULO abaixo e moduloDaRota).
// /api/pmoc/pesquisa — pesquisa de satisfação pós-visita (Fase B, análise de concorrentes):
// pública igual ao /api/pmoc/qr, pra abrir sem exigir login de quem recebeu o e-mail.
// /api/monitoramento/ingest — pedido do usuário: monitoramento de temperatura/umidade via ESP32.
// Quem chama é o próprio microcontrolador (sem navegador, sem sessão de usuário nenhuma), então
// tem que ser público — a autenticação ali é o token do dispositivo no corpo da requisição, não
// o Bearer de sessão (ver POST /api/monitoramento/ingest em server.js). Só esse sub-caminho é
// público; o resto de /api/monitoramento (cadastrar dispositivo, ver histórico) continua exigindo
// login normal, cai em "núcleo" por omissão, igual o resto das rotas de perfil Refrigeração.
// /api/relatorios-manutencao/assinatura/:token — pedido do usuário: "esqueci de pedir pro cliente
// preencher nome, e-mail e assinatura... coloque um botão pra gerar link pra enviar pro cliente
// preencher sem precisar logar" — mesmo padrão do /api/entregas acima (token próprio, gerado na
// criação do relatório), só que como sub-caminho de /api/relatorios-manutencao (que por si só
// exige login + módulo "relatorios" — ver PREFIXO_MODULO) em vez de prefixo-irmão: só esse
// sub-caminho específico é público, o resto de /api/relatorios-manutencao continua exigindo login
// normal.
// /api/rmp/equip-publico/:token — pedido do usuário: "esse QR code será um link que ao scanear
// abre uma página sem precisar logar pra abrir uma demanda. Igual o link que abre pro cliente
// assinar uns O.S. sem precisar cadastrar" — mesmo padrão acima, como sub-caminho de /api/rmp (que
// por si só exige login + módulo "rmp"): só esse sub-caminho específico é público.
// /api/definir-senha-inicial — pedido do usuário: "ao acessar com o login e a senha em branco o
// sistema solicitará uma senha" — primeiro acesso do técnico (ou depois de "Redefinir senha"):
// quem chama ainda não tem senha nenhuma (muito menos token) pra provar quem é, por isso é
// público igual o login — a verificação ali é e-mail + precisa_definir_senha, não Bearer token
// (ver POST /api/definir-senha-inicial em server.js).
// /api/webauthn/login-opcoes e /login-verificar — pedido do usuário: "logar no app pede a
// biometria e loga" — é o próprio mecanismo de login (substitui e-mail+senha), então tem que ser
// público igual /api/login: quem chama ainda não tem token nenhum pra provar quem é (é só depois
// da assinatura do aparelho confirmada que vira um usuário autenticado de verdade). As outras
// rotas de /api/webauthn (registro-opcoes, registro-verificar, credenciais) continuam exigindo
// login normal (caem em "núcleo" por omissão) — só dá pra ATIVAR biometria já estando logado.
const PREFIXOS_PUBLICOS = ['/api/login', '/api/definir-senha-inicial', '/api/empresa', '/api/convite', '/api/whatsapp', '/api/entregas', '/api/os-refrigeracao-assinar', '/api/os-refrigeracao-orcamentos-assinar', '/api/outlook/callback', '/api/cadastro', '/api/pmoc/qr', '/api/pmoc/pesquisa', '/api/monitoramento/ingest', '/api/relatorios-manutencao/assinatura', '/api/rmp/equip-publico', '/api/webauthn/login-opcoes', '/api/webauthn/login-verificar'];

const PREFIXO_MODULO = [
  ['/api/agenda', 'os_chamados'],
  ['/api/visitas', 'os_chamados'],
  ['/api/chamados', 'os_chamados'],
  // pedido do usuário: "nosso sistema deve ser do mais simples ao completo: orçamento é a base,
  // depois relatório... em terceiro O.S., quando a demanda aumenta precisa de equipe, escala de
  // folgas, controle de gastos, dashboards" — "os_chamados" (O.S./Chamados) virou 3 módulos:
  // Relatório/Equipamentos/Assistente IA não exigem mais O.S. completo (liberam já no plano de
  // entrada, junto do "comercial"), e Equipe/RH/Escala/KPIs/FMEA passam a exigir o estágio de
  // equipe maior ("equipe_avancado"), em vez de vir de brinde com o O.S. básico.
  ['/api/relatorios-manutencao', 'relatorios'],
  ['/api/equipamentos', 'relatorios'],
  ['/api/ia', 'relatorios'],
  ['/api/solicitacoes-rh', 'equipe_avancado'],
  ['/api/fmea', 'equipe_avancado'],
  ['/api/kpis', 'equipe_avancado'],
  ['/api/tecnicos', 'equipe_avancado'],
  ['/api/tecnico', 'equipe_avancado'],
  ['/api/feriados', 'equipe_avancado'],
  ['/api/escala-folgas', 'equipe_avancado'],
  ['/api/registros', 'biblioteca'],
  ['/api/leads', 'comercial'],
  ['/api/oportunidades', 'comercial'],
  ['/api/propostas', 'comercial'],
  // 'nucleo' (não núcleo implícito por omissão) de propósito: evita que esse prefixo um dia seja
  // confundido com /api/empresa (público) por alguém editando essa lista às pressas — "Meu plano"
  // tem que passar pela checagem central de módulo/suspensa/trial (ver comentário em
  // PUT /api/meu-plano, server.js).
  ['/api/meu-plano', 'nucleo'],
  ['/api/agendamento', 'agendamento'],
  ['/api/financeiro', 'financeiro'],
  ['/api/prestacao-contas', 'prestacao_contas'],
  // versão Restaurantes/rede multiunidade (Fase 1 — Base, pedido do usuário): setores, filiais e
  // áreas só existem pra empresa que contratou o módulo "filiais".
  ['/api/setores', 'filiais'],
  ['/api/filiais', 'filiais'],
  ['/api/areas', 'filiais'],
  // Fase 2 — Operação: vistoria e apoio entre setores. /api/agenda/filial e as sub-rotas de O.S.
  // de filial (etapa, sla-criticidade, concluir-filial, validar-filial, reabrir-filial,
  // designar-tecnico) já caem em "os_chamados" pelo prefixo /api/agenda acima — verificação extra
  // do módulo "filiais" é feita dentro de cada rota (ver server.js).
  ['/api/vistorias', 'filiais'],
  ['/api/apoios', 'filiais'],
  // Fase 3 — Peças: catálogo compartilhado + solicitação de peça com cadeia de autorização.
  ['/api/pecas-catalogo', 'filiais'],
  ['/api/solicitacoes-peca', 'filiais'],
  // Fase 4 — Compras: pedido em atacado, estoque e transferências entre filiais/central.
  ['/api/pedidos-compra', 'filiais'],
  ['/api/estoque-central', 'filiais'],
  ['/api/estoque-loja', 'filiais'],
  ['/api/transferencias', 'filiais'],
  // Fase 5 — Gestão e comunicação: dashboards, mural de avisos e chat por canal.
  ['/api/dashboards/filiais', 'filiais'],
  ['/api/avisos', 'filiais'],
  ['/api/mensagens-canal', 'filiais'],
  // pedido do usuário (empresa JBPA): registro de atividades diárias pra cliente com contrato
  // mensal — data/descrição/valor do que foi feito, com PDF comparando o entregue com o contrato.
  ['/api/atividades-diarias', 'atividades'],
  // pacote "Climatização / PMOC" (perfil Refrigeração — ver exigirPerfilRefrigeracao dentro de
  // cada rota /api/pmoc/*, checado além deste módulo). Um prefixo só (/api/pmoc) cobre todas as
  // sub-rotas (/api/pmoc/locais, /ambientes, /aparelhos, /responsaveis-tecnicos, ...) porque elas
  // nascem com barra (bateComPrefixo abaixo exige "/" depois do prefixo).
  ['/api/pmoc', 'pmoc'],
  // RMP — módulo-piloto da NSA; todas as rotas próprias exigem ativação explícita.
  ['/api/rmp', 'rmp'],
];
// /api/financas/* (lançamentos, metas, orçamentos, resumo — controle financeiro familiar) NÃO
// entra no PREFIXO_MODULO acima — cai em "núcleo" por omissão, mesmo padrão de /api/os-refrigeracao
// (ver comentário no topo do arquivo): não há módulo de plano pra isso, o acesso é por `perfil` da
// empresa (`financas_familiar`, ver PERFIS_DISPONIVEIS em db.js), checado no próprio handler em
// server.js (ver PAPEIS_FINANCAS_FAMILIA/empresaPerfilFinancasFamiliar/exigirPerfilFinancasFamiliar).

// tudo que não bate com nenhum prefixo acima é núcleo: login/convite (públicos, tratados à
// parte), /api/me, /api/clientes, /api/usuarios, /api/notificacoes, /api/push, /api/chat-interno,
// /api/admin, /api/rascunhos (sincronização de rascunho de relatório/laudo entre aparelhos — só
// um espelho auxiliar do localStorage das telas de relatorios/os_chamados, que já são gated por
// elas mesmas) — sempre disponível pra qualquer empresa, qualquer que seja o módulo contratado.

// bate só no prefixo inteiro (o próximo caractere tem que ser fim da string ou "/") — startsWith
// puro combinava por engano "/api/agendamento" com o prefixo "/api/agenda" (é prefixo de string,
// mas não é o mesmo caminho).
function bateComPrefixo(caminho, prefixo) {
  return caminho === prefixo || caminho.startsWith(`${prefixo}/`);
}

function moduloDaRota(regex) {
  // regex.source ainda traz os metacaracteres de âncora escapados (\^.../api\/agenda\$) — tira o
  // ^ do início e o \$ do fim antes de comparar, senão "/api/agenda" nunca bate exatamente com
  // "/api/agenda\$" (o \$ sobrando quebra a comparação exata que bateComPrefixo faz).
  const caminho = regex.source.replace(/\\\//g, '/').replace(/^\^/, '').replace(/\\?\$$/, '');
  if (PREFIXOS_PUBLICOS.some((p) => bateComPrefixo(caminho, p))) return 'publico';
  const achado = PREFIXO_MODULO.find(([prefixo]) => bateComPrefixo(caminho, prefixo));
  return achado ? achado[1] : 'nucleo';
}

module.exports = { moduloDaRota, PREFIXOS_PUBLICOS, PREFIXO_MODULO };
