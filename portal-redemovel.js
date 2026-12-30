// Campos numéricos: sem setas e imunes à roda do rato. (2026-11-30)
// As setas são um alvo pequeno colado ao campo, e a roda do rato altera o
// valor de um campo com foco enquanto se percorre a página — mudava
// quantidades sem ninguém dar por isso. Instala-se uma vez, à cabeça, para
// valer em todos os painéis, incluindo os que se desenham mais tarde.
(function () {
  function instalar() {
    if (document.getElementById('sem-roda-numerica')) return;
    var st = document.createElement('style');
    st.id = 'sem-roda-numerica';
    st.textContent =
      'input[type=number]::-webkit-outer-spin-button,' +
      'input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
      'input[type=number]{-moz-appearance:textfield;appearance:textfield}';
    document.head.appendChild(st);
  }
  if (document.head) instalar();
  else document.addEventListener('DOMContentLoaded', instalar);
  // Só um campo COM FOCO reage à roda; tirar-lhe o foco deixa a página
  // percorrer normalmente e o valor fica como estava.
  document.addEventListener('wheel', function (e) {
    var el = document.activeElement;
    if (el && el === e.target && el.tagName === 'INPUT' && el.type === 'number') el.blur();
  }, { passive: true, capture: true });
})();

const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzD855AIX6BOudkvhvF3vI11dcmcaf2j5fWWKrTUUWGbHERSY-oqu8w4qCyuo-sYk_uKw/exec';

// 2026-09-12 (Fase 1b — routing shim): o registo de ponto (e a autenticação
// que o antecede) passaram a ser servidos por um serviço Cloud Run próprio
// (cloud-run-registo-ponto/), que fala directamente com o Firestore — ver
// claude/resumo-sessao-2026-09-09.md, 40º seguimento. Tudo o que NÃO estiver
// nesta lista continua a ir para a Apps Script Web App (SCRIPT_URL), sem
// nenhuma alteração de comportamento. A lista espelha EXACTAMENTE
// ACCOES_AUTENTICACAO + ACCOES_REGISTO_PONTO em cloud-run-registo-ponto/
// lib/router.js — se uma acção for migrada de um lado, tem de ser migrada
// no outro também, ou os dois ficam a divergir silenciosamente.
const CLOUD_RUN_URL = 'https://redemovel-registo-ponto-389728721690.europe-west1.run.app';
const ACCOES_CLOUD_RUN = new Set([
  // Autenticação
  'verificarIP', 'autenticar', 'alterarPassword', 'redefinirPassword',
  // Registo de ponto (Fase 1b, v1)
  'listarLocais', 'listarColaboradores',
  'listarTurnosTipo', 'listarHorariosTipoSemanal', 'listarAtribuicoesSemana',
  'registarEntrada', 'registarSaida', 'registarPausa',
  'meuRegistoHoje', 'registosColegas', 'carregarArranqueAssiduidade',
  'listarAprovacoes', 'decidirAprovacao',
  'obterHoraServidor',
  'confirmarLeituraRegras', 'minhaConfirmacaoRegras', 'arranqueMovel', 'listarConfirmacoesRegras',
  // "Ao Vivo" / Ocupação Diária (2026-09-13)
  'ocupacaoDiaria',
  // Avisos de marcação no telemóvel — lista da equipa em Gestão (2026-12-12)
  'avisosListarEquipa',
  'feriasSaldos', 'feriasDefinirSaldo', 'listarFaltas',
  'fechoEstado', 'fecharPeriodo', 'reabrirPeriodo', 'fechosListar', 'recategorizarRegisto',
]);

// Único sítio que decide o destino de um pedido — usado tanto por api() como
// por assApi(), para as duas funções nunca poderem divergir na mesma acção.
function urlParaAccao(acao) {
  return ACCOES_CLOUD_RUN.has(acao) ? CLOUD_RUN_URL : SCRIPT_URL;
}

// 2026-09-12: simplificado — uma declaração `var` no topo do ficheiro já é,
// por si só, uma propriedade de `window` (não é um módulo), por isso não há
// necessidade de duplicar com `window.X = null` à parte.
// 2026-09-12 (2ª ronda): a verificação do visibilitychange usava
// `window.SESSION` enquanto o resto do ficheiro usa sempre `SESSION`
// directamente — hoje são a mesma coisa, mas é frágil (se este ficheiro
// alguma vez passar a `<script type="module">`, deixam de o ser, e o guard
// falha em silêncio). Unificado: usar sempre `SESSION`, nunca `window.SESSION`.
var SESSION = null;
var modalResetTarget = null;

// ═══════════════════════════════════════
//  INICIALIZAÇÃO
// ═══════════════════════════════════════
async function init() {
  setMsg('A verificar localização...');
  try {
    let ipPublico = 'desconhecido';
    try {
      // 2026-09-12: timeout — sem isto, um api.ipify.org lento/em baixo
      // (serviço externo, fora do nosso controlo) podia deixar o ecrã de
      // login preso indefinidamente à espera, antes mesmo de chegarmos à
      // Apps Script. 4s chega de sobra para um pedido tão pequeno; falhando,
      // seguimos com 'desconhecido' como já acontecia antes.
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const ipRes = await fetch('https://api.ipify.org?format=json', { signal: ctrl.signal });
      clearTimeout(t);
      if (ipRes.ok) {
        const ipData = await ipRes.json();
        ipPublico = ipData.ip;
      }
    } catch(_) {}
    const res = await api({ acao: 'verificarIP', ip: ipPublico });
    if (res.ok) {
      // Tentar restaurar sessão anterior (sobrevive a F5)
      try {
        const saved = sessionStorage.getItem('rmSession');
        if (saved) {
          const s = JSON.parse(saved);
          if (s && s.username && s.password) {
            SESSION = { ...s, ip: res.ip || 'auto', local: res.local };
            // Revalidar credenciais silenciosamente
            const rv = await api({ acao:'autenticar', ip:SESSION.ip, username:SESSION.username, password:SESSION.password });
            if (rv.ok) {
              SESSION = { ...SESSION, nome:rv.nome, role:rv.role };
              hideLoading();
              await enterDashboard();
              return;
            }
          }
        }
      } catch(_) {}
      SESSION = { ip: res.ip || 'auto', local: res.local };
      hideLoading();
      showLogin();
    } else {
      hideLoading();
      showBlocked(res.ip || '—');
    }
  } catch (err) {
    hideLoading();
    showBlocked('Erro de ligação');
  }
}

function setMsg(msg) { document.getElementById('loading-msg').textContent = msg; }
function hideLoading() { const el=document.getElementById('loading-screen'); el.style.opacity='0'; setTimeout(()=>el.style.display='none',500); }
function showLogin() { document.getElementById('login-page').style.display='flex'; }
function showBlocked(ip) { document.getElementById('blocked-screen').style.display='flex'; document.getElementById('blocked-ip-display').textContent='IP: '+ip; }

// 2026-09-12 (2ª ronda de auditoria): helper único para persistir SESSION —
// doLogin já gravava depois de autenticar, mas alterarPassword() só
// actualizava SESSION.password em memória, sem gravar. Resultado: mudar a
// password e dar F5 fazia o init() restaurar a password ANTIGA do
// sessionStorage, a revalidação falhava e o colaborador caía de volta no
// ecrã de login sem perceber porquê. Qualquer mutação de SESSION que deva
// sobreviver a F5 passa a chamar isto.
function guardarSessao() {
  try { sessionStorage.setItem('rmSession', JSON.stringify(SESSION)); } catch(_) {}
}

// ═══════════════════════════════════════
//  LOGIN
// ═══════════════════════════════════════
async function doLogin() {
  const username = document.getElementById('inp-user').value.trim().toLowerCase();
  const password = document.getElementById('inp-pass').value;
  const btn = document.getElementById('btn-login');
  const err = document.getElementById('login-error');
  if (!username || !password) { showAlert(err,'Preencha todos os campos.'); return; }
  btn.disabled=true; btn.textContent='A autenticar...'; err.style.display='none';
  try {
    const res = await api({ acao:'autenticar', ip:SESSION.ip, username, password });
    if (res.ok) { SESSION={...SESSION, username:res.username, nome:res.nome, role:res.role, password}; guardarSessao(); enterDashboard(); }
    else showAlert(err, res.erro||'Erro de autenticação.');
  } catch(e) { showAlert(err,'Erro de ligação. Tente novamente.'); }
  btn.disabled=false; btn.textContent='Entrar no Portal';
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('inp-pass').addEventListener('keydown', e => { if(e.key==='Enter') doLogin(); });
  document.getElementById('inp-user').addEventListener('keydown', e => { if(e.key==='Enter') document.getElementById('inp-pass').focus(); });
  init();

  // Auto-refresh quando o utilizador volta ao separador — só o essencial:
  // o contador de aprovações pendentes (para master/coordenador). Já não
  // volta a carregar dados inteiros da Assiduidade/Gestão a cada troca de
  // separador — isso era um consumo desnecessário para o que era pedido.
  // 2026-09-12 (3ª ronda): o `visibilitychange` do browser dispara em
  // QUALQUER regresso de foco a nível do sistema operativo (alt-tab, trocar
  // de janela/app e voltar, desbloquear o ecrã) — não exige nenhuma
  // interacção dentro da página. Para quem passa o dia a alternar entre
  // aplicações (ex.: master a trabalhar noutras janelas), isto disparava um
  // pedido `listarAprovacoes` de cada vez que o separador voltava a ficar
  // visível, mesmo sem ninguém a usar a página — mais um pedido a competir
  // pela mesma quota partilhada e pela mesma camada exec/redirect/echo já
  // identificada como frágil (ver resumo da sessão, migração Cloud Run).
  // Intervalo mínimo subido de 10 segundos para 20 minutos, a pedido do
  // Ricardo, para não sobrecarregar — um contador de aprovações pendentes
  // não precisa de estar actualizado ao segundo.
  const REFRESH_BADGE_MIN_MS = 20 * 60 * 1000; // 20 minutos
  let ultimoRefresh = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !SESSION) return;
    if (Date.now() - ultimoRefresh < REFRESH_BADGE_MIN_MS) return;
    ultimoRefresh = Date.now();
    if (SESSION.role==='master'||SESSION.role==='coordenador_lojas') carregarAprovacoesBadge();
  });
});


// ═══════════════════════════════════════
//  DASHBOARD
// ═══════════════════════════════════════
async function enterDashboard() {
  document.getElementById('login-page').style.display='none';
  document.getElementById('dashboard-page').style.display='flex';
  const initials = SESSION.nome.split(' ').map(w=>w[0]).slice(0,2).join('');
  document.getElementById('user-avatar').textContent=initials;
  document.getElementById('user-display').textContent=SESSION.nome;
  document.getElementById('user-role-display').textContent=roleLabel(SESSION.role);
  document.getElementById('perfil-avatar').textContent=initials;
  document.getElementById('perfil-nome').textContent=SESSION.nome;
  document.getElementById('perfil-role').textContent=roleLabel(SESSION.role);
  document.getElementById('perfil-local').textContent='📍 '+(SESSION.local||'—');
  buildChart(); setPageDate();

  if (SESSION.role==='master'||SESSION.role==='coordenador_lojas') {
    document.getElementById('nav-gestao').style.display='';
  }
  // Botão "💰 Controlo de Caixa" (2026-09-26) — só Master, Coordenador e
  // Assistente de Loja. Criado aqui por JS (não no HTML da Apps Script) para
  // esta funcionalidade só precisar de um commit deste ficheiro.
  atualizarBotaoCaixa();

  // Regras e RGPD (2026-09-10): confirmação de leitura obrigatória antes de
  // aceder ao resto do portal. Se ainda não confirmou a versão actual do
  // texto, verificarRegrasGate() já mostra a vista "Regras" e bloqueia a
  // navegação (ver .topbar-nav.regras-gate no CSS) — só avançamos para
  // mostrarVistaInicial() depois de confirmado (aqui, ou a partir de
  // confirmarLeituraRegras() quando o próprio colaborador confirma).
  //
  // 2026-09-12: sincronizarHoraServidor() e verificarRegrasGate() não
  // dependem uma da outra — eram 2 idas-e-voltas sequenciais ao exec da
  // Apps Script, agora em paralelo (Promise.all), o que corta a espera
  // desta parte do arranque a cerca de metade. startClock() só é chamado
  // depois de ambas resolverem, porque precisa do desvio horário que
  // sincronizarHoraServidor() calcula.
  const [, okRegras] = await Promise.all([sincronizarHoraServidor(), verificarRegrasGate()]);
  startClock();
  if (!okRegras) return;
  await mostrarVistaInicial();
}

// ═══════════════════════════════════════
//  CONTROLO DE CAIXA — entrada sem 2º login (2026-09-26)
// ═══════════════════════════════════════
// O Controlo de Caixa é uma página à parte (GitHub Pages + serviço Cloud Run
// próprio) — domínio diferente deste portal, por isso não consegue ler esta
// sessão. A passagem faz-se com um token assinado pelo próprio serviço da
// caixa: trocamos as credenciais que já temos em memória por um token
// (acção emitirTokenCaixa, válido 12h) e abrimos a página com ele depois do
// "#" (essa parte do endereço nunca é enviada a nenhum servidor). A página
// da caixa tira-o logo da barra de endereço e entra directamente.
// A permissão a sério é sempre validada no servidor da caixa — a lista
// abaixo serve só para não mostrar o botão a quem não o pode usar.
const CAIXA_API_URL = 'https://redemovel-controlo-caixa-389728721690.europe-west1.run.app';
const CAIXA_PAGINA_URL = 'https://redemovel.github.io/portal-redemovel/controlo-caixa.html';
const ROLES_CONTROLO_CAIXA = new Set(['master', 'coordenador', 'coordenador_lojas', 'assistente', 'assistente_loja']);

function temAcessoControloCaixa() {
  return !!(SESSION && ROLES_CONTROLO_CAIXA.has(String(SESSION.role || '').toLowerCase()));
}

// Cria (ou remove) o botão na barra de navegação, logo antes de "Perfil".
// Remove-o também quando alguém sem acesso entra a seguir no mesmo PC.
function atualizarBotaoCaixa() {
  const existente = document.getElementById('nav-caixa');
  if (!temAcessoControloCaixa()) { if (existente) existente.remove(); return; }
  if (existente) return;
  const lista = document.getElementById('topbar-nav-list');
  if (!lista) return;
  const btn = document.createElement('button');
  btn.className = 'nav-item';
  btn.id = 'nav-caixa';
  btn.type = 'button';
  btn.title = 'Abre o Controlo de Caixa num separador novo, já com sessão iniciada';
  btn.textContent = '💰 Controlo de Caixa';
  btn.addEventListener('click', abrirControloCaixa);
  const perfil = lista.querySelector('.nav-item[onclick*="\'perfil\'"]');
  lista.insertBefore(btn, perfil || null);
}

async function abrirControloCaixa() {
  if (!temAcessoControloCaixa() || !SESSION.username || !SESSION.password) return;
  // A janela tem de ser aberta JÁ, dentro do clique — se só a abríssemos
  // depois de receber o token (pedido assíncrono), o browser tratava-a como
  // pop-up não pedido e bloqueava-a. Abre-se vazia e navega-se a seguir.
  let janela = null;
  try { janela = window.open('', '_blank'); } catch (_) {}
  try {
    if (janela) janela.document.write('<p style="font-family:sans-serif;padding:2rem;color:#555">A abrir o Controlo de Caixa…</p>');
  } catch (_) {}
  showGlobalLoading('A abrir o Controlo de Caixa…');
  let r;
  try {
    r = await fetchComRetry(CAIXA_API_URL, { acao: 'emitirTokenCaixa', username: SESSION.username, password: SESSION.password }, 2);
  } finally {
    hideGlobalLoading();
  }
  if (!r || !r.ok || !r.token) {
    try { if (janela) janela.close(); } catch (_) {}
    alert((r && r.erro) || 'Não foi possível abrir o Controlo de Caixa.');
    return;
  }
  const url = CAIXA_PAGINA_URL + '#t=' + encodeURIComponent(r.token);
  if (janela) {
    try { janela.opener = null; } catch (_) {}
    janela.location.href = url;
  } else {
    // Pop-ups bloqueados neste browser: tenta abrir directamente; se nem
    // assim der, explica o que fazer (o token não é mostrado ao utilizador).
    const outra = window.open(url, '_blank');
    if (outra) { try { outra.opener = null; } catch (_) {} }
    else alert('O browser bloqueou a abertura do Controlo de Caixa. Permite pop-ups para o portal e clica de novo no botão.');
  }
}

// Vista inicial: a última vista guardada (F5) ou Assiduidade por defeito.
// IPs/Utilizadores/aprovações (gestaoActivar) só são pedidos quando a vista
// "Gestão" é mesmo a que vai ser mostrada — nunca adiantados "por via das
// dúvidas" para master/coordenador, porque isso disparava 2 pedidos extra
// em TODOS os logins (mesmo quando o destino era Assiduidade), logo no
// momento de maior concorrência pela quota partilhada de execuções
// simultâneas do Apps Script (ex.: várias lojas a abrir o portal à mesma
// hora) — ver 12º seguimento, 2026-09-10. Nota: havia aqui um bug antigo
// de precedência (um "if" solto a seguir a outro "if", sem "else"), que
// fazia este pré-carregamento disparar sempre que a role era
// master/coordenador e, nesses casos, "engolia" o "else if" seguinte —
// pelo que reabrir a app numa vista Gestão/Ocupação/Férias guardada (F5)
// nunca chegava a activar essa vista para essas roles. Corrigido ao mesmo
// tempo.
async function mostrarVistaInicial() {
  const savedView = sessionStorage.getItem('rmView');
  const viewInicial = (savedView && savedView !== 'regras') ? savedView : 'assiduidade';
  const navBtn = document.querySelector(`.nav-item[onclick*="'${viewInicial}'"]`);
  showView(viewInicial, navBtn);
  if (viewInicial === 'assiduidade') await assActivar();
  else if (viewInicial === 'gestao') gestaoActivar();
  else if (viewInicial === 'ocupacao') initOcupacaoDiaria();
  else if (viewInicial === 'ferias') feriasColabActivar();
}

function doLogout() {
  SESSION = SESSION ? { ip: SESSION.ip, local: SESSION.local } : null;
  ASS_ATRIB_CACHE = null; ASS_HORARIOS_CACHE = null; ASS_TURNOS_CACHE = null; ASS_EXCECOES_CACHE = []; ASS_AUSENCIAS_CACHE = [];
  try { sessionStorage.removeItem('rmSession'); sessionStorage.removeItem('rmView'); } catch(_) {}
  document.getElementById('dashboard-page').style.display='none';
  document.getElementById('inp-user').value='';
  document.getElementById('inp-pass').value='';
  showLogin();
}

function showView(id, btn) {
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-'+id).classList.add('active');
  if (btn) { document.querySelectorAll('.nav-item:not(.soon)').forEach(n=>n.classList.remove('active')); btn.classList.add('active'); }
  try { sessionStorage.setItem('rmView', id); } catch(_) {}
  // 2026-11-21: Dashboard de Atividade dos Assistentes (fim deste ficheiro).
  if (id==='dashboard') { try { dashboardActivar(); } catch(e) { console.error('dashboard:', e); } }
  else if (typeof DASH_ESTADO !== 'undefined') DASH_ESTADO.forcado = false;
}

// ═══════════════════════════════════════
//  GESTÃO — IPs
// ═══════════════════════════════════════

function renderIPs(ips) {
  document.getElementById('ip-atual-gestao').textContent=SESSION.ip;
  const lista=document.getElementById('lista-ips'); lista.innerHTML='';
  ips.forEach(item=>{
    const div=document.createElement('div'); div.className='ip-item';
    const isAtual=item.ip===SESSION.ip;
    const localAttr = String(item.local ?? '').replace(/'/g,"\\'"), ipAttr = String(item.ip ?? '').replace(/'/g,"\\'");
    div.innerHTML=`<div class="ip-info"><div class="ip-local">${esc(item.local)}</div><div class="ip-addr">${esc(item.ip)}</div></div>${item.fixo?'<span class="ip-badge fixo">Fixo</span>':''}${isAtual?'<span class="ip-badge atual">Este PC</span>':''}${!item.fixo&&item.ativo?`<button class="btn-sm danger" onclick="desativarIP('${ipAttr}','${localAttr}')">Desativar</button>`:''}${!item.ativo?'<span style="font-size:0.7rem;color:var(--danger);font-weight:600;">Inativo</span>':''}`;
    lista.appendChild(div);
  });
}

async function carregarIPs() {
  const res=await api({acao:'listarIPs',ip:SESSION.ip,username:SESSION.username,password:SESSION.password});
  if (!res.ok) return;
  renderIPs(res.ips);
}

async function adicionarIP() {
  const local=document.getElementById('novo-ip-local').value.trim(), ip=document.getElementById('novo-ip-addr').value.trim(), fixo=document.getElementById('novo-ip-fixo').value==='true';
  const err=document.getElementById('ip-error'), suc=document.getElementById('ip-success');
  err.style.display='none'; suc.style.display='none';
  if (!local||!ip) { showAlert(err,'Preencha o local e o IP.'); return; }
  const res=await api({acao:'adicionarIP',ip:SESSION.ip,username:SESSION.username,password:SESSION.password,local,novoIP:ip,fixo});
  if (res.ok) { showAlert(suc,res.mensagem); document.getElementById('novo-ip-local').value=''; document.getElementById('novo-ip-addr').value=''; await carregarIPs(); }
  else showAlert(err,res.erro);
}

async function desativarIP(ipAlvo, local) {
  if (!confirm(`Desativar o IP de "${local}" (${ipAlvo})?`)) return;
  const err=document.getElementById('ip-error'), suc=document.getElementById('ip-success');
  err.style.display='none'; suc.style.display='none';
  const res=await api({acao:'desativarIP',ip:SESSION.ip,username:SESSION.username,password:SESSION.password,ipAlvo});
  if (res.ok) { showAlert(suc,res.mensagem); await carregarIPs(); } else showAlert(err,res.erro);
}

// ═══════════════════════════════════════
//  GESTÃO — UTILIZADORES
// ═══════════════════════════════════════
function renderUtilizadores(utilizadores) {
  const lista=document.getElementById('lista-users'); lista.innerHTML='';
  utilizadores.forEach(u=>{
    const div=document.createElement('div'); div.className='user-item';
    const userAttr = String(u.username ?? '').replace(/'/g,"\\'");
    const nomeAttr = String(u.nome ?? '').replace(/'/g,"\\'");
    const podeEditar = u.username !== SESSION.username; // ninguém edita a própria conta por aqui (ver editarUtilizador)
    const botoes = [];
    if (u.ativo) botoes.push(`<button class="btn-sm teal" onclick="abrirResetPass('${userAttr}')">🔑 Reset</button>`);
    // 2026-09-13: "Editar" cobre nome, perfil e activo/inactivo — incluindo
    // reactivar quem foi desativado (antes não havia forma nenhuma de o fazer
    // pelo portal; só editando o campo directamente no Firestore).
    if (podeEditar) botoes.push(`<button class="btn-sm" onclick="abrirEditarUser('${userAttr}','${nomeAttr}','${u.role}',${u.ativo?'true':'false'})">✎ Editar</button>`);
    if (u.ativo && podeEditar) botoes.push(`<button class="btn-sm danger" onclick="desativarUser('${userAttr}')">Desativar</button>`);
    // Classe do badge sempre em minúsculas — a coluna "role" em produção não é
    // consistente (Assistente_loja, Vendas_Empresariais, Backoffice, AC), mas
    // as classes CSS .role-badge.* são todas minúsculas (ver equipa-redemovel-v3.html).
    div.innerHTML=`<div class="user-info"><div class="user-name-g">${esc(u.nome)}</div><div class="user-meta">@${esc(u.username)}</div></div><span class="role-badge ${esc(String(u.role||'').toLowerCase())}">${roleLabel(u.role)}</span>${botoes.join('')}${u.ativo?'':'<span style="font-size:0.7rem;color:var(--danger);font-weight:600;">Inativo</span>'}`;
    lista.appendChild(div);
  });
}

async function carregarUtilizadores() {
  const res=await api({acao:'listarUtilizadores',ip:SESSION.ip,username:SESSION.username,password:SESSION.password});
  if (!res.ok) return;
  renderUtilizadores(res.utilizadores);
}

async function criarUtilizador() {
  const username=document.getElementById('nu-username').value.trim().toLowerCase(), nome=document.getElementById('nu-nome').value.trim(), password=document.getElementById('nu-pass').value, role=document.getElementById('nu-role').value;
  const err=document.getElementById('user-error'), suc=document.getElementById('user-success');
  err.style.display='none'; suc.style.display='none';
  if (!username||!nome||!password) { showAlert(err,'Preencha todos os campos.'); return; }
  const res=await api({acao:'criarUtilizador',ip:SESSION.ip,username:SESSION.username,password:SESSION.password,novoUser:{username,nome,password,role}});
  if (res.ok) { showAlert(suc,res.mensagem); document.getElementById('nu-username').value=''; document.getElementById('nu-nome').value=''; document.getElementById('nu-pass').value=''; await carregarUtilizadores(); }
  else showAlert(err,res.erro);
}

async function desativarUser(usernameAlvo) {
  if (!confirm(`Desativar o utilizador "${usernameAlvo}"?`)) return;
  const err=document.getElementById('user-error'), suc=document.getElementById('user-success');
  err.style.display='none'; suc.style.display='none';
  const res=await api({acao:'desativarUtilizador',ip:SESSION.ip,username:SESSION.username,password:SESSION.password,usernameAlvo});
  if (res.ok) { showAlert(suc,res.mensagem); await carregarUtilizadores(); } else showAlert(err,res.erro);
}

function abrirResetPass(username) {
  modalResetTarget=username; document.getElementById('modal-reset-user').textContent=username;
  document.getElementById('modal-nova-pass').value=''; document.getElementById('modal-pass-error').style.display='none';
  document.getElementById('modal-reset-pass').classList.add('open');
}

async function confirmarResetPass() {
  const passwordNova=document.getElementById('modal-nova-pass').value, err=document.getElementById('modal-pass-error');
  err.style.display='none';
  if (!passwordNova||passwordNova.length<6) { showAlert(err,'Mínimo 6 caracteres.'); return; }
  const res=await api({acao:'redefinirPassword',ip:SESSION.ip,master:SESSION.username,passwordMaster:SESSION.password,username:modalResetTarget,passwordNova});
  if (res.ok) { closeModal('modal-reset-pass'); alert('Password redefinida com sucesso.'); } else showAlert(err,res.erro);
}

// 2026-09-13 — os 6 perfis realmente usados em produção (ver editarUtilizador
// em Codigo.gs), com a grafia exacta tal como está guardada no Firestore.
// Coordenador de lojas pode atribuir qualquer perfil excepto Master.
const PERFIS_TODOS = [
  { value: 'Assistente_loja', label: 'Assistente de Loja' },
  { value: 'Vendas_Empresariais', label: 'Vendas Empresariais' },
  { value: 'Backoffice', label: 'Backoffice' },
  { value: 'AC', label: 'Ar Condicionado' },
  { value: 'coordenador_lojas', label: 'Coordenador Lojas' },
  { value: 'master', label: 'Master' },
];
function opcoesPerfilEditar(roleAtual) {
  let lista = SESSION.role === 'master' ? PERFIS_TODOS.slice() : PERFIS_TODOS.filter(p => p.value !== 'master');
  // Rede de segurança: se o perfil actual do utilizador não bater certo com
  // nenhuma das opções (grafia inesperada nos dados), mostra-o na mesma como
  // primeira opção em vez de o modal ficar em branco sem seleção nenhuma.
  if (roleAtual && !lista.some(p => p.value === roleAtual)) {
    lista = [{ value: roleAtual, label: roleAtual + ' (perfil desconhecido)' }, ...lista];
  }
  return lista.map(p => `<option value="${p.value}">${p.label}</option>`).join('');
}

let modalEditarTarget = null;
function abrirEditarUser(username, nomeAtual, roleAtual, ativoAtual) {
  modalEditarTarget = username;
  document.getElementById('modal-editar-user-titulo').textContent = 'Editar — @' + username;
  document.getElementById('me-nome').value = nomeAtual;
  document.getElementById('me-role').innerHTML = opcoesPerfilEditar(roleAtual);
  document.getElementById('me-role').value = roleAtual;
  document.getElementById('me-ativo').checked = !!ativoAtual;
  document.getElementById('modal-editar-error').style.display = 'none';
  document.getElementById('modal-editar-user').classList.add('open');
}

async function confirmarEditarUser() {
  const nome=document.getElementById('me-nome').value.trim(), role=document.getElementById('me-role').value, ativo=document.getElementById('me-ativo').checked;
  const err=document.getElementById('modal-editar-error');
  err.style.display='none';
  if (!nome) { showAlert(err,'Nome não pode ficar vazio.'); return; }
  const res=await api({acao:'editarUtilizador',ip:SESSION.ip,username:SESSION.username,password:SESSION.password,usernameAlvo:modalEditarTarget,alteracoes:{nome,role,ativo}});
  if (res.ok) { closeModal('modal-editar-user'); await carregarUtilizadores(); } else showAlert(err,res.erro);
}

function closeModal(id) { document.getElementById(id).classList.remove('open'); }

// ═══════════════════════════════════════
//  PERFIL
// ═══════════════════════════════════════
async function alterarPassword() {
  const passAtual=document.getElementById('pass-atual').value, passNova=document.getElementById('pass-nova').value, passConfirm=document.getElementById('pass-confirm').value;
  const err=document.getElementById('pass-error'), suc=document.getElementById('pass-success');
  err.style.display='none'; suc.style.display='none';
  if (!passAtual||!passNova||!passConfirm) { showAlert(err,'Preencha todos os campos.'); return; }
  if (passNova!==passConfirm) { showAlert(err,'As passwords não coincidem.'); return; }
  if (passNova.length<6) { showAlert(err,'Mínimo 6 caracteres.'); return; }
  const res=await api({acao:'alterarPassword',ip:SESSION.ip,username:SESSION.username,passwordAtual:passAtual,passwordNova:passNova});
  if (res.ok) { SESSION.password=passNova; guardarSessao(); showAlert(suc,'Password alterada com sucesso!'); document.getElementById('pass-atual').value=''; document.getElementById('pass-nova').value=''; document.getElementById('pass-confirm').value=''; }
  else showAlert(err,res.erro);
}

// ═══════════════════════════════════════
//  UTILITÁRIOS GERAIS
// ═══════════════════════════════════════
let _loadingCount = 0;
function showGlobalLoading(msg) {
  _loadingCount++;
  document.getElementById('global-loading-text').textContent = msg || 'A processar…';
  document.getElementById('global-loading').classList.add('active');
  document.body.classList.add('is-loading');
}
function hideGlobalLoading() {
  _loadingCount = Math.max(0, _loadingCount - 1);
  if (_loadingCount === 0) {
    document.getElementById('global-loading').classList.remove('active');
    document.body.classList.remove('is-loading');
  }
}
// Envolve o fetch com repetições automáticas e silenciosas — cobre pedidos que
// falham na rede, voltam com status de erro, ou vêm com corpo inválido (não-JSON).
// Não resolve a causa (limite de execuções simultâneas do Apps Script — mais
// apertado em contas Google pessoais do que em contas Workspace), mas evita que
// o colaborador veja um erro por causa de uma falha pontual e transitória.
// 2026-09-11, investigação de erros CORS/ERR_FAILED reportados pelo Ricardo:
// confirmado no registo de Execuções da Apps Script que o servidor está sempre
// a concluir sem erro nenhum — o pedido falhado nem chega a aparecer lá, porque
// é rejeitado na própria rede quando várias lojas/pessoas pedem ao mesmo tempo
// (visto no registo: várias chamadas doPost no mesmo segundo exacto). Subido de
// 2 para 3 tentativas, com um espaçamento maior e crescente entre elas (em vez
// de um valor fixo), para dar mais hipótese de apanhar uma janela livre quando
// o portal está a ser usado por várias lojas em simultâneo.
// 2026-09-12 (2ª ronda de auditoria, REVERTIDO no mesmo dia): tinha sido
// acrescentado aqui um timeout por tentativa (AbortController), a sugestão da
// auditoria para o caso de uma tentativa ficar pendurada para sempre sem
// resposta nenhuma. Com dados reais de produção do Ricardo (2 incidentes no
// mesmo dia, o 2º depois de já ter subido o valor de 15s para 40s a tentar
// corrigir o 1º), ficou claro que essa premissa não correspondia à realidade
// desta Apps Script: não há tentativas presas para sempre, há respostas
// legítimas e lentas — 8s, 14s, até 30s sob a mesma saturação de execuções
// simultâneas já documentada — que o timeout interrompia mesmo antes de
// chegarem. E abortar do lado do browser NÃO cancela a execução do lado da
// Apps Script — essa continua a correr e a ocupar a mesma quota partilhada —
// pelo que cada aborto seguido de nova tentativa só somava mais um pedido a
// competir pela mesma quota, piorando precisamente o problema que já
// vínhamos a combater há semanas. Revertido para esperar sem limite de tempo,
// como sempre foi antes desta ronda de auditoria — o backoff exponencial
// entre tentativas (abaixo) mantém-se, é inofensivo e ajuda a espaçar
// tentativas sucessivas. Para a lentidão em si, a única correcção que ajuda
// de facto é do lado da quota (ver 26º seguimento — conta Google Workspace
// vs pessoal), não um timeout no cliente.
async function fetchComRetry(url, payload, tentativas) {
  tentativas = tentativas || 3;
  let ultimoErro = 'Sem resposta do servidor.';
  for (let i = 0; i < tentativas; i++) {
    try {
      const res = await fetch(url, {method:'POST', body: JSON.stringify(payload)});
      if (!res.ok) { ultimoErro = 'Erro do servidor (HTTP '+res.status+').'; }
      else {
        const texto = await res.text();
        try { return JSON.parse(texto); }
        catch(_) { ultimoErro = 'Resposta inválida do servidor.'; }
      }
    } catch(e) {
      ultimoErro = 'Falha de ligação.';
    }
    if (i < tentativas - 1) {
      const base = 800 * Math.pow(2, i); // 800, 1600, 3200…
      await new Promise(r => setTimeout(r, base + Math.random()*400));
    }
  }
  return {ok:false, erro: ultimoErro + ' Tenta novamente.'};
}

async function api(payload) {
  showGlobalLoading();
  try {
    return await fetchComRetry(urlParaAccao(payload.acao), payload, 3);
  } finally {
    hideGlobalLoading();
  }
}
function roleLabel(role) { return {master:'Master',coordenador_lojas:'Coordenador Lojas',assistente_loja:'Assistente de Loja',Assistente_loja:'Assistente de Loja',Vendas_Empresariais:'Vendas Empresariais',Backoffice:'Backoffice',AC:'Ar Condicionado'}[role]||role; }
function showAlert(el,msg) { el.textContent=msg; el.style.display='block'; }
// 2026-09-12 (2ª ronda de auditoria) — item crítico de segurança: o ficheiro
// injecta em várias tabelas/cartões (innerHTML) valores que vêm do
// backend/Sheets e, nalguns casos, foram escritos directamente por um
// colaborador (ex.: motivo/justificativa ao registar fora de baliza ou ao
// pedir hora extra — texto livre que aparece depois no cartão de Aprovações,
// visto pelo master/coordenador). Sem escape, um nome ou motivo com
// "<img src=x onerror=...>" corre no browser de quem o vir a seguir — um
// vector de XSS armazenado trivial. esc() escapa os 5 caracteres que
// importam para innerHTML; usar sempre que se interpola texto vindo do
// servidor (nome, local, motivo, username, etc.) dentro de innerHTML.
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
let _GLOBAL_OFFSET = 0;
async function sincronizarHoraServidor() {
  try {
    const r = await assApi({acao:'obterHoraServidor'});
    if (r.ok) _GLOBAL_OFFSET = r.timestamp - Date.now();
  } catch(_) {}
}
function startClock() {
  const tick = () => {
    const now = new Date(Date.now() + _GLOBAL_OFFSET);
    document.getElementById('clock').textContent = now.toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  };
  tick();
  setInterval(tick, 1000);
}
function setPageDate() { if (!document.getElementById('page-date')) return; document.getElementById('page-date').textContent=new Date().toLocaleDateString('pt-PT',{weekday:'long',year:'numeric',month:'long',day:'numeric'}); }
function buildChart() {
  const data=[{day:'Seg',val:9800},{day:'Ter',val:11200},{day:'Qua',val:15800},{day:'Qui',val:8400},{day:'Sex',val:13200},{day:'Sáb',val:10600},{day:'Hj',val:12480}];
  const max=Math.max(...data.map(d=>d.val));
  const container=document.getElementById('chart-bars'); if (!container) return; container.innerHTML='';
  data.forEach((d,i)=>{ const pct=Math.round((d.val/max)*80); const wrap=document.createElement('div'); wrap.className='chart-bar-wrap'; const bar=document.createElement('div'); bar.className='chart-bar'+(i===data.length-1?' active':''); bar.style.height=pct+'%'; bar.title=`€ ${d.val.toLocaleString('pt-PT')}`; const label=document.createElement('span'); label.className='chart-label'; label.textContent=d.day; bar.appendChild(label); wrap.appendChild(bar); container.appendChild(wrap); });
}

// ═══════════════════════════════════════
//  ASSIDUIDADE
// ═══════════════════════════════════════
// 2026-09-12: era o mesmo URL escrito 2ª vez neste ficheiro (mantido como
// nome à parte por legibilidade — usado nas chamadas de Assiduidade/Gestão
// — mas apontando sempre para o mesmo SCRIPT_URL, para só haver 1 sítio a
// actualizar se a implantação da Apps Script alguma vez mudar de URL).
const ASS_URL = SCRIPT_URL;
let ASS_REGISTO_HOJE = null;
let ASS_COLEGAS_CACHE = [];
let ASS_LOCAL_ID = null;
let ASS_TURNO_ID = null;
let ASS_CLOCK_OK = false;
let ASS_ATRIB_CACHE = null;    // todas as atribuições do próprio utilizador (todas as semanas) — evita repetir o pedido em assCarregarProximosDias
let ASS_HORARIOS_CACHE = null; // todos os horários tipo semanais
let ASS_TURNOS_CACHE = null;   // todos os turnos tipo
// 2026-12-30: exceções do dia (trocas, folgas, tardes dispensadas) e ausências
// aprovadas do próprio, de hoje em diante — vêm no carregarArranqueAssiduidade.
let ASS_EXCECOES_CACHE = [];
let ASS_AUSENCIAS_CACHE = [];
const ASS_TIPO_AUSENCIA = { ferias: '🏖 Férias', baixa_medica: '🏥 Baixa médica', licenca: '📄 Licença', outro: '❓ Ausência' };

async function assApi(payload) {
  const msgs = {
    registarEntrada:'A registar entrada…', registarSaida:'A registar saída…',
    registarPausa:'A registar pausa…', gantSemanal:'A carregar Gantt…',
    listarHorariosTipoSemanal:'A carregar horários…', atribuirSemana:'A atribuir semana…',
    listarFerias:'A carregar férias…', mapaMenusal:'A carregar mapa…',
    listarAprovacoes:'A carregar aprovações…'
  };
  // Período fechado (Gestão → Fecho do mês): não deixa alterar datas desse período.
  if (typeof fechoVerificarAccao === 'function' && SESSION && (SESSION.role === 'master' || /coord/i.test(SESSION.role || ''))) {
    const bloqueio = await fechoVerificarAccao(payload);
    if (bloqueio) { alert(bloqueio); return { ok: false, erro: bloqueio }; }
  }
  showGlobalLoading(msgs[payload.acao] || 'A processar…');
  try {
    return await fetchComRetry(urlParaAccao(payload.acao), {...payload,username:SESSION.username,password:SESSION.password}, 3);
  } finally {
    hideGlobalLoading();
  }
}

async function assIniciar() {
  // Iniciar relógio imediatamente — não bloqueia
  document.getElementById('ass-data').textContent=new Date().toLocaleDateString('pt-PT',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  if (!ASS_CLOCK_OK) {
    ASS_CLOCK_OK = true;
    let _offset = _GLOBAL_OFFSET;
    const tick = () => {
      const now = new Date(Date.now() + _offset);
      document.getElementById('ass-relogio').textContent = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
      document.getElementById('ass-data2').textContent = now.toLocaleDateString('pt-PT',{weekday:'long',day:'numeric',month:'long'});
    };
    tick();
    setInterval(tick, 1000);
  }

  // Calcular segunda-feira da semana de hoje
  const dt = new Date();
  const dow = dt.getDay();
  const segDt = new Date(dt);
  segDt.setDate(segDt.getDate() - ((dow + 6) % 7));
  const semanaInicio = segDt.getFullYear()+'-'+String(segDt.getMonth()+1).padStart(2,'0')+'-'+String(segDt.getDate()).padStart(2,'0');
  const CAMPOS_DIA = ['turnoDom','turnoSeg','turnoTer','turnoQua','turnoQui','turnoSex','turnoSab'];
  const campoDia = CAMPOS_DIA[dt.getDay()];

  // FASE 1 — tudo o que é crítico para o botão de ponto, numa ÚNICA chamada agregada ao
  // backend (em vez de 5 pedidos HTTP separados). Reduz o pico de pedidos simultâneos no
  // arranque — era a causa principal da lentidão sentida no login e troca de vista.
  const rArranque = await assApi({acao:'carregarArranqueAssiduidade', semanaInicio});
  const rAtrib   = {ok: rArranque.ok, atribuicoes: rArranque.atribuicoes || []};
  const rHorTipo = {ok: rArranque.ok, horarios: rArranque.horarios || []};
  const rTurnos  = {ok: rArranque.ok, turnos: rArranque.turnos || []};
  const rLoc     = {ok: rArranque.ok, locais: rArranque.locais || []};
  const rMeu     = {ok: rArranque.ok, registo: rArranque.registoHoje || null};
  if (rArranque.ok) {
    ASS_EXCECOES_CACHE = rArranque.excecoes || [];
    ASS_AUSENCIAS_CACHE = rArranque.ausencias || [];
    (rArranque.turnosExcecoes || []).forEach(t => { if (!rTurnos.turnos.some(x => x.id === t.id)) rTurnos.turnos.push(t); });
  }

  // Guardar em cache para reutilização (assCarregarProximosDias, assCarregarMaisDias)
  if (rAtrib.ok)   ASS_ATRIB_CACHE = rAtrib.atribuicoes;
  if (rHorTipo.ok) ASS_HORARIOS_CACHE = rHorTipo.horarios;
  if (rTurnos.ok)  ASS_TURNOS_CACHE = rTurnos.turnos;

  // Resolver turno e local de HOJE a partir das atribuições
  ASS_LOCAL_ID = null;
  ASS_TURNO_ID = null;
  if (rAtrib.ok && rAtrib.atribuicoes.length) {
    const atribHoje = rAtrib.atribuicoes.find(a => String(a.semanaInicio).slice(0,10) === semanaInicio);
    if (atribHoje) {
    ASS_LOCAL_ID = atribHoje.localId;
    if (rHorTipo.ok) {
      const horario = rHorTipo.horarios.find(h => h.id === atribHoje.horarioTipoId);
      if (horario) {
        const turnoIdHoje = horario[campoDia];
        if (turnoIdHoje) ASS_TURNO_ID = turnoIdHoje;
      }
    }
    // O local do turno do dia tem prioridade sobre o local da atribuição semanal
    if (ASS_TURNO_ID && rTurnos.ok) {
      const turnoHoje = rTurnos.turnos.find(t => t.id === ASS_TURNO_ID);
      if (turnoHoje && turnoHoje.localId) ASS_LOCAL_ID = turnoHoje.localId;
    }
    }
  }

  // Exceção de hoje (troca a pedido, folga, tarde dispensada) prevalece sobre
  // o horário semanal — é a mesma regra que o servidor usa no registo.
  let ASS_FOLGA_HOJE_POR_EXCECAO = false;
  const dHoje = dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0');
  const excHoje = ASS_EXCECOES_CACHE.find(e => e.data === dHoje);
  if (excHoje) {
    const t = excHoje.turnoTipoId ? rTurnos.turnos.find(x => x.id === excHoje.turnoTipoId) : null;
    if (t && Number(t.fimMin) > Number(t.inicioMin)) { ASS_TURNO_ID = t.id; ASS_LOCAL_ID = excHoje.localId || t.localId || ASS_LOCAL_ID; }
    else { ASS_TURNO_ID = null; ASS_FOLGA_HOJE_POR_EXCECAO = true; if (excHoje.localId) ASS_LOCAL_ID = excHoje.localId; }
  }

  // Fallback: se não houver atribuição, usar 1º local
  if (!ASS_LOCAL_ID && rLoc.ok && rLoc.locais.length) ASS_LOCAL_ID = rLoc.locais[0].id;

  // Se já existe registo de hoje noutro local (ex: entrada manual), esse local prevalece
  const meuRegistoHoje = (rMeu.ok && rMeu.registo) ? rMeu.registo : null;
  if (meuRegistoHoje && meuRegistoHoje.localId) ASS_LOCAL_ID = meuRegistoHoje.localId;
  ASS_REGISTO_HOJE = meuRegistoHoje;

  // Cache de locais e mostrar nome
  if (rLoc.ok) {
    LOCAIS_CACHE = rLoc.locais;
    const local = rLoc.locais.find(l=>l.id===ASS_LOCAL_ID);
    document.getElementById('ass-local-nome').textContent = local?.nome || '—';
  }

  // Mostrar nome do turno previsto (sem nova chamada API — usa rTurnos)
  if (ASS_TURNO_ID && rTurnos.ok) {
    const turno = rTurnos.turnos.find(t => t.id === ASS_TURNO_ID);
    if (turno) {
      const pausas = [turno.pausa1Label, turno.pausa2Label, turno.pausa3Label].filter(Boolean);
      document.getElementById('ass-turno').textContent = `${turno.nome}: ${minParaHora(turno.inicioMin)}–${minParaHora(turno.fimMin)}${pausas.length?' · '+pausas.join(', '):''}`;
    } else {
      document.getElementById('ass-turno').textContent = 'Sem turno atribuído';
    }
  } else {
    document.getElementById('ass-turno').textContent = ASS_FOLGA_HOJE_POR_EXCECAO ? 'Folga (alteração ao horário)' : 'Sem turno atribuído';
  }
  if (excHoje && !ASS_FOLGA_HOJE_POR_EXCECAO && ASS_TURNO_ID) document.getElementById('ass-turno').textContent = '⚡ ' + document.getElementById('ass-turno').textContent;

  // Botão de ponto disponível JÁ — não espera pela lista de colegas (era o gargalo antigo)
  assAtualizarUI();

  // FASE 2 — em segundo plano, não bloqueia o botão: colegas + os meus últimos registos
  assApi({acao:'registosColegas', localId: ASS_LOCAL_ID}).then(rRegistos => {
    if (rRegistos.ok) {
      ASS_COLEGAS_CACHE = rRegistos.registos;
      assMostrarMeusRegistos();
      assPopularFiltroColegas();
      assFiltraColegas();
    } else {
      const msgErro = `<div style="text-align:center;padding:1rem;color:var(--danger);font-size:.82rem">Erro ao carregar. <a onclick="assIniciar()" style="cursor:pointer;text-decoration:underline">Tentar novamente</a></div>`;
      document.getElementById('ass-meus-registos').innerHTML = msgErro;
      document.getElementById('ass-colegas-lista').innerHTML = msgErro;
    }
  });

  // FASE 3 — Próximos turnos (não bloqueia UI). Já temos rAtrib, rHorTipo, rTurnos em cache.
  ASS_DIAS_MOSTRADOS = 7;
  assCarregarProximosDias();
}

// 2026-09-12 (2ª ronda de auditoria): assMinParaHora era idêntica a
// minParaHora (definida mais abaixo) — mesma lógica, só a sintaxe (template
// string vs concatenação) diferia. Removida; usar sempre minParaHora().
// assMinParaHoraH, apesar do nome parecido, NÃO é duplicada de
// minParaHoraH — arredonda ao número de horas inteiro (com tolerância de 5
// min) e mostra só "Xh", enquanto minParaHoraH mostra minutos exactos
// ("Xh30m"). São usadas em sítios diferentes de propósito; mantidas as duas.
function assMinParaHoraH(min) {
  const m = Number(min);
  const h = Math.floor(m/60);
  const restoMin = m - h*60;
  return ((60 - restoMin) <= 5 ? h + 1 : h) + 'h';
}
function assDataHoje() { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function assFormatarData(str) { if(!str) return '—'; let s=(str instanceof Date)?str.toISOString():String(str); s=s.slice(0,10); const [a,m,d]=s.split('-'); if(!a||!m||!d) return String(str); return `${d}/${m}/${a}`; }function assIniciais(nome) { if(!nome) return '?'; return nome.split(' ').slice(0,2).map(p=>p[0]).join('').toUpperCase(); }

async function assCarregarPonto() {
  // Rápido: só o meu próprio registo de hoje, para os botões reagirem já
  const r=await assApi({acao:'meuRegistoHoje'});
  if (r.ok) ASS_REGISTO_HOJE = r.registo || null;
  assAtualizarUI();

  // Em segundo plano — não atrasa a confirmação do ponto
  assApi({acao:'registosColegas',localId:ASS_LOCAL_ID}).then(rColegas => {
    if (rColegas.ok) {
      ASS_COLEGAS_CACHE = rColegas.registos;
      assMostrarMeusRegistos();
      assPopularFiltroColegas();
      assFiltraColegas();
    } else {
      const msgErro = `<div style="text-align:center;padding:1rem;color:var(--danger);font-size:.82rem">Erro ao carregar. <a onclick="assCarregarPonto()" style="cursor:pointer;text-decoration:underline">Tentar novamente</a></div>`;
      document.getElementById('ass-meus-registos').innerHTML = msgErro;
      document.getElementById('ass-colegas-lista').innerHTML = msgErro;
    }
  });
}

// assConfirmarSaida — modal de confirmação antes de registar saída
function assConfirmarSaida() {
  return new Promise(resolve => {
    // Criar overlay
    const overlay = document.createElement('div');
    overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem';
    overlay.innerHTML=`
      <div style="background:var(--card-bg);border-radius:14px;padding:1.5rem;max-width:320px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,.3);text-align:center">
        <div style="font-size:2rem;margin-bottom:.5rem">⏹</div>
        <div style="font-weight:700;font-size:1rem;margin-bottom:.4rem;color:var(--text-main)">Registar Saída?</div>
        <div style="font-size:.85rem;color:var(--text-muted);margin-bottom:1.25rem">Esta acção é irreversível.<br>Confirmas que terminaste o teu turno?</div>
        <div style="display:flex;gap:.75rem;justify-content:center">
          <button id="conf-saida-nao" style="flex:1;padding:.55rem;border-radius:8px;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-weight:600;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Cancelar</button>
          <button id="conf-saida-sim" style="flex:1;padding:.55rem;border-radius:8px;border:none;background:#E8000D;color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Confirmar Saída</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    document.getElementById('conf-saida-sim').onclick = () => { document.body.removeChild(overlay); resolve(true); };
    document.getElementById('conf-saida-nao').onclick = () => { document.body.removeChild(overlay); resolve(false); };
    overlay.onclick = (e) => { if(e.target===overlay){ document.body.removeChild(overlay); resolve(false); } };
  });
}

// Perguntado só quando a saída acontece mais de 30 min depois da hora prevista.
// Devolve {pedir:boolean, justificacao:string}.
function assPerguntarHoraExtra() {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem';
    overlay.innerHTML=`
      <div style="background:var(--card-bg);border-radius:14px;padding:1.5rem;max-width:340px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,.3)">
        <div style="text-align:center;font-size:2rem;margin-bottom:.5rem">⏰</div>
        <div style="font-weight:700;font-size:1rem;margin-bottom:.4rem;color:var(--text-main);text-align:center">Estás a sair mais tarde do que o previsto</div>
        <div style="font-size:.85rem;color:var(--text-muted);margin-bottom:1rem;text-align:center">Queres pedir ao coordenador o reconhecimento deste tempo extra?</div>
        <textarea id="extra-justif" class="form-input" rows="2" placeholder="Justificação (obrigatória para pedir)" style="width:100%;box-sizing:border-box;margin-bottom:.5rem;resize:vertical"></textarea>
        <div id="extra-err" style="display:none;color:var(--danger);font-size:.75rem;margin-bottom:.75rem;text-align:center">Justificação obrigatória para pedir hora extra.</div>
        <div style="display:flex;gap:.75rem;justify-content:center">
          <button id="extra-nao" style="flex:1;padding:.55rem;border-radius:8px;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-weight:600;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Não pedir</button>
          <button id="extra-sim" style="flex:1;padding:.55rem;border-radius:8px;border:none;background:var(--teal);color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Pedir hora extra</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const fechar = (resultado) => { document.body.removeChild(overlay); resolve(resultado); };
    document.getElementById('extra-sim').onclick = () => {
      const justif = document.getElementById('extra-justif').value.trim();
      if (!justif) { document.getElementById('extra-err').style.display='block'; return; }
      fechar({pedir:true, justificacao:justif});
    };
    document.getElementById('extra-nao').onclick = () => fechar({pedir:false, justificacao:''});
    overlay.onclick = (e) => { if(e.target===overlay) fechar({pedir:false, justificacao:''}); };
  });
}

// assPerguntarEntradaAntecipada — espelho de assPerguntarHoraExtra, mas para chegada
// com 30+ min de antecedência em vez de saída tardia
function assPerguntarEntradaAntecipada(minutosAntecedencia) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem';
    overlay.innerHTML=`
      <div style="background:var(--card-bg);border-radius:14px;padding:1.5rem;max-width:340px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,.3)">
        <div style="text-align:center;font-size:2rem;margin-bottom:.5rem">⏰</div>
        <div style="font-weight:700;font-size:1rem;margin-bottom:.4rem;color:var(--text-main);text-align:center">Estás a entrar ${minutosAntecedencia} min antes do previsto</div>
        <div style="font-size:.85rem;color:var(--text-muted);margin-bottom:1rem;text-align:center">Queres pedir ao coordenador o reconhecimento deste tempo extra? Se não pedires, fica registada a hora do horário.</div>
        <textarea id="extra-entrada-justif" class="form-input" rows="2" placeholder="Justificação (obrigatória para pedir)" style="width:100%;box-sizing:border-box;margin-bottom:.5rem;resize:vertical"></textarea>
        <div id="extra-entrada-err" style="display:none;color:var(--danger);font-size:.75rem;margin-bottom:.75rem;text-align:center">Justificação obrigatória para pedir tempo extra.</div>
        <div style="display:flex;gap:.75rem;justify-content:center">
          <button id="extra-entrada-nao" style="flex:1;padding:.55rem;border-radius:8px;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-weight:600;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Não pedir</button>
          <button id="extra-entrada-sim" style="flex:1;padding:.55rem;border-radius:8px;border:none;background:var(--teal);color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Pedir tempo extra</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const fechar = (resultado) => { document.body.removeChild(overlay); resolve(resultado); };
    document.getElementById('extra-entrada-sim').onclick = () => {
      const justif = document.getElementById('extra-entrada-justif').value.trim();
      if (!justif) { document.getElementById('extra-entrada-err').style.display='block'; return; }
      fechar({pedir:true, justificacao:justif});
    };
    document.getElementById('extra-entrada-nao').onclick = () => fechar({pedir:false, justificacao:''});
    overlay.onclick = (e) => { if(e.target===overlay) fechar({pedir:false, justificacao:''}); };
  });
}

// assAbrirModalLocalManual — modal para registar entrada num local diferente do habitual
function assAbrirModalLocalManual() {
  const overlay = document.createElement('div');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem';
  const opcoesLocais = LOCAIS_CACHE.map(l=>`<option value="${l.id}">${esc(l.nome)}</option>`).join('');
  overlay.innerHTML=`
    <div style="background:var(--card-bg);border-radius:14px;padding:1.5rem;max-width:360px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,.3)">
      <div style="font-size:1.5rem;margin-bottom:.5rem;text-align:center">📍</div>
      <div style="font-weight:700;font-size:1rem;margin-bottom:.75rem;color:var(--text-main);text-align:center">Registar entrada noutro local</div>
      <label style="font-size:.78rem;font-weight:600;color:var(--text-muted);display:block;margin-bottom:.3rem">Local</label>
      <select id="local-manual-select" style="width:100%;padding:.5rem;border-radius:8px;border:1px solid var(--gray-light);font-family:'Outfit',sans-serif;margin-bottom:.75rem">
        <option value="">Selecionar local…</option>
        ${opcoesLocais}
      </select>
      <label style="font-size:.78rem;font-weight:600;color:var(--text-muted);display:block;margin-bottom:.3rem">Justificação (obrigatória)</label>
      <textarea id="local-manual-justif" rows="3" style="width:100%;padding:.5rem;border-radius:8px;border:1px solid var(--gray-light);font-family:'Outfit',sans-serif;resize:vertical;margin-bottom:.5rem" placeholder="Ex: Deslocação de emergência à loja de Ovar"></textarea>
      <div id="local-manual-err" style="display:none;color:var(--danger);font-size:.78rem;margin-bottom:.5rem"></div>
      <div style="display:flex;gap:.75rem;justify-content:center;margin-top:.5rem">
        <button id="local-manual-cancelar" style="flex:1;padding:.55rem;border-radius:8px;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-weight:600;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Cancelar</button>
        <button id="local-manual-confirmar" style="flex:1;padding:.55rem;border-radius:8px;border:none;background:#00a878;color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:'Outfit',sans-serif">Confirmar Entrada</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  document.getElementById('local-manual-cancelar').onclick = () => document.body.removeChild(overlay);
  overlay.onclick = (e) => { if(e.target===overlay) document.body.removeChild(overlay); };
  document.getElementById('local-manual-confirmar').onclick = async () => {
    const localId = document.getElementById('local-manual-select').value;
    const justificativa = document.getElementById('local-manual-justif').value.trim();
    const err = document.getElementById('local-manual-err');
    err.style.display='none';
    if (!localId) { err.textContent='Selecione um local.'; err.style.display='block'; return; }
    if (!justificativa) { err.textContent='A justificação é obrigatória.'; err.style.display='block'; return; }
    document.body.removeChild(overlay);
    await assRegistarEntradaLocalManual(localId, justificativa);
  };
}

// assRegistarEntradaLocalManual — regista entrada com localId escolhido manualmente
async function assRegistarEntradaLocalManual(localId, justificativa) {
  document.getElementById('ass-err').style.display='none';
  document.getElementById('ass-warn').style.display='none';
  document.getElementById('ass-ok').style.display='none';
  let r;
  try {
    r = await assApi({acao:'registarEntrada', localId, localManual:true, justificativa});
    if (r && r.ok) ASS_LOCAL_ID = localId;
  } catch(e) { r={ok:false,erro:'Erro de ligação. Tente novamente.'}; }
  if (!r) { await assCarregarPonto(); return; }
  if (!r.ok) {
    const el=document.getElementById('ass-err'); el.textContent=r.erro; el.style.display='block';
  } else {
    if (r.aviso) { const el=document.getElementById('ass-warn'); el.textContent=r.aviso; el.style.display='block'; }
    else { const el=document.getElementById('ass-ok'); el.textContent='✅ Registo efectuado com sucesso.'; el.style.display='block'; setTimeout(()=>{el.style.display='none';},4000); }
  }
  try { await assCarregarPonto(); } catch(e) { console.error('Erro a recarregar:', e); }
  if (r && r.ok) dashAposEntrada();
}

// assAcao — versão única com feedback visual e protecção anti-duplo-clique
async function assAcao(tipo) {
  let pedirHoraExtra = false, justificativaExtra = '';
  let pedirTempoExtra = false, justificativaTempoExtra = '';

  // Confirmação antes de saída
  if (tipo==='saida') {
    const confirmado = await assConfirmarSaida();
    if (!confirmado) return;

    // Só pergunta sobre hora extra se já passaram 30 min da hora prevista de saída
    const turno = (ASS_TURNO_ID && ASS_TURNOS_CACHE) ? ASS_TURNOS_CACHE.find(t=>t.id===ASS_TURNO_ID) : null;
    if (turno && turno.fimMin!=null && turno.fimMin!=='') {
      const agora = new Date();
      const agoraMin = agora.getHours()*60 + agora.getMinutes();
      if (agoraMin > Number(turno.fimMin) + 30) {
        const resposta = await assPerguntarHoraExtra();
        pedirHoraExtra = resposta.pedir;
        justificativaExtra = resposta.justificacao;
      }
    }
  }

  // Só pergunta sobre entrada antecipada se faltam 30+ min para a hora prevista
  if (tipo==='entrada') {
    const turno = (ASS_TURNO_ID && ASS_TURNOS_CACHE) ? ASS_TURNOS_CACHE.find(t=>t.id===ASS_TURNO_ID) : null;
    if (turno && turno.inicioMin!=null && turno.inicioMin!=='') {
      const agora = new Date();
      const agoraMin = agora.getHours()*60 + agora.getMinutes();
      const antecedencia = Number(turno.inicioMin) - agoraMin;
      if (antecedencia >= 30) {
        const resposta = await assPerguntarEntradaAntecipada(antecedencia);
        pedirTempoExtra = resposta.pedir;
        justificativaTempoExtra = resposta.justificacao;
      }
    }
  }
  const botoes=['ass-btn-entrada','ass-btn-pausa','ass-btn-retorno','ass-btn-saida'];
  botoes.forEach(id=>{ const btn=document.getElementById(id); if(btn){btn.disabled=true;btn.style.opacity='0.6';btn.style.cursor='not-allowed';} });
  const btnClicado=document.getElementById(`ass-btn-${tipo==='retorno'?'retorno':tipo==='pausa'?'pausa':tipo}`);
  const textoOriginal=btnClicado?btnClicado.textContent:'';
  if (btnClicado) btnClicado.textContent='⏳ A processar…';
  document.getElementById('ass-err').style.display='none';
  document.getElementById('ass-warn').style.display='none';
  document.getElementById('ass-ok').style.display='none';
  let r;
  try {
    if (tipo==='entrada') { r=await assApi({acao:'registarEntrada',localId:ASS_LOCAL_ID,pedirTempoExtra,justificativaTempoExtra}); }
    else if (tipo==='saida') { r=await assApi({acao:'registarSaida',localId:ASS_LOCAL_ID,pedirHoraExtra,justificativaExtra}); }
    else if (tipo==='pausa') {
      const reg=ASS_REGISTO_HOJE; let num=1;
      if (reg&&reg.pausa1InicioMin!=='') num=2;
      if (reg&&reg.pausa2InicioMin!=='') num=3;
      r=await assApi({acao:'registarPausa',numeroPausa:num,tipo:'inicio'});
    } else if (tipo==='retorno') {
      const reg=ASS_REGISTO_HOJE; let num=1;
      if (reg&&reg.pausa1InicioMin!==''&&reg.pausa1FimMin==='') num=1;
      else if (reg&&reg.pausa2InicioMin!==''&&reg.pausa2FimMin==='') num=2;
      else if (reg&&reg.pausa3InicioMin!==''&&reg.pausa3FimMin==='') num=3;
      r=await assApi({acao:'registarPausa',numeroPausa:num,tipo:'fim'});
    }
  } catch(e) { r={ok:false,erro:'Erro de ligação. Tente novamente.'}; }
  if (btnClicado) btnClicado.textContent=textoOriginal;
  if (!r) { await assCarregarPonto(); return; }
  if (!r.ok) {
    const el=document.getElementById('ass-err'); el.textContent=r.erro; el.style.display='block';
  } else {
    if (r.aviso) { const el=document.getElementById('ass-warn'); el.textContent=r.aviso; el.style.display='block'; }
    else { const el=document.getElementById('ass-ok'); el.textContent='✅ Registo efectuado com sucesso.'; el.style.display='block'; setTimeout(()=>{el.style.display='none';},4000); }
  }
  // Recarregar SEMPRE, independentemente de ok/erro — garante UI sincronizada
  try { await assCarregarPonto(); } catch(e) { console.error('Erro a recarregar:', e); }
  // 2026-11-21: entrada forçada no Dashboard (2 dias ou mais sem o abrir).
  if (tipo==='entrada' && r && r.ok) dashAposEntrada();
}

function assAtualizarUI() {
  const reg=ASS_REGISTO_HOJE;
  const btnE=document.getElementById('ass-btn-entrada'), btnP=document.getElementById('ass-btn-pausa');
  const btnR=document.getElementById('ass-btn-retorno'), btnS=document.getElementById('ass-btn-saida');
  const status=document.getElementById('ass-status');
  const linkLocalManual=document.getElementById('ass-link-local-manual');
  if (linkLocalManual) linkLocalManual.style.display = reg ? 'none' : 'block';

  // Cores originais por estado activo
  const COR_ENTRADA = '#00a878';
  const COR_PAUSA = '#f59e0b';
  const COR_RETORNO = '#2563eb';
  const COR_SAIDA = '#E8000D';
  const COR_DISABLED = '#cbd5e1';

  // Helper: aplicar estado visual ao botão
  const setBtn = (btn, enabled, corActiva) => {
    if (!btn) return;
    btn.disabled = !enabled;
    btn.style.background = enabled ? corActiva : COR_DISABLED;
    btn.style.cursor = enabled ? 'pointer' : 'not-allowed';
    btn.style.opacity = '';
  };

  if (!reg) {
    setBtn(btnE, true, COR_ENTRADA);
    setBtn(btnP, false, COR_PAUSA);
    setBtn(btnR, false, COR_RETORNO);
    setBtn(btnS, false, COR_SAIDA);
    btnP.style.display='block'; btnR.style.display='none';
    status.style.display='none';
    document.getElementById('ass-estado-pill').innerHTML='<span style="background:rgba(255,255,255,.15);color:white;border-radius:20px;padding:.2rem .8rem;font-size:.75rem;font-weight:600">Sem registo</span>';
    return;
  }
  const temEntrada=reg.entradaRealMin!=='' && reg.entradaRealMin!==null && reg.entradaRealMin!==undefined;
  const temSaida=reg.saidaRealMin!=='' && reg.saidaRealMin!==null && reg.saidaRealMin!==undefined;
  const pausaAberta=(reg.pausa1InicioMin!==''&&reg.pausa1FimMin==='')||(reg.pausa2InicioMin!==''&&reg.pausa2FimMin==='')||(reg.pausa3InicioMin!==''&&reg.pausa3FimMin==='');

  if (temSaida) {
    // Dia completo — todos os botões desabilitados
    setBtn(btnE, false, COR_ENTRADA);
    setBtn(btnP, false, COR_PAUSA);
    setBtn(btnR, false, COR_RETORNO);
    setBtn(btnS, false, COR_SAIDA);
    btnP.style.display='block'; btnR.style.display='none';
  } else {
    // Entrada já feita — desabilitar entrada
    setBtn(btnE, false, COR_ENTRADA);
    if (pausaAberta) {
      btnP.style.display='none'; btnR.style.display='block';
      setBtn(btnR, true, COR_RETORNO);
      setBtn(btnS, false, COR_SAIDA);
    } else {
      btnP.style.display='block'; btnR.style.display='none';
      setBtn(btnP, temEntrada, COR_PAUSA);
      setBtn(btnS, temEntrada, COR_SAIDA);
    }
  }

  status.style.display=temEntrada?'block':'none';
  if (temEntrada) {
    document.getElementById('ass-ts-entrada').textContent=minParaHora(reg.entradaRealMin);
    document.getElementById('ass-ts-saida').textContent=temSaida?minParaHora(reg.saidaRealMin):'—';
    document.getElementById('ass-ts-total').textContent=reg.totalTrabalhadoMin?assMinParaHoraH(reg.totalTrabalhadoMin):'—';
  }
  const estado={normal:'A trabalhar',pendente_aprovacao:'Aguarda aprovação',completo:'Completo'}[reg.estado]||reg.estado;
  const cor=reg.estado==='completo'?'#2563eb':reg.estado==='pendente_aprovacao'?'#f59e0b':'#00a878';
  document.getElementById('ass-estado-pill').innerHTML=`<span style="background:${cor};color:white;border-radius:20px;padding:.2rem .8rem;font-size:.75rem;font-weight:600">${estado}</span>`;
}

function assPopularFiltroColegas() {
  const dias=[...new Set(ASS_COLEGAS_CACHE.map(x=>x.data))].sort().reverse();
  const sel=document.getElementById('ass-colegas-filtro');
  sel.innerHTML='<option value="">Todos os dias</option>';
  dias.forEach(d=>sel.innerHTML+=`<option value="${d}">${assFormatarData(d)}</option>`);
}
function assFiltraColegas() {
  const dia=document.getElementById('ass-colegas-filtro').value;
  const lista=dia?ASS_COLEGAS_CACHE.filter(r=>r.data===dia):ASS_COLEGAS_CACHE;
  const container=document.getElementById('ass-colegas-lista');
  const outros=lista.filter(r=>r.username!==SESSION.username);
  if (!outros.length) { container.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem registos para mostrar.</div>'; return; }
  const porData={};
  outros.forEach(r=>{ if(!porData[r.data]) porData[r.data]=[]; porData[r.data].push(r); });
  container.innerHTML=Object.entries(porData).sort(([a],[b])=>b.localeCompare(a)).map(([data,regs])=>`
    <div style="margin-bottom:1rem">
      <div style="font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--text-muted);margin-bottom:.5rem">${assFormatarData(data)}</div>
      ${regs.map(r=>{
        const nomeAttr = String(r.nome ?? '').replace(/'/g,"\\'"), userAttr = String(r.username ?? '').replace(/'/g,"\\'");
        return `<div style="display:flex;align-items:center;gap:.75rem;padding:.75rem;border-radius:10px;border:1px solid var(--gray-light);background:var(--off-white);margin-bottom:.4rem">
        <div style="width:32px;height:32px;border-radius:8px;background:var(--teal-pale);display:flex;align-items:center;justify-content:center;font-size:.72rem;font-weight:700;color:var(--teal);flex-shrink:0">${esc(assIniciais(r.nome))}</div>
        <div style="flex:1"><div style="font-weight:600;font-size:.85rem">${esc(r.nome)}</div><div style="font-size:.72rem;color:var(--text-muted);display:flex;gap:.75rem;margin-top:.1rem"><span>▶ ${r.entradaRealMin!==''?minParaHora(r.entradaRealMin):'—'}</span><span>⏹ ${r.saidaRealMin!==''?minParaHora(r.saidaRealMin):'—'}</span>${r.totalTrabalhadoMin?`<span>⏱ ${assMinParaHoraH(r.totalTrabalhadoMin)}</span>`:''}</div></div>
        <button onclick="assSinalizar('${userAttr}','${nomeAttr}','${data}')" style="font-size:.72rem;font-weight:600;background:#fff3e0;color:#d97706;border:none;border-radius:6px;padding:.25rem .6rem;cursor:pointer;font-family:'Outfit',sans-serif">⚑ Sinalizar</button>
      </div>`;}).join('')}
    </div>`).join('');
}

function assSinalizar(username, nome, data) {
  const nota=prompt(`Sinalizar anomalia de ${nome} em ${assFormatarData(data)}.\n\nDescreva a anomalia:`);
  if (!nota) return;
  assApi({acao:'criarSinalizacao',sinalizacao:{usernameAlvo:username,localId:ASS_LOCAL_ID,data,nota}}).then(r=>alert(r.ok?'Sinalização enviada ao coordenador.':r.erro));
}

// ═══════════════════════════════════════
//  ASSIDUIDADE — Próximos turnos / Últimos registos
// ═══════════════════════════════════════
let ASS_DIAS_MOSTRADOS = 7;

async function assCarregarProximosDias() {
  const container = document.getElementById('ass-proximos-dias');
  const btnMais = document.getElementById('ass-btn-mais-dias');
  const N_DIAS = ASS_DIAS_MOSTRADOS;
  const DIAS_PT = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const CAMPOS_DIA = ['turnoDom','turnoSeg','turnoTer','turnoQua','turnoQui','turnoSex','turnoSab'];

  // Calcular semanas necessárias
  const hoje = new Date();
  const fimPeriodo = new Date(hoje); fimPeriodo.setDate(hoje.getDate() + N_DIAS - 1);
  const segundaInicio = new Date(hoje);
  const dow = segundaInicio.getDay();
  segundaInicio.setDate(segundaInicio.getDate() - ((dow + 6) % 7));
  const segundas = [];
  let s = new Date(segundaInicio);
  while (s <= fimPeriodo) {
    segundas.push(s.getFullYear() + '-' + String(s.getMonth()+1).padStart(2,'0') + '-' + String(s.getDate()).padStart(2,'0'));
    s.setDate(s.getDate() + 7);
  }

  // Reutilizar os dados já carregados por assIniciar (evita repetir 3 pedidos ao backend
  // de cada vez que esta função corre — incluindo em cada clique de "Mais 7 dias").
  // Fallback: se por algum motivo ainda não houver cache, busca uma vez.
  let rAtrib, rHorTipo, rTurnos;
  if (ASS_ATRIB_CACHE && ASS_HORARIOS_CACHE && ASS_TURNOS_CACHE) {
    rAtrib   = {ok:true, atribuicoes: ASS_ATRIB_CACHE};
    rHorTipo = {ok:true, horarios: ASS_HORARIOS_CACHE};
    rTurnos  = {ok:true, turnos: ASS_TURNOS_CACHE};
  } else {
    const segundaInicioStr = segundaInicio.getFullYear()+'-'+String(segundaInicio.getMonth()+1).padStart(2,'0')+'-'+String(segundaInicio.getDate()).padStart(2,'0');
    [rAtrib, rHorTipo, rTurnos] = await Promise.all([
      assApi({acao:'listarAtribuicoesSemana', filtros:{username: SESSION.username, semanaDesde:segundaInicioStr}}),
      assApi({acao:'listarHorariosTipoSemanal'}),
      assApi({acao:'listarTurnosTipo'})
    ]);
    if (rAtrib.ok)   ASS_ATRIB_CACHE = rAtrib.atribuicoes;
    if (rHorTipo.ok) ASS_HORARIOS_CACHE = rHorTipo.horarios;
    if (rTurnos.ok)  ASS_TURNOS_CACHE = rTurnos.turnos;
  }

  if (!rAtrib.ok || !rHorTipo.ok || !rTurnos.ok) {
    container.innerHTML = '<div style="color:var(--danger);padding:1rem">Erro ao carregar. <a onclick="assIniciar()" style="cursor:pointer;text-decoration:underline">Tentar novamente</a></div>';
    return;
  }

  const horarios = rHorTipo.horarios || [];
  const turnos = rTurnos.turnos || [];

  // Construir mapa: semana -> {localId, horarioTipoId}
  const atribsPorSemana = {};
  for (const a of rAtrib.atribuicoes) {
    atribsPorSemana[String(a.semanaInicio).slice(0,10)] = a;
  }

  // Construir lista
  const linhas = [];
  for (let i = 0; i < N_DIAS; i++) {
    const dt = new Date(hoje); dt.setDate(hoje.getDate() + i);
    const diaStr = dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0') + '-' + String(dt.getDate()).padStart(2,'0');
    const dataDisp = String(dt.getDate()).padStart(2,'0') + '/' + String(dt.getMonth()+1).padStart(2,'0');
    const diaNome = DIAS_PT[dt.getDay()];
    const ehHoje = i === 0;

    // Encontrar segunda-feira desta semana
    const segDoDia = new Date(dt);
    const dowD = segDoDia.getDay();
    segDoDia.setDate(segDoDia.getDate() - ((dowD + 6) % 7));
    const semKey = segDoDia.getFullYear() + '-' + String(segDoDia.getMonth()+1).padStart(2,'0') + '-' + String(segDoDia.getDate()).padStart(2,'0');

    let conteudoTurno = '<span style="color:var(--text-muted);font-style:italic;font-size:.78rem">Sem atribuição</span>';
    let lojaName = '—';

    const atrib = atribsPorSemana[semKey];
    const aus = ASS_AUSENCIAS_CACHE.find(f => f.dataInicio <= diaStr && f.dataFim >= diaStr);
    const exc = ASS_EXCECOES_CACHE.find(e => e.data === diaStr);
    if (aus) {
      // Férias / baixa aprovadas prevalecem sobre o horário.
      if (atrib) lojaName = (LOCAIS_CACHE.find(l => l.id === atrib.localId) || {}).nome || atrib.localId;
      conteudoTurno = '<span style="background:#fff7ed;color:#b45309;border-radius:5px;padding:2px 8px;font-weight:600;font-size:.78rem">' + (ASS_TIPO_AUSENCIA[aus.tipo] || ASS_TIPO_AUSENCIA.outro) + '</span>';
    } else if (exc) {
      // Exceção do dia (troca a pedido, folga, tarde dispensada…) — é este o horário a cumprir.
      const t = exc.turnoTipoId ? turnos.find(x => x.id === exc.turnoTipoId) : null;
      const trabalha = t && Number(t.fimMin) > Number(t.inicioMin);
      const locId = exc.localId || (t && t.localId) || (atrib && atrib.localId);
      lojaName = (LOCAIS_CACHE.find(l => l.id === locId) || {}).nome || locId || '—';
      const dica = esc(exc.motivo ? 'Alterado: ' + exc.motivo : 'Alteração ao horário deste dia');
      if (trabalha) {
        const pausasInfo = [];
        for (let n = 1; n <= 3; n++) if (t['pausa'+n+'InicioMin'] !== '' && t['pausa'+n+'InicioMin'] != null && t['pausa'+n+'FimMin'] !== '' && t['pausa'+n+'FimMin'] != null) pausasInfo.push(minParaHora(t['pausa'+n+'InicioMin'])+'–'+minParaHora(t['pausa'+n+'FimMin']));
        conteudoTurno = '<span title="'+dica+'" style="background:#fef3c7;color:#92400e;border-radius:5px;padding:2px 8px;font-weight:600;font-size:.78rem">⚡ '+esc(t.nome)+': '+minParaHora(t.inicioMin)+'–'+minParaHora(t.fimMin)+'</span>'
          + (pausasInfo.length ? '<span style="color:var(--text-muted);font-size:.7rem;margin-left:.5rem">⏸ '+pausasInfo.join(', ')+'</span>' : '')
          + (exc.motivo ? '<span style="color:#92400e;font-size:.68rem;margin-left:.5rem">'+esc(exc.motivo)+'</span>' : '');
      } else {
        conteudoTurno = '<span title="'+dica+'" style="color:#92400e;font-style:italic;font-size:.78rem;font-weight:600">⚡ Folga</span>' + (exc.motivo ? '<span style="color:#92400e;font-size:.68rem;margin-left:.5rem">'+esc(exc.motivo)+'</span>' : '');
      }
    } else if (atrib) {
      const loc = LOCAIS_CACHE.find(l => l.id === atrib.localId);
      lojaName = loc?.nome || atrib.localId;
      const horario = horarios.find(h => h.id === atrib.horarioTipoId);
      if (horario) {
        const campoTurno = CAMPOS_DIA[dt.getDay()];
        const turnoId = horario[campoTurno];
        if (turnoId) {
          const t = turnos.find(x => x.id === turnoId);
          if (t) {
            const pausas = [t.pausa1Label, t.pausa2Label, t.pausa3Label].filter(Boolean);
            const pausasInfo = [];
            for (let n = 1; n <= 3; n++) {
              if (t['pausa'+n+'InicioMin'] !== '' && t['pausa'+n+'FimMin'] !== '') {
                pausasInfo.push(minParaHora(t['pausa'+n+'InicioMin'])+'–'+minParaHora(t['pausa'+n+'FimMin']));
              }
            }
            conteudoTurno = '<span style="background:var(--teal-pale);color:var(--teal);border-radius:5px;padding:2px 8px;font-weight:600;font-size:.78rem">'+esc(t.nome)+': '+minParaHora(t.inicioMin)+'–'+minParaHora(t.fimMin)+'</span>'
              + (pausasInfo.length ? '<span style="color:var(--text-muted);font-size:.7rem;margin-left:.5rem">⏸ '+pausasInfo.join(', ')+'</span>' : '');
          }
        } else {
          conteudoTurno = '<span style="color:var(--text-muted);font-style:italic;font-size:.78rem">Folga</span>';
        }
      }
    }

    const corDia = (dt.getDay()===0||dt.getDay()===6) ? '#64748b' : 'var(--text)';
    const fundo = ehHoje ? 'background:var(--teal-pale)' : 'background:var(--off-white)';
    linhas.push('<div style="display:grid;grid-template-columns:120px 1fr 2fr;gap:.6rem;padding:.5rem .7rem;border-radius:8px;'+fundo+';margin-bottom:.35rem;align-items:center">'
      + '<div><div style="font-size:.78rem;font-weight:700;color:'+corDia+'">'+diaNome+(ehHoje?' (hoje)':'')+'</div><div style="font-size:.68rem;color:var(--text-muted)">'+dataDisp+'</div></div>'
      + '<div style="font-size:.75rem;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+lojaName+'</div>'
      + '<div style="overflow:hidden">'+conteudoTurno+'</div>'
      + '</div>');
  }
  container.innerHTML = linhas.join('');
  btnMais.style.display = 'inline-block';
}

function assCarregarMaisDias() {
  ASS_DIAS_MOSTRADOS += 7;
  assCarregarProximosDias();
}

// "As minhas faltas" (2026-12-30): o colaborador vê, no período 26→25 em curso,
// os dias em que o horário não foi cumprido (o mesmo cálculo do Mapa Mensal).
let ASS_FALTAS_PEDIDO_EM = 0;
async function assMostrarMinhasFaltas() {
  if (Date.now() - ASS_FALTAS_PEDIDO_EM < 5000) return; // assMostrarMeusRegistos corre 2× no arranque
  ASS_FALTAS_PEDIDO_EM = Date.now();
  const painelMeus = document.getElementById('ass-meus-registos');
  if (!painelMeus || !SESSION) return;
  let el = document.getElementById('ass-minhas-faltas');
  if (!el) {
    const caixa = document.createElement('div'); caixa.className = 'panel';
    caixa.innerHTML = '<div class="panel-header"><div class="panel-title"><div class="dot" style="background:var(--danger)"></div>As minhas horas em falta</div><span class="panel-badge" id="ass-faltas-periodo">—</span></div><div id="ass-minhas-faltas" style="font-size:.8rem"></div>';
    const painelPai = painelMeus.closest('.panel');
    if (!painelPai) return;
    painelPai.after(caixa);
    el = document.getElementById('ass-minhas-faltas');
  }
  const h = new Date(); const d = h.getDate();
  const iso = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  const ini = new Date(h.getFullYear(), h.getMonth() - (d >= 26 ? 0 : 1), 26), fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 25);
  document.getElementById('ass-faltas-periodo').textContent = `${String(ini.getDate()).padStart(2,'0')}/${String(ini.getMonth()+1).padStart(2,'0')} a ${String(fim.getDate()).padStart(2,'0')}/${String(fim.getMonth()+1).padStart(2,'0')}`;
  el.innerHTML = '<div style="color:var(--text-muted);padding:.5rem">A carregar…</div>';
  const r = await assApi({ acao: 'listarFaltas', de: iso(ini), ate: iso(fim) });
  if (!r || !r.ok) { el.innerHTML = '<div style="color:var(--text-muted);padding:.5rem">Não foi possível carregar.</div>'; return; }
  const o = r.porUser && r.porUser[SESSION.username];
  if (!o || !o.dias.length) { el.innerHTML = '<div style="color:#00a878;padding:.5rem;font-weight:600">✓ Horário cumprido neste período.</div>'; return; }
  el.innerHTML = o.dias.slice().reverse().map(x => '<div style="display:grid;grid-template-columns:90px 1fr auto;gap:.5rem;padding:.5rem .8rem;border-radius:8px;background:#fef2f2;margin-bottom:.35rem;align-items:center">'
      + '<div style="font-weight:700">' + assFormatarData(x.data) + '</div>'
      + '<div style="color:var(--text-muted)">' + esc(FALTA_MOTIVO[x.motivo] || x.motivo) + (x.motivo === 'parcial' ? ' · previsto ' + minParaHoraH(x.previstoMin) + ', trabalhado ' + minParaHoraH(x.trabalhadoMin) : '') + '</div>'
      + '<div style="font-weight:800;color:var(--danger)">−' + minParaHoraH(x.faltaMin) + '</div></div>').join('')
    + '<div style="display:flex;justify-content:space-between;padding:.4rem .8rem;font-weight:700"><span>Total em falta</span><span style="color:var(--danger)">' + minParaHoraH(o.totalMin) + '</span></div>'
    + '<div style="font-size:.7rem;color:var(--text-muted);padding:0 .8rem">Se algum destes dias estiver errado (ex.: esqueceste-te de registar), fala com o teu coordenador para o corrigir.</div>';
}

function assMostrarMeusRegistos() {
  assMostrarMinhasFaltas();
  const container = document.getElementById('ass-meus-registos');
  if (!container) return;
  const meus = ASS_COLEGAS_CACHE.filter(x => x.username === SESSION.username).sort((a,b) => b.data.localeCompare(a.data)).slice(0,10);
  document.getElementById('ass-meus-count').textContent = meus.length;
  if (!meus.length) { container.innerHTML = '<div style="color:var(--text-muted);padding:1rem">Sem registos.</div>'; return; }
  container.innerHTML = meus.map(reg => {
    const pausas = [];
    for (let i = 1; i <= 3; i++) {
      const ini = reg['pausa'+i+'InicioMin'], fim = reg['pausa'+i+'FimMin'];
      if (ini !== '' && ini !== undefined && ini !== null) {
        const temFim = fim !== '' && fim !== undefined && fim !== null;
        // Esconder pausas com duração zero (clique acidental)
        if (temFim && Number(fim) === Number(ini)) continue;
        const txt = temFim
          ? minParaHora(ini) + '–' + minParaHora(fim)
          : minParaHora(ini) + '–em curso';
        pausas.push(txt);
      }
    }
    const entrada = reg.entradaRealMin !== '' ? minParaHora(reg.entradaRealMin) : '—';
    const saida = reg.saidaRealMin !== '' ? minParaHora(reg.saidaRealMin) : '—';
    const total = reg.totalTrabalhadoMin ? assMinParaHoraH(reg.totalTrabalhadoMin) : '—';
    return '<div style="display:grid;grid-template-columns:90px 1fr;gap:.5rem;padding:.6rem .8rem;border-radius:8px;background:var(--off-white);margin-bottom:.4rem;font-size:.78rem">'
      + '<div style="font-weight:700;color:var(--text)">'+assFormatarData(reg.data)+'</div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:.75rem;color:var(--text-muted)">'
      +   '<span>▶ <strong style="color:#00a878">'+entrada+'</strong></span>'
      +   (pausas.length ? '<span>⏸ <strong style="color:#f59e0b">'+pausas.join(' · ')+'</strong></span>' : '')
      +   '<span>⏹ <strong style="color:#E8000D">'+saida+'</strong></span>'
      +   '<span>⏱ <strong style="color:var(--text)">'+total+'</strong></span>'
      + '</div>'
      + '</div>';
  }).join('');
}

function assActivar() { if (SESSION) return assIniciar(); }

// ═══════════════════════════════════════
//  GESTÃO — TABS
// ═══════════════════════════════════════
let LOCAIS_CACHE = [];
let COLABORADORES_CACHE = [];
let ATRIBUICOES_CACHE = []; // última lista devolvida por carregarAtribuicoes (ver editarAtribuicao)
let FERIAS_CACHE = [];
let MINHAS_FERIAS_CACHE = [];
let TURNOS_CACHE = [];
// 2026-12-14: TURNOS_TODOS inclui os turnos desativados (ativo:false). Um
// horário-tipo pode continuar a apontar para um turno desativado — o registo
// de ponto e o Gantt usam-no na mesma — por isso as vistas de horários têm de
// o mostrar (⚠) em vez de parecer folga. TURNOS_CACHE = só os ativos (listas
// de escolha).
let TURNOS_TODOS = [];
const turnoPorId = id => TURNOS_TODOS.find(x => x.id === id) || TURNOS_CACHE.find(x => x.id === id) || null;
let HORARIOS_TIPO_CACHE = [];
let MAPA_CACHE = null;
let APROVACOES_CACHE = [];
let DECISAO_ATUAL = null;

// Acordeão — abre/fecha secções da aba Horários
function toggleSeccao(id, header) {
  const sec=document.getElementById(id);
  if (!sec) return;
  const fechado=sec.style.display==='none';
  sec.style.display=fechado?'':'none';
  const seta=header.querySelector('.acc-seta');
  if (seta) seta.style.transform=fechado?'rotate(90deg)':'';
}


// ═══════════════════════════════════════════════════════════════════════════
//  GESTÃO → 🔔 AVISOS (2026-12-12): quem tem os avisos de marcação ligados
// ═══════════════════════════════════════════════════════════════════════════
// O separador e o painel são acrescentados aqui (não estão no
// equipa-redemovel-v3.html), a seguir a "Aprovações". Só master/coordenador
// vêem Gestão; o servidor volta a confirmar a permissão.
const AVISOS_URL = 'https://redemovel-registo-ponto-389728721690.europe-west1.run.app/avisos';
function avisosInjetarSeparador() {
  const vista = document.getElementById('view-gestao');
  if (!vista || document.getElementById('gpanel-avisos')) return;
  const tabs = [...vista.querySelectorAll('.gestao-tab')];
  if (!tabs.length) return;
  const btn = document.createElement('button');
  btn.className = 'gestao-tab'; btn.textContent = '🔔 Avisos';
  btn.onclick = function () { showGestaoTab('avisos', this); };
  const depois = tabs.find(t => /Aprova/.test(t.textContent)) || tabs[tabs.length - 1];
  depois.after(btn);
  const painel = document.createElement('div');
  painel.className = 'gestao-panel'; painel.id = 'gpanel-avisos';
  painel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;margin-bottom:1rem">
      <div style="font-size:.85rem;color:var(--text-muted)">Quem tem os avisos de entrada, pausa e saída ligados no telemóvel. Link para ativar: <a href="${AVISOS_URL}" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">${AVISOS_URL.replace('https://', '')}</a></div>
      <div style="display:flex;gap:.5rem;align-items:center">
        <select class="form-input" id="avisos-filtro" style="width:auto" onchange="renderAvisosEquipa()"><option value="">Todos</option><option value="sem">Só sem avisos</option><option value="com">Só com avisos</option></select>
        <button class="btn-primary" style="width:auto;padding:.55rem 1rem;background:var(--success)" onclick="carregarAvisosEquipa()">🔄 Actualizar</button>
      </div>
    </div>
    <div class="panel"><div id="avisos-equipa"><div style="text-align:center;padding:1.5rem;color:var(--text-muted)">A carregar…</div></div></div>`;
  const ultimo = [...vista.querySelectorAll('.gestao-panel')].pop();
  (ultimo ? ultimo.parentNode : vista).appendChild(painel);
}
let AVISOS_EQUIPA = null;
async function carregarAvisosEquipa() {
  const el = document.getElementById('avisos-equipa');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">A carregar…</div>';
  const r = await assApi({ acao: 'avisosListarEquipa' });
  if (!r || !r.ok) { el.innerHTML = `<div style="color:var(--danger);padding:1rem">${esc((r && r.erro) || 'Erro ao carregar.')}</div>`; return; }
  AVISOS_EQUIPA = r;
  renderAvisosEquipa();
}
function renderAvisosEquipa() {
  const el = document.getElementById('avisos-equipa');
  if (!el || !AVISOS_EQUIPA) return;
  const f = (document.getElementById('avisos-filtro') || {}).value || '';
  const todos = AVISOS_EQUIPA.equipa || [];
  const lista = todos.filter(c => !f || (f === 'com' ? c.dispositivos.length : !c.dispositivos.length));
  const linhas = lista.map(c => {
    const d = c.dispositivos;
    const estado = d.length
      ? `<span style="color:var(--success);font-weight:700">🔔 Ativos</span>`
      : `<span style="color:var(--text-muted);font-weight:600">⚪ Sem avisos</span>`;
    const tel = d.length ? d.map(x => `${x.tipo === 'iPhone' ? '🍏' : x.tipo === 'Android' ? '🤖' : '📱'} ${esc(x.tipo)}${x.desde ? ` <span style="color:var(--text-muted);font-size:.75rem">desde ${esc(x.desde.split('-').reverse().join('/'))}</span>` : ''}`).join('<br>') : '—';
    return `<tr><td style="font-weight:600">${esc(c.nome)}</td><td style="color:var(--text-muted);font-size:.78rem">${esc(String(c.role || '').replace(/_/g, ' '))}</td><td>${estado}</td><td>${tel}</td></tr>`;
  }).join('');
  el.innerHTML = `<div style="margin-bottom:.75rem;font-size:.85rem"><b>${AVISOS_EQUIPA.comAvisos}</b> de <b>${todos.length}</b> colaboradores com avisos ativos.</div>
    <table class="tbl"><thead><tr><th>Colaborador</th><th>Função</th><th>Avisos</th><th>Telemóvel(is)</th></tr></thead><tbody>${linhas || '<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">Ninguém nesta lista.</td></tr>'}</tbody></table>`;
}
try { avisosInjetarSeparador(); } catch (_) {}

// ═══════════════════════════════════════════════════════════════════════════
//  GESTÃO → 🧩 PLANEAR SEMANA (2026-12-13)
// ═══════════════════════════════════════════════════════════════════════════
// Pedido do Ricardo: atribuir horários arrastando nomes para os horários-tipo
// de cada local, editar/criar horários-tipo no próprio local, e ver a
// cobertura de cada loja por dia (meias horas, como o Gantt).
// Usa SÓ acções que já existem (nenhuma alteração de servidor):
//   ler: listarLocais, listarColaboradores, listarTurnosTipo,
//        listarHorariosTipoSemanal, listarAtribuicoesSemana {semanaInicio},
//        listarExcecoesDia, listarFerias {estado:'aprovado', ano}
//   gravar: atribuirSemana (com decisoesConflito), apagarAtribuicaoSemana,
//           criarHorarioTipoSemanal, editarHorarioTipoSemanal
// "Aberto" num dia = do início do 1.º ao fim do último turno que os
// horários-tipo desse local têm nesse dia (não há horas de abertura
// guardadas por loja); meia hora sem ninguém dentro disso = buraco (vermelho).
// O separador e o painel são acrescentados aqui (não estão no HTML do GAS).
const PL_DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const PL_CAMPOS = ['turnoSeg', 'turnoTer', 'turnoQua', 'turnoQui', 'turnoSex', 'turnoSab', 'turnoDom'];
// Locais que fecham ao almoço (Escritório SJM, Escritório Coimbra, Liberdade,
// Arouca, OAZ e, desde 2026-12-28, Armazém / Oficina AC — almoço 12h30–13h30):
// a hora de almoço não conta como "loja sem ninguém".
const PL_FECHA_ALMOCO = ['ESJ', 'ECO', 'LLI', 'LAR', 'LOA', 'AAC'];
const PL_CORES = ['#99f6e4', '#bfdbfe', '#fde68a', '#fbcfe8', '#c7d2fe', '#bbf7d0', '#fed7aa', '#ddd6fe', '#a5f3fc', '#fecaca', '#d9f99d', '#e9d5ff'];
const PL = { semana: null, turnos: [], horarios: [], atrib: [], excecoes: [], ferias: [], sel: null, drag: null, edit: null, editDados: null, so: 'lojas', aberto: {} };

function plInjetarSeparador() {
  const vista = document.getElementById('view-gestao');
  if (!vista || document.getElementById('gpanel-planear')) return;
  const tabs = [...vista.querySelectorAll('.gestao-tab')];
  if (!tabs.length) return;
  const btn = document.createElement('button');
  btn.className = 'gestao-tab'; btn.textContent = '🧩 Planear semana';
  btn.onclick = function () { showGestaoTab('planear', this); };
  const antes = tabs.find(t => /Horários/.test(t.textContent));
  if (antes) antes.after(btn); else tabs[0].before(btn);
  const painel = document.createElement('div');
  painel.className = 'gestao-panel'; painel.id = 'gpanel-planear';
  painel.innerHTML = '<div id="pl-raiz"><div style="text-align:center;padding:1.5rem;color:var(--text-muted)">A carregar…</div></div>';
  const ultimo = [...vista.querySelectorAll('.gestao-panel')].pop();
  (ultimo ? ultimo.parentNode : vista).appendChild(painel);
  const css = document.createElement('style');
  css.textContent = `
  #pl-raiz .pl-chip{cursor:grab;user-select:none;display:inline-flex;align-items:center;gap:4px;border-radius:999px;font-size:.8rem;font-weight:600;padding:5px 10px;border:2px solid transparent;background:#fff}
  #pl-raiz .pl-chip.sem{background:#fff7ed;border-color:#fdba74}
  #pl-raiz .pl-chip.sel{background:var(--teal);color:#fff;border-color:var(--teal)}
  #pl-raiz .pl-chip.aus{cursor:not-allowed;background:#f1f5f5;color:#6b8080;border:2px dashed #cfdede}
  #pl-raiz .pl-card{border:1px solid var(--gray-light);border-radius:10px;padding:.6rem;background:#fbfdfd;display:flex;flex-direction:column;gap:.35rem;min-height:60px}
  #pl-raiz .pl-card.alvo{outline:2px dashed var(--teal);outline-offset:2px;background:var(--teal-pale)}
  #pl-raiz .pl-lista.alvo{outline:2px dashed var(--teal);outline-offset:2px}
  #pl-raiz [data-troca]{cursor:grab}
  #pl-raiz [data-troca].alvo{outline:2px dashed #b45309;outline-offset:1px}
  #pl-raiz [data-troca].trsel{outline:2px solid #b45309;outline-offset:1px}
  #pl-raiz .pl-x{width:20px;height:20px;border:0;border-radius:50%;background:#fff;color:#5a7878;cursor:pointer;font-size:.7rem;line-height:1;padding:0}
  #pl-raiz .pl-slot{flex:1;min-width:0;height:15px;border-radius:2px;color:#fff;font-size:.6rem;font-weight:700;text-align:center;line-height:15px}
  #pl-raiz .pl-pill{padding:.4rem .8rem;border-radius:999px;font-size:.8rem;font-weight:700}
  @media(max-width:900px){#pl-raiz .pl-cols{flex-direction:column}#pl-raiz .pl-side{max-width:none !important;position:static !important;max-height:none !important;flex-basis:auto !important}}`;
  document.head.appendChild(css);
  const raiz = painel;
  raiz.addEventListener('dragstart', e => {
    // Troca de um dia (2026-12-28): barras/folgas da cobertura têm data-troca="username|data".
    const t = e.target.closest('[data-troca]');
    if (t) { PL.dragTroca = t.dataset.troca; PL.drag = null; try { e.dataTransfer.setData('text/plain', PL.dragTroca); e.dataTransfer.effectAllowed = 'move'; } catch (_) {} return; }
    const c = e.target.closest('[data-u]'); if (!c) return; PL.drag = c.dataset.u; try { e.dataTransfer.setData('text/plain', PL.drag); e.dataTransfer.effectAllowed = 'move'; } catch (_) {} });
  raiz.addEventListener('dragend', () => { PL.drag = null; PL.dragTroca = null; raiz.querySelectorAll('.alvo').forEach(x => x.classList.remove('alvo')); });
  raiz.addEventListener('dragover', e => {
    if (PL.dragTroca) {
      const t = e.target.closest('[data-troca]');
      if (!t || t.dataset.troca.split('|')[1] !== PL.dragTroca.split('|')[1] || t.dataset.troca === PL.dragTroca) return;
      e.preventDefault(); raiz.querySelectorAll('.alvo').forEach(x => { if (x !== t) x.classList.remove('alvo'); }); t.classList.add('alvo'); return;
    }
    const a = e.target.closest('[data-h],[data-lista]'); if (!a || !PL.drag) return; e.preventDefault(); raiz.querySelectorAll('.alvo').forEach(x => { if (x !== a) x.classList.remove('alvo'); }); a.classList.add('alvo'); });
  raiz.addEventListener('drop', e => {
    if (PL.dragTroca) {
      const t = e.target.closest('[data-troca]'); const origem = PL.dragTroca; PL.dragTroca = null;
      if (!t) return; e.preventDefault(); t.classList.remove('alvo');
      const [uA, dA] = origem.split('|'), [uB, dB] = t.dataset.troca.split('|');
      if (dA === dB && uA !== uB) plTrocar(uA, uB, dA);
      return;
    }
    const a = e.target.closest('[data-h],[data-lista]'); if (!a || !PL.drag) return;
    e.preventDefault(); const u = PL.drag; PL.drag = null; a.classList.remove('alvo');
    if (a.dataset.h) plAtribuir(u, a.dataset.h); else plRetirar(u);
  });
}

function plSemanaTexto(seg) {
  const d = new Date(seg + 'T12:00:00'), f = new Date(d); f.setDate(d.getDate() + 6);
  const fmt = x => x.toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
  return `${fmt(d)} a ${fmt(f)} ${f.getFullYear()}`;
}
function plDiaISO(seg, i) { const d = new Date(seg + 'T12:00:00'); d.setDate(d.getDate() + i); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function plMudarSemana(delta) { PL.semana = plDiaISO(PL.semana, delta * 7); PL.sel = null; plCarregarSemana(); }
function plIrPara(v) { if (!v) return; PL.semana = segundaFeira(new Date(v + 'T12:00:00')); PL.sel = null; plCarregarSemana(); }

async function plAbrir() {
  plInjetarSeparador();
  if (!PL.semana) PL.semana = segundaFeira(new Date());
  const tarefas = [];
  if (!LOCAIS_CACHE.length) tarefas.push(carregarLocaisCache());
  if (!COLABORADORES_CACHE.length) tarefas.push(carregarColaboradoresCache());
  tarefas.push(assApi({ acao: 'listarTurnosTipo', incluirInativos: true }).then(r => { if (r.ok) PL.turnos = r.turnos; }));
  tarefas.push(plCarregarHorarios());
  await Promise.all(tarefas);
  await plCarregarSemana();
}
async function plCarregarHorarios() {
  const r = await assApi({ acao: 'listarHorariosTipoSemanal' });
  if (r.ok) PL.horarios = r.horarios.filter(h => String(h.ativo).toUpperCase() !== 'FALSE');
}
// Mês "da semana" = mês da quinta-feira (regra ISO): é o total mensal que
// aparece na etiqueta de cada pessoa ("40 de 160h"). Para o calcular lêem-se
// as atribuições de todas as semanas que tocam esse mês (guardadas em
// PL.atribSem; só a semana visível é relida depois de cada alteração).
// 2026-12-14: o período dos contadores é de 26 a 25 (o mesmo que a contagem
// para mudança de turnos), não o mês civil. Uma semana pertence ao período
// que contém a sua quinta-feira.
function plMesDaSemana(seg) {
  const q = new Date(plDiaISO(seg, 3) + 'T12:00:00');
  const a = new Date(q); if (q.getDate() < 26) a.setMonth(a.getMonth() - 1); a.setDate(26);
  const b = new Date(a); b.setDate(1); b.setMonth(b.getMonth() + 1); b.setDate(25);
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const ini = iso(a), fim = iso(b);
  const semanas = []; for (let m = segundaFeira(new Date(ini + 'T12:00:00')); m <= fim; m = plDiaISO(m, 7)) semanas.push(m);
  return { ini, fim, semanas, nome: `${ini.slice(8)}/${ini.slice(5, 7)} a ${fim.slice(8)}/${fim.slice(5, 7)}` };
}
async function plCarregarSemana() {
  const seg = PL.semana, dom = plDiaISO(seg, 6), mes = plMesDaSemana(seg);
  if (!PL.atribSem || PL.atribSemMes !== mes.ini) { PL.atribSem = {}; PL.atribSemMes = mes.ini; }
  const de = mes.ini < seg ? mes.ini : seg, ate = mes.fim > dom ? mes.fim : dom;
  const anos = [...new Set([de.slice(0, 4), ate.slice(0, 4)])];
  const outras = mes.semanas.filter(m => m !== seg && !PL.atribSem[m]);
  const [ra, re, ...resto] = await Promise.all([
    assApi({ acao: 'listarAtribuicoesSemana', filtros: { semanaInicio: seg } }),
    assApi({ acao: 'listarExcecoesDia', filtros: {} }),
    ...anos.map(ano => assApi({ acao: 'listarFerias', filtros: { estado: 'aprovado', ano } })),
    ...outras.map(m => assApi({ acao: 'listarAtribuicoesSemana', filtros: { semanaInicio: m } })),
  ]);
  if (!ra.ok) { document.getElementById('pl-raiz').innerHTML = `<div style="color:var(--danger);padding:1rem">${esc(ra.erro || 'Erro ao carregar a semana.')}</div>`; return; }
  PL.atrib = ra.atribuicoes || [];
  PL.atribSem[seg] = PL.atrib;
  const rf = resto.slice(0, anos.length), rs = resto.slice(anos.length);
  outras.forEach((m, k) => { if (rs[k] && rs[k].ok) PL.atribSem[m] = rs[k].atribuicoes || []; });
  PL.mes = mes;
  PL.excecoes = re.ok ? (re.excecoes || []).filter(e => e.data >= de && e.data <= ate) : [];
  const fer = []; rf.forEach(r => { if (r.ok) (r.ferias || []).forEach(f => fer.push(f)); });
  PL.ferias = fer.filter(f => f.estado === 'aprovado' && String(f.dataFim).slice(0, 10) >= de && String(f.dataInicio).slice(0, 10) <= ate);
  plRender();
}

const plTurno = id => PL.turnos.find(t => t.id === id) || null;
const plTrabalha = t => t && Number(t.fimMin) > Number(t.inicioMin);
const plHor = id => PL.horarios.find(h => h.id === id) || null;
const plAtribDe = u => PL.atrib.find(a => a.username === u) || null;
function plAusente(u, data) {
  return PL.ferias.find(f => f.username === u && String(f.dataInicio).slice(0, 10) <= data && String(f.dataFim).slice(0, 10) >= data) || null;
}
// Turno real de uma pessoa num dia: férias > exceção do dia > horário da semana.
function plTurnoDoDia(u, i) { return plTurnoNaData(u, plDiaISO(PL.semana, i)); }
function plTurnoNaData(u, data) {
  if (plAusente(u, data)) return null;
  const ex = PL.excecoes.find(e => e.username === u && e.data === data);
  if (ex) { const t = plTurno(ex.turnoTipoId); return plTrabalha(t) ? { t, exc: true } : null; }
  const seg = segundaFeira(new Date(data + 'T12:00:00'));
  const lista = seg === PL.semana ? PL.atrib : ((PL.atribSem || {})[seg] || []);
  const a = lista.find(x => x.username === u); if (!a) return null;
  const h = plHor(a.horarioTipoId); if (!h) return null;
  const i = (new Date(data + 'T12:00:00').getDay() + 6) % 7;
  const t = plTurno(h[PL_CAMPOS[i]]);
  return plTrabalha(t) ? { t, exc: false } : null;
}
// Minutos de trabalho de um turno: duração − pausas; turnos com mais de 6h
// descontam pelo menos 1h (a mesma regra da pausa mínima do registo de ponto).
function plMinTrabalho(t) {
  const dur = Number(t.fimMin) - Number(t.inicioMin);
  let p = plPausas(t).reduce((s, [a, b]) => s + (b - a), 0);
  if (dur > 360) p = Math.max(p, 60);
  return Math.max(0, dur - p);
}
// Horas programadas: semana visível e mês da semana (férias e exceções contam).
// Férias e baixas médicas: 8h por cada dia útil (seg–sex) aprovado dentro do
// período (26 a 25). Licenças e "outro" não entram.
const PL_MIN_DIA_FERIAS = 480;
function plHorasDe(u) {
  let sem = 0, mes = 0, fer = 0;
  for (let i = 0; i < 7; i++) { const r = plTurnoDoDia(u, i); if (r) sem += plMinTrabalho(r.t); }
  const M = PL.mes;
  if (M) for (let d = M.ini; d <= M.fim; d = plDiaISO(d, 1)) {
    const r = plTurnoNaData(u, d); if (r) mes += plMinTrabalho(r.t);
    const f = plAusente(u, d), dow = new Date(d + 'T12:00:00').getDay();
    if (f && (!f.tipo || f.tipo === 'ferias' || f.tipo === 'baixa_medica') && dow >= 1 && dow <= 5) fer += PL_MIN_DIA_FERIAS;
  }
  return { sem, mes, fer };
}
const plHorasTxt = m => { const h = Math.floor(m / 60), r = m % 60; return r ? h + 'h' + String(r).padStart(2, '0') : String(h); };
function plEtiquetaHoras(u, escuro) {
  const { sem, mes, fer } = plHorasDe(u);
  if (!sem && !mes && !fer) return '';
  const mesNome = PL.mes ? 'o período ' + PL.mes.nome : 'o período';
  const total = fer ? `(${plHorasTxt(mes)}+${plHorasTxt(fer)}) ${plHorasTxt(mes + fer)}h` : `${plHorasTxt(mes)}h`;
  const dica = `${plHorasTxt(sem)}h nesta semana · ${plHorasTxt(mes)}h de trabalho programadas n${mesNome}` + (fer ? ` + ${plHorasTxt(fer)}h de férias/baixa (${fer / PL_MIN_DIA_FERIAS} dia(s) útil(eis) × 8h) = ${plHorasTxt(mes + fer)}h` : '');
  return ` <span title="${esc(dica)}" style="font-weight:500;font-size:.7rem;color:${escuro ? '#fff' : '#3f5f5f'}">${plHorasTxt(sem)} de ${total}</span>`;
}
function plPausas(t) {
  return [1, 2, 3].map(k => { const a = t['pausa' + k + 'InicioMin'], b = t['pausa' + k + 'FimMin']; return (a !== '' && a != null && b !== '' && b != null && Number(b) > Number(a)) ? [Number(a), Number(b)] : null; }).filter(Boolean);
}
const plHH = m => { m = Number(m); const h = Math.floor(m / 60), r = m % 60; return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`; };
const plNome = u => { const c = COLABORADORES_CACHE.find(x => x.username === u); return c ? c.nome : u; };
const plCor = u => { const i = COLABORADORES_CACHE.findIndex(x => x.username === u); return PL_CORES[(i < 0 ? 0 : i) % PL_CORES.length]; };
const plELoja = c => /loja/i.test(String(c.role || ''));

function plRender() {
  const raiz = document.getElementById('pl-raiz'); if (!raiz) return;
  const seg = PL.semana;
  const colabs = COLABORADORES_CACHE.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { sensitivity: 'base' }));
  const visiveis = colabs.filter(c => PL.so === 'todos' || plELoja(c) || plAtribDe(c.username));
  const ausenteSemana = u => [0, 1, 2, 3, 4, 5, 6].every(i => plAusente(u, plDiaISO(seg, i)));
  const sem = visiveis.filter(c => !plAtribDe(c.username) && !ausenteSemana(c.username));
  const com = visiveis.filter(c => plAtribDe(c.username));
  const aus = colabs.filter(c => PL.ferias.some(f => f.username === c.username));
  const chip = (c, extra) => {
    const a = plAtribDe(c.username), h = a ? plHor(a.horarioTipoId) : null;
    const cls = PL.sel === c.username ? 'sel' : (a ? '' : 'sem');
    return `<span class="pl-chip ${cls}" draggable="true" data-u="${esc(c.username)}" onclick="plEscolher('${esc(c.username)}')" title="${esc(c.role || '')}">${esc(c.nome)}${plEtiquetaHoras(c.username, PL.sel === c.username)}${extra && h ? ` <span style="color:${PL.sel === c.username ? '#fff' : 'var(--text-muted)'};font-weight:500;font-size:.7rem">· ${esc(h.nome)} · ${esc((LOCAIS_CACHE.find(l => l.id === h.localId) || {}).nome || h.localId)}</span>` : ''}</span>`;
  };
  // Locais com horários-tipo, pela ordem do portal.
  const locais = LOCAIS_CACHE.filter(l => PL.horarios.some(h => h.localId === l.id));
  let buracosTotal = 0;
  const blocos = locais.map(l => {
    const hs = PL.horarios.filter(h => h.localId === l.id).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { numeric: true }));
    const turnosLocal = PL.turnos.filter(t => t.localId === l.id && plTrabalha(t) && t.ativo !== false && String(t.ativo).toUpperCase() !== 'FALSE');
    const cards = hs.map(h => {
      const nos = PL.atrib.filter(a => a.horarioTipoId === h.id);
      const resumo = PL_CAMPOS.map((c, i) => { const t = plTurno(h[c]); return plTrabalha(t) ? `${PL_DIAS[i]} ${plHH(t.inicioMin)}–${plHH(t.fimMin)}${t.ativo === false ? ' ⚠' : ''}` : null; }).filter(Boolean).join(' · ') || 'Só folgas';
      const temOff = PL_CAMPOS.some(c => { const t = plTurno(h[c]); return t && t.ativo === false; });
      const editor = PL.edit === h.id ? plEditorHtml(l, turnosLocal) : '';
      return `<div class="pl-card" data-h="${esc(h.id)}" onclick="plTocar('${esc(h.id)}')">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.4rem"><b style="font-size:.88rem">${esc(h.nome)}</b>
          <button class="btn-sm teal" onclick="event.stopPropagation();plEditar('${esc(h.id)}')">${PL.edit === h.id ? '✕ Fechar' : '✎ Editar'}</button></div>
        <div style="font-size:.7rem;color:var(--text-muted);line-height:1.35">${esc(resumo)}</div>${temOff ? '<div style="font-size:.66rem;color:#b45309">⚠ usa um turno desativado (conta na mesma no registo de ponto)</div>' : ''}${editor}
        <div style="display:flex;flex-wrap:wrap;gap:4px">${nos.map(a => `<span class="pl-chip" draggable="true" data-u="${esc(a.username)}" style="background:${plCor(a.username)};padding:3px 3px 3px 9px" onclick="event.stopPropagation()">${esc(plNome(a.username))}${plEtiquetaHoras(a.username)}<button class="pl-x" title="Retirar" onclick="event.stopPropagation();plRetirar('${esc(a.username)}')">✕</button></span>`).join('') || '<span style="font-size:.72rem;color:#9ab0b0">Larga aqui um nome</span>'}</div>
      </div>`;
    }).join('');
    const novo = PL.edit === 'novo:' + l.id
      ? `<div class="pl-card">${plEditorHtml(l, turnosLocal)}</div>`
      : `<button onclick="plNovo('${esc(l.id)}')" style="border:2px dashed #cfdede;border-radius:10px;background:transparent;color:var(--teal);font-weight:700;min-height:60px;cursor:pointer;font-family:inherit">+ Novo horário</button>`;
    // Cobertura
    let buracos = 0;
    const fechaAlmoco = PL_FECHA_ALMOCO.includes(l.id);
    const dias = PL_DIAS.map((dia, i) => {
      const doDia = hs.map(h => plTurno(h[PL_CAMPOS[i]])).filter(plTrabalha);
      const pessoas = [];
      COLABORADORES_CACHE.forEach(c => { const r = plTurnoDoDia(c.username, i); if (r && r.t.localId === l.id) pessoas.push({ u: c.username, ...r }); });
      const ini = Math.min(...doDia.map(t => Number(t.inicioMin)), ...pessoas.map(p => Number(p.t.inicioMin)));
      const fim = Math.max(...doDia.map(t => Number(t.fimMin)), ...pessoas.map(p => Number(p.t.fimMin)));
      // Locais que fecham ao almoço: meia hora entre 11h30 e 15h30 em que nenhum
      // turno previsto (horários do local + pessoas do dia) está a trabalhar =
      // loja fechada, não conta como "sem ninguém".
      const ts = doDia.concat(pessoas.map(p => p.t));
      const fechado = x => fechaAlmoco && x >= 690 && x < 930 && !ts.some(t => x >= Number(t.inicioMin) && x < Number(t.fimMin) && !plPausas(t).some(([a, b]) => x >= a && x < b));
      return { dia, i, pessoas, ini, fim, fechado, aberto: isFinite(ini) && fim > ini };
    });
    const abertos = dias.filter(d => d.aberto);
    const A = abertos.length ? Math.min(...abertos.map(d => d.ini)) : 600, F = abertos.length ? Math.max(...abertos.map(d => d.fim)) : 1140;
    const span = Math.max(30, F - A), pct = v => Math.max(0, Math.min(100, (v - A) / span * 100));
    const horas = []; for (let x = Math.ceil(A / 60) * 60; x < F; x += 60) horas.push(`<span style="position:absolute;left:${pct(x)}%;font-size:.6rem;color:var(--text-muted)">${x / 60}h</span>`);
    const linhas = dias.map(d => {
      if (!d.aberto) return `<div style="display:grid;grid-template-columns:38px 1fr;gap:6px;align-items:center"><b style="font-size:.72rem">${d.dia}</b><span style="font-size:.7rem;color:#9ab0b0">sem turnos</span></div>`;
      let slots = '';
      for (let x = A; x < F; x += 30) {
        if (x < d.ini || x >= d.fim) { slots += `<span class="pl-slot" style="background:#eef3f3"></span>`; continue; }
        if (d.fechado(x)) { slots += `<span class="pl-slot" title="${d.dia} ${plHH(x)}: fechado ao almoço" style="background:#cbd5d5;color:#5a7878">🍽</span>`; continue; }
        const n = d.pessoas.filter(p => x >= Number(p.t.inicioMin) && x < Number(p.t.fimMin) && !plPausas(p.t).some(([a, b]) => x >= a && x < b)).length;
        if (!n) buracos++;
        slots += `<span class="pl-slot" title="${d.dia} ${plHH(x)}: ${n} pessoa(s)" style="background:${n === 0 ? '#dc2626' : n === 1 ? '#f59e0b' : '#0d9488'}">${n || ''}</span>`;
      }
      const barras = d.pessoas.sort((a, b) => a.t.inicioMin - b.t.inicioMin).map(p => {
        const ps = plPausas(p.t).map(([a, b]) => `<div style="pointer-events:none;position:absolute;top:0;bottom:0;left:${pct(a)}%;width:${pct(b) - pct(a)}%;background:repeating-linear-gradient(45deg,#fff,#fff 2px,#e3eded 2px,#e3eded 4px)"></div>`).join('');
        const chave = `${p.u}|${plDiaISO(PL.semana, d.i)}`;
        return `<div style="position:relative;height:13px"><div draggable="true" data-troca="${esc(chave)}" class="${PL.trocaSel === chave ? 'trsel' : ''}" onclick="plTrocaTocar('${esc(chave)}')" title="Arrasta para cima de outra pessoa deste dia (ou toca numa e depois noutra) para trocar só este dia" style="position:absolute;top:0;bottom:0;left:${pct(p.t.inicioMin)}%;width:${pct(p.t.fimMin) - pct(p.t.inicioMin)}%;background:${plCor(p.u)};border-radius:3px;font-size:.6rem;line-height:13px;padding-left:4px;overflow:hidden;white-space:nowrap;box-sizing:border-box">${p.exc ? '⚡ ' : ''}${esc(plNome(p.u))} ${plHH(p.t.inicioMin)}–${plHH(p.t.fimMin)}</div>${ps}</div>`;
      }).join('');
      // Quem tem horário neste local mas está de folga neste dia — também se pode trocar.
      const dataD = plDiaISO(PL.semana, d.i);
      const folgas = COLABORADORES_CACHE.filter(c => {
        if (plTurnoDoDia(c.username, d.i) || plAusente(c.username, dataD)) return false;
        const ex = PL.excecoes.find(e => e.username === c.username && e.data === dataD);
        if (ex) { const t = plTurno(ex.turnoTipoId); return !t || t.localId === l.id || ex.localId === l.id; }
        const a = plAtribDe(c.username); const h = a && plHor(a.horarioTipoId);
        return h && h.localId === l.id;
      });
      const folgasHtml = folgas.length ? `<div style="display:flex;flex-wrap:wrap;gap:3px;font-size:.6rem;color:var(--text-muted);align-items:center">Folga: ${folgas.map(c => { const chave = `${c.username}|${dataD}`; const exc = PL.excecoes.some(e => e.username === c.username && e.data === dataD); return `<span draggable="true" data-troca="${esc(chave)}" class="${PL.trocaSel === chave ? 'trsel' : ''}" onclick="plTrocaTocar('${esc(chave)}')" style="background:#f1f5f5;border:1px dashed #cfdede;border-radius:3px;padding:0 4px;line-height:13px">${exc ? '⚡ ' : ''}${esc(plNome(c.username))}</span>`; }).join('')}</div>` : '';
      return `<div style="display:grid;grid-template-columns:38px 1fr;gap:6px;align-items:start"><b style="font-size:.72rem;padding-top:1px">${d.dia}</b><div style="display:flex;flex-direction:column;gap:2px"><div style="display:flex;gap:1px">${slots}</div>${barras}${folgasHtml}</div></div>`;
    }).join('');
    buracosTotal += buracos;
    const aberto = PL.aberto[l.id] !== false;
    return `<div style="background:var(--white);border:1px solid var(--gray-light);border-radius:14px;overflow:hidden">
      <div onclick="plDobrar('${esc(l.id)}')" style="cursor:pointer;background:var(--teal);color:#fff;padding:.6rem 1rem;display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-between;align-items:center">
        <b>${aberto ? '▾' : '▸'} ${esc(l.nome)}</b><span style="font-size:.78rem;opacity:.9">${PL.atrib.filter(a => hs.some(h => h.id === a.horarioTipoId)).length} pessoa(s) · ${buracos ? `⛔ ${buracos / 2}h sem ninguém` : '✓ sempre coberto'}</span></div>
      ${aberto ? `<div style="padding:.75rem;display:flex;flex-direction:column;gap:.75rem">
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:.6rem">${cards}${novo}</div>
        <div style="border-top:1px solid var(--gray-light);padding-top:.6rem;display:flex;flex-direction:column;gap:3px">
          <div style="display:grid;grid-template-columns:38px 1fr;gap:6px"><span></span><div style="position:relative;height:12px">${horas.join('')}</div></div>${linhas}</div>
      </div>` : ''}</div>`;
  }).join('');

  raiz.innerHTML = `
  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.6rem;margin-bottom:.8rem">
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:.4rem">
      <button class="btn-sm teal" style="padding:.5rem .8rem" onclick="plMudarSemana(-1)">‹</button>
      <b style="padding:0 .5rem">Semana de ${esc(plSemanaTexto(seg))}</b>
      <button class="btn-sm teal" style="padding:.5rem .8rem" onclick="plMudarSemana(1)">›</button>
      <input type="date" class="form-input" style="width:auto;padding:.4rem .6rem" value="${seg}" onchange="plIrPara(this.value)">
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:.4rem">
      <button class="btn-primary" style="width:auto;padding:.55rem 1rem" onclick="plCopiarAnterior()">⧉ Copiar semana anterior</button>
      <button class="btn-primary" style="width:auto;padding:.55rem 1rem;background:var(--success)" onclick="plCarregarSemana()">🔄 Actualizar</button>
    </div>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:.8rem">
    <span class="pl-pill" style="background:${sem.length ? '#fff7ed' : '#e6f9f3'};color:${sem.length ? '#b45309' : '#00795a'}">${sem.length ? `⚠ ${sem.length} sem horário` : '✓ Toda a gente tem horário'}</span>
    <span class="pl-pill" style="background:${buracosTotal ? '#fef2f2' : '#e6f9f3'};color:${buracosTotal ? '#b91c1c' : '#00795a'}">${buracosTotal ? `⛔ ${buracosTotal / 2}h com lojas abertas sem ninguém` : '✓ Lojas sempre cobertas'}</span>
    <span class="pl-pill" style="background:#fff;border:1px solid var(--gray-light);color:var(--text-muted);font-weight:500">Arrasta nomes para os horários · entre horários troca · ✕ ou arrastar para a lista retira · no telemóvel: toca no nome e depois no horário · 🔁 trocar só um dia: arrasta a barra de uma pessoa para cima de outra do mesmo dia (ou toca numa e depois na outra)</span>
  </div>
  ${PL.trocaSel ? (() => { const [u, dt] = PL.trocaSel.split('|'); const exc = PL.excecoes.find(e => e.username === u && e.data === dt);
    return `<div style="position:sticky;top:70px;z-index:5;background:#fff7ed;border:1px solid #fdba74;color:#92400e;border-radius:10px;padding:.55rem .8rem;margin-bottom:.8rem;display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;font-size:.82rem">
      <span>🔁 <b>${esc(plNome(u))}</b> · ${esc(dt.slice(8))}/${esc(dt.slice(5, 7))} — toca noutra pessoa do mesmo dia para trocar só esse dia.</span>
      ${exc ? `<button class="btn-sm" style="background:#fff;border:1px solid #fdba74;color:#92400e" onclick="plDesfazerTroca('${esc(u)}','${esc(dt)}')">↩ Repor horário normal neste dia</button>` : ''}
      <button class="btn-sm" style="background:#fff;border:1px solid #fdba74;color:#92400e" onclick="PL.trocaSel=null;plRender()">Cancelar</button></div>`; })() : ''}
  <div class="pl-cols" style="display:flex;gap:1rem;align-items:flex-start">
    <div class="pl-side pl-lista" data-lista="1" style="flex:0 0 240px;max-width:260px;background:var(--white);border:1px solid var(--gray-light);border-radius:14px;padding:.8rem;display:flex;flex-direction:column;gap:.5rem;position:sticky;top:80px;max-height:calc(100vh - 100px);overflow:auto">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>Colaboradores</b>
        <select class="form-input" style="width:auto;padding:.25rem .4rem;font-size:.72rem" onchange="PL.so=this.value;plRender()"><option value="lojas"${PL.so === 'lojas' ? ' selected' : ''}>Lojas</option><option value="todos"${PL.so === 'todos' ? ' selected' : ''}>Todos</option></select></div>
      <div style="font-size:.68rem;font-weight:700;color:#b45309;text-transform:uppercase;letter-spacing:.06em">Sem horário (${sem.length})</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">${sem.map(c => chip(c)).join('') || '<span style="font-size:.72rem;color:var(--text-muted)">Ninguém 🎉</span>'}</div>
      <div style="font-size:.68rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-top:.3rem">Com horário (${com.length})</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">${com.map(c => chip(c, true)).join('')}</div>
      ${aus.length ? `<div style="font-size:.68rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-top:.3rem">Férias / ausentes</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">${aus.map(c => { const f = PL.ferias.find(x => x.username === c.username); return `<span class="pl-chip aus">🏖 ${esc(c.nome)} · ${esc(String(f.dataInicio).slice(8, 10))}/${esc(String(f.dataInicio).slice(5, 7))}–${esc(String(f.dataFim).slice(8, 10))}/${esc(String(f.dataFim).slice(5, 7))}</span>`; }).join('')}</div>` : ''}
      <div style="font-size:.68rem;color:var(--text-muted);margin-top:.3rem">Quem está de férias só parte da semana pode ter horário; nesses dias não conta na cobertura.</div>
    </div>
    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:.8rem">
      ${blocos || '<div class="panel" style="text-align:center;color:var(--text-muted)">Ainda não há horários-tipo. Cria o primeiro num local.</div>'}
      <div style="display:flex;flex-wrap:wrap;gap:.8rem;font-size:.72rem;color:var(--text-muted);align-items:center">
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#dc2626"></span> ninguém</span>
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#f59e0b"></span> 1 pessoa</span>
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#0d9488"></span> 2 ou mais</span>
        <span>· riscas = pausa · ⚡ = exceção nesse dia · 🍽 = fechado ao almoço · "aberto" = das horas do 1.º ao último turno previsto nos horários do local · contadores: período de 26 a 25, com férias e baixas a 8h por dia útil</span>
      </div>
    </div>
  </div>`;
}

function plDobrar(lid) { PL.aberto[lid] = PL.aberto[lid] === false; plRender(); }
function plEscolher(u) { PL.sel = PL.sel === u ? null : u; plRender(); }
function plTocar(hid) { if (PL.sel) { const u = PL.sel; PL.sel = null; plAtribuir(u, hid); } }

async function plAtribuir(u, hid) {
  const h = plHor(hid); if (!h) return;
  const atual = plAtribDe(u);
  if (atual && atual.horarioTipoId === hid) return;
  const base = { acao: 'atribuirSemana', usernames: [u], localId: h.localId, horarioTipoId: hid, semanaInicio: PL.semana, repetir: null };
  let r = await assApi({ ...base, decisoesConflito: atual ? [{ username: u, semanaInicio: PL.semana, accao: 'substituir' }] : [] });
  // Arrastar = "quero esta pessoa neste horário": se o servidor ainda vir conflito, substitui.
  if (!r.ok && r.conflitos && r.conflitos.length) r = await assApi({ ...base, decisoesConflito: r.conflitos.map(c => ({ username: c.username, semanaInicio: c.semanaInicio || PL.semana, accao: 'substituir' })) });
  if (!r.ok) alert(r.erro || 'Não foi possível atribuir.');
  await plCarregarSemana();
}
async function plRetirar(u) {
  const a = plAtribDe(u); if (!a) return;
  const r = await assApi({ acao: 'apagarAtribuicaoSemana', id: a.id });
  if (!r.ok) alert(r.erro || 'Não foi possível retirar.');
  await plCarregarSemana();
}
async function plCopiarAnterior() {
  const ant = plDiaISO(PL.semana, -7);
  const r = await assApi({ acao: 'listarAtribuicoesSemana', filtros: { semanaInicio: ant } });
  if (!r.ok) { alert(r.erro || 'Erro ao ler a semana anterior.'); return; }
  const porHorario = {};
  (r.atribuicoes || []).forEach(a => { if (plHor(a.horarioTipoId) && !plAtribDe(a.username)) (porHorario[a.horarioTipoId] = porHorario[a.horarioTipoId] || []).push(a.username); });
  const grupos = Object.entries(porHorario);
  if (!grupos.length) { alert('Não há nada a copiar: a semana anterior não tem atribuições, ou toda a gente já tem horário nesta semana.'); return; }
  const n = grupos.reduce((t, g) => t + g[1].length, 0);
  if (!confirm(`Copiar ${n} atribuição(ões) da semana anterior? Quem já tem horário nesta semana fica como está.`)) return;
  for (const [hid, usernames] of grupos) {
    const h = plHor(hid);
    await assApi({ acao: 'atribuirSemana', usernames, localId: h.localId, horarioTipoId: hid, semanaInicio: PL.semana, repetir: null,
      decisoesConflito: usernames.map(u => ({ username: u, semanaInicio: PL.semana, accao: 'manter' })) });
  }
  await plCarregarSemana();
}

// ── Troca de um dia entre dois colaboradores (2026-12-28) ────────────────
// "Por interesse dos funcionários, pedem para trocar no dia X o colaborador A
// pelo B": cria 2 exceções diárias (horariosEspeciais) só nesse dia — A fica
// com o turno de B e B com o de A (folga incluída). O resto da semana não muda.
function plTrocaTocar(chave) {
  if (!PL.trocaSel) { PL.trocaSel = chave; plRender(); return; }
  if (PL.trocaSel === chave) { PL.trocaSel = null; plRender(); return; }
  const [uA, dA] = PL.trocaSel.split('|'), [uB, dB] = chave.split('|');
  if (dA !== dB) { PL.trocaSel = chave; plRender(); return; } // outro dia: passa a ser esta a escolhida
  PL.trocaSel = null;
  plTrocar(uA, uB, dA);
}
function plFolgaDoLocal(localId) {
  return PL.turnos.find(t => t.localId === localId && !plTrabalha(t) && t.ativo !== false) || null;
}
const plDataTxt = d => { const x = new Date(d + 'T12:00:00'); return x.toLocaleDateString('pt-PT', { weekday: 'long', day: '2-digit', month: '2-digit' }); };
async function plTrocar(uA, uB, data) {
  for (const u of [uA, uB]) if (plAusente(u, data)) { alert(`${plNome(u)} está de férias/ausente nesse dia — não é possível trocar.`); plRender(); return; }
  const rA = plTurnoNaData(uA, data), rB = plTurnoNaData(uB, data);
  if (!rA && !rB) { alert('Os dois estão de folga nesse dia — não há nada para trocar.'); plRender(); return; }
  if (rA && rB && rA.t.id === rB.t.id) { alert('Os dois têm o mesmo turno nesse dia — não há nada para trocar.'); plRender(); return; }
  const txt = r => r ? `${r.t.nome} ${plHH(r.t.inicioMin)}–${plHH(r.t.fimMin)}` : 'folga';
  if (!confirm(`Trocar só ${plDataTxt(data)}:\n\n${plNome(uA)} (${txt(rA)})  ↔  ${plNome(uB)} (${txt(rB)})\n\n${plNome(uA)} passa a ${txt(rB)} e ${plNome(uB)} passa a ${txt(rA)}. Os outros dias não mudam.`)) { plRender(); return; }
  const localDe = r => r && r.t.localId;
  // Quem fica de folga usa o turno "Folga" (0h–0h) do local de onde sai.
  const destinoA = rB ? rB.t : plFolgaDoLocal(localDe(rA));
  const destinoB = rA ? rA.t : plFolgaDoLocal(localDe(rB));
  const motivo = `Troca a pedido: ${plNome(uA)} ↔ ${plNome(uB)}`;
  // Exceções que já existam nesse dia para algum dos dois são substituídas.
  for (const ex of PL.excecoes.filter(e => e.data === data && (e.username === uA || e.username === uB) && e.id)) {
    const r = await assApi({ acao: 'apagarExcecaoDia', id: ex.id });
    if (!r.ok) { alert(r.erro || 'Não foi possível substituir a exceção existente.'); await plCarregarSemana(); return; }
  }
  const criar = async (u, t, localOrigem) => assApi({ acao: 'criarExcecaoDia', excecao: { username: u, data, turnoTipoId: t ? t.id : '', localId: t ? t.localId : localOrigem, motivo } });
  const r1 = await criar(uA, destinoA, localDe(rA) || localDe(rB));
  const r2 = r1.ok ? await criar(uB, destinoB, localDe(rB) || localDe(rA)) : null;
  if (!r1.ok || !r2.ok) alert(((r1.ok ? r2 : r1) || {}).erro || 'Não foi possível gravar a troca.');
  await plCarregarSemana();
}
async function plDesfazerTroca(u, data) {
  const ex = PL.excecoes.find(e => e.username === u && e.data === data);
  if (!ex) return;
  const par = /^Troca a pedido:/.test(String(ex.motivo || '')) ? PL.excecoes.filter(e => e.data === data && e.motivo === ex.motivo && e.username !== u) : [];
  const nomes = [plNome(u), ...par.map(e => plNome(e.username))].join(' e ');
  if (!confirm(`Repor o horário normal de ${nomes} em ${plDataTxt(data)}?`)) return;
  for (const e of [ex, ...par]) {
    const r = await assApi({ acao: 'apagarExcecaoDia', id: e.id });
    if (!r.ok) { alert(r.erro || 'Não foi possível repor.'); break; }
  }
  PL.trocaSel = null;
  await plCarregarSemana();
}

// ── Editor de horários-tipo (no próprio local) ───────────────────────────
function plEditar(hid) {
  if (PL.edit === hid) { PL.edit = null; plRender(); return; }
  const h = plHor(hid); if (!h) return;
  PL.edit = hid; PL.editDados = { id: hid, nome: h.nome, localId: h.localId };
  PL_CAMPOS.forEach(c => { PL.editDados[c] = h[c] || ''; });
  plRender();
}
function plNovo(lid) {
  PL.edit = 'novo:' + lid; PL.editDados = { id: '', nome: '', localId: lid };
  PL_CAMPOS.forEach(c => { PL.editDados[c] = ''; });
  plRender();
}
function plEditorHtml(l, turnosLocal) {
  const d = PL.editDados;
  const ops = sel => `<option value="">— Folga —</option>` + (sel && !turnosLocal.some(t => t.id === sel) ? (t => `<option value="${esc(sel)}" selected>⚠ ${t ? `${esc(t.nome)} ${plHH(t.inicioMin)}–${plHH(t.fimMin)} (desativado)` : 'turno inexistente'}</option>`)(plTurno(sel)) : '') + turnosLocal.map(t => `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}>${esc(t.nome)} ${plHH(t.inicioMin)}–${plHH(t.fimMin)}</option>`).join('');
  const usos = d.id ? PL.atrib.filter(a => a.horarioTipoId === d.id).length : 0;
  return `<div onclick="event.stopPropagation()" style="border-top:1px solid var(--gray-light);padding-top:.5rem;display:flex;flex-direction:column;gap:.3rem">
    <label style="font-size:.7rem;color:var(--text-muted)">Nome<input class="form-input" style="padding:.35rem .5rem;font-size:.8rem" value="${esc(d.nome)}" oninput="PL.editDados.nome=this.value" placeholder="Ex: H12"></label>
    ${PL_CAMPOS.map((c, i) => `<label style="display:grid;grid-template-columns:32px 1fr;gap:.3rem;align-items:center;font-size:.72rem;font-weight:600">${PL_DIAS[i]}<select class="form-input" style="padding:.25rem .4rem;font-size:.72rem" onchange="PL.editDados['${c}']=this.value">${ops(d[c])}</select></label>`).join('')}
    ${d.id ? `<div style="font-size:.66rem;color:#b45309">⚠ Alterar este horário muda-o em todas as semanas onde está atribuído${usos ? ` (esta semana: ${usos} pessoa(s))` : ''}.</div>` : ''}
    <div style="display:flex;gap:.4rem;justify-content:flex-end"><button class="btn-sm" style="background:var(--gray-light)" onclick="PL.edit=null;plRender()">Cancelar</button><button class="btn-sm teal" style="background:var(--teal);color:#fff" onclick="plGuardarHorario()">Guardar</button></div>
  </div>`;
}
async function plGuardarHorario() {
  const d = PL.editDados; if (!d) return;
  if (!String(d.nome).trim()) { alert('Dá um nome ao horário (ex: H12).'); return; }
  const horario = { nome: String(d.nome).trim(), localId: d.localId };
  PL_CAMPOS.forEach(c => { horario[c] = d[c] || ''; });
  const r = d.id ? await assApi({ acao: 'editarHorarioTipoSemanal', id: d.id, horario }) : await assApi({ acao: 'criarHorarioTipoSemanal', horario });
  if (!r.ok) { alert(r.erro || 'Não foi possível guardar.'); return; }
  PL.edit = null; PL.editDados = null; HORARIOS_TIPO_CACHE = [];
  await plCarregarHorarios();
  plRender();
}
try { plInjetarSeparador(); } catch (_) {}

// ═══════════════════════════════════════════════════════════════════════════
//  GESTÃO → 🔒 FECHO DO MÊS (2026-12-30)
// ═══════════════════════════════════════════════════════════════════════════
// Período 26→25 (chave = mês do dia 25). Servidor: lib/fecho.js no Cloud Run
// do registo de ponto. Lista de verificação, pré-visualização dos totais com a
// compensação horas extra × faltas, fechar (só Master: guarda a fotografia),
// reabrir com motivo, diferenças entre versões e Excel para a contabilidade.
// Depois de fechado, o portal recusa alterações com datas desse período
// (registos, exceções, atribuições, férias); o servidor recusa decidir
// aprovações desse período.
let FECHOS_CACHE = null;
let FECHO_ATUAL = null;
const FECHO_ACCOES_ESCRITA = new Set(['editarRegistoManual', 'apagarRegistoManual', 'criarRegistoManual', 'criarExcecaoDia', 'apagarExcecaoDia',
  'atribuirSemana', 'apagarAtribuicaoSemana', 'editarAtribuicaoSemana', 'registarFerias', 'aprovarFerias', 'rejeitarFerias', 'apagarFerias', 'editarFerias']);
function fechoPeriodoDaData(d) {
  d = String(d || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  let a = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  if (Number(d.slice(8)) >= 26) { m++; if (m === 13) { m = 1; a++; } }
  return `${a}-${String(m).padStart(2, '0')}`;
}
function fechoPeriodoFechado(d) {
  const p = fechoPeriodoDaData(d);
  return p && (FECHOS_CACHE || []).find(f => f.periodo === p && f.estado === 'fechado') || null;
}
async function fechoCarregarLista() {
  try { const r = await fetchComRetry(urlParaAccao('fechosListar'), { acao: 'fechosListar', username: SESSION.username, password: SESSION.password }, 2); FECHOS_CACHE = r && r.ok ? r.fechos : []; }
  catch (_) { FECHOS_CACHE = []; }
}
// Datas que uma acção de escrita toca (as que se conseguem saber no portal).
function fechoDatasDaAccao(p) {
  const out = [];
  const add = d => { if (d) out.push(String(d).slice(0, 10)); };
  const intervalo = (a, b) => { if (!a) return; const fim = String(b || a).slice(0, 10); for (let d = new Date(String(a).slice(0, 10) + 'T12:00:00'); ; d.setDate(d.getDate() + 1)) { const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); if (iso > fim) break; out.push(iso); if (out.length > 400) break; } };
  if (p.excecao) add(p.excecao.data);
  if (p.dados) add(p.dados.data);
  if (p.semanaInicio) { const d = new Date(String(p.semanaInicio).slice(0, 10) + 'T12:00:00'); const f = new Date(d); f.setDate(d.getDate() + 6); intervalo(p.semanaInicio, f.toISOString().slice(0, 10)); }
  if (p.ferias) intervalo(p.ferias.dataInicio, p.ferias.dataFim);
  if (p.id) {
    const procura = [typeof EDITOR_REGISTOS_CACHE !== 'undefined' ? EDITOR_REGISTOS_CACHE : [], (typeof PL !== 'undefined' && PL.excecoes) || [], typeof FERIAS_CACHE !== 'undefined' ? FERIAS_CACHE : [], typeof ATRIBUICOES_CACHE !== 'undefined' ? ATRIBUICOES_CACHE : [], (typeof PL !== 'undefined' && PL.atrib) || []];
    for (const lista of procura) { const x = (lista || []).find(o => o && o.id === p.id); if (x) { if (x.dataInicio) intervalo(x.dataInicio, x.dataFim); else if (x.semanaInicio) { const d = new Date(String(x.semanaInicio).slice(0, 10) + 'T12:00:00'); const f = new Date(d); f.setDate(d.getDate() + 6); intervalo(x.semanaInicio, f.toISOString().slice(0, 10)); } else add(x.data); break; } }
  }
  return out;
}
async function fechoVerificarAccao(p) {
  if (!FECHO_ACCOES_ESCRITA.has(p.acao)) return null;
  if (FECHOS_CACHE === null) await fechoCarregarLista();
  if (!FECHOS_CACHE.some(f => f.estado === 'fechado')) return null;
  const d = fechoDatasDaAccao(p).find(x => fechoPeriodoFechado(x));
  if (!d) return null;
  const f = fechoPeriodoFechado(d);
  return `O período de ${f.de.split('-').reverse().join('/')} a ${f.ate.split('-').reverse().join('/')} está fechado (dia ${d.split('-').reverse().join('/')}). Para alterar, o Master tem de o reabrir em Gestão → 🔒 Fecho do mês.`;
}

function fechoInjetarSeparador() {
  const vista = document.getElementById('view-gestao');
  if (!vista || document.getElementById('gpanel-fecho')) return;
  const tabs = [...vista.querySelectorAll('.gestao-tab')];
  if (!tabs.length) return;
  const btn = document.createElement('button');
  btn.className = 'gestao-tab'; btn.textContent = '🔒 Fecho do mês';
  btn.onclick = function () { showGestaoTab('fecho', this); };
  const antes = tabs.find(t => /Mapa Mensal/.test(t.textContent));
  if (antes) antes.after(btn); else tabs[tabs.length - 1].after(btn);
  const painel = document.createElement('div');
  painel.className = 'gestao-panel'; painel.id = 'gpanel-fecho';
  painel.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:.75rem;align-items:flex-end;justify-content:space-between;margin-bottom:1rem">
      <div style="font-size:.85rem;color:var(--text-muted);max-width:640px">Período de 26 a 25. Resolve a lista de verificação, confere os totais e fecha. O que fica fechado é o que vai para a contabilidade; depois disso o portal não deixa alterar registos, exceções, atribuições, férias nem aprovações desse período (o Master pode reabrir, com motivo).</div>
      <div style="display:flex;gap:.5rem;align-items:flex-end"><div><label class="form-label">Período (mês do dia 25)</label><input type="month" class="form-input" id="fecho-periodo" style="width:auto;padding:.5rem .6rem"></div>
      <button class="btn-primary" style="width:auto;padding:.6rem 1rem;background:var(--success)" onclick="fechoCarregar()">🔍 Ver</button></div>
    </div>
    <div id="fecho-conteudo"><div class="panel" style="text-align:center;color:var(--text-muted)">Escolhe o período e carrega em Ver.</div></div>`;
  const ultimo = [...vista.querySelectorAll('.gestao-panel')].pop();
  (ultimo ? ultimo.parentNode : vista).appendChild(painel);
  const h = new Date(); let a = h.getFullYear(), m = h.getMonth() + 1; if (h.getDate() <= 25) { m--; if (m === 0) { m = 12; a--; } }
  document.getElementById('fecho-periodo').value = `${a}-${String(m).padStart(2, '0')}`;
}

const FECHO_COLS = [['total', 'Total'], ['normal', 'Normal'], ['noturno', 'Nocturno'], ['sabado', 'Sábado'], ['domingo', 'Domingo'], ['feriado', 'Feriado'],
  ['extraBrutoMin', 'Extra (bruto)'], ['faltaBrutaMin', 'Falta (bruta)'], ['compensadoMin', 'Compensado'], ['extraPrimeiraLiq', '1ª H. Extra'], ['extraSubsequenteLiq', 'H. Extra Seg.'], ['faltaLiqMin', 'Em falta']];
const FECHO_DIAS = [['ferias', '🏖 Férias'], ['baixa_medica', '🏥 Baixa'], ['licenca', '📄 Licença'], ['outro', '❓ Outro']];
const fechoData = d => String(d || '').slice(0, 10).split('-').reverse().join('/');

async function fechoCarregar() {
  const periodo = document.getElementById('fecho-periodo').value;
  const el = document.getElementById('fecho-conteudo');
  if (!periodo) return;
  el.innerHTML = '<div class="panel" style="text-align:center;color:var(--text-muted)">A calcular… (pode demorar uns segundos)</div>';
  const r = await assApi({ acao: 'fechoEstado', periodo });
  if (!r || !r.ok) { el.innerHTML = `<div class="panel" style="color:var(--danger)">${esc((r && r.erro) || 'Erro ao carregar.')}</div>`; return; }
  FECHO_ATUAL = r;
  fechoRender();
}

function fechoRender() {
  const r = FECHO_ATUAL, el = document.getElementById('fecho-conteudo'); if (!r) return;
  const master = SESSION.role === 'master';
  const fechado = r.fecho && r.fecho.estado === 'fechado';
  const linhas = fechado && Array.isArray(r.fecho.snapshot) ? r.fecho.snapshot : r.mapaAtual;
  const chk = r.checklist || { lista: {}, bloqueios: [] };
  const L = chk.lista;
  const bloco = (titulo, itens, fmt, bloqueia) => `<details ${itens.length && bloqueia ? 'open' : ''} style="border:1px solid var(--gray-light);border-radius:10px;padding:.5rem .8rem;margin-bottom:.5rem;background:${itens.length ? (bloqueia ? '#fef2f2' : '#fff7ed') : '#f0fdf4'}">
      <summary style="cursor:pointer;font-weight:700;font-size:.85rem">${itens.length ? (bloqueia ? '⛔' : '⚠') : '✅'} ${titulo}: ${itens.length}</summary>
      ${itens.length ? `<div style="font-size:.78rem;margin-top:.4rem;max-height:220px;overflow:auto">${itens.map(fmt).join('<br>')}</div>` : ''}</details>`;
  const estadoHtml = fechado
    ? `<span style="background:#e6f9f3;color:#00795a;border-radius:999px;padding:.35rem .8rem;font-weight:700;font-size:.82rem">🔒 Fechado · versão ${r.fecho.versao} · por ${esc(r.fecho.fechadoPor)} em ${esc(r.fecho.fechadoEm)}</span>`
    : `<span style="background:#fff7ed;color:#b45309;border-radius:999px;padding:.35rem .8rem;font-weight:700;font-size:.82rem">🔓 Aberto${r.fecho && r.fecho.versao ? ` (reaberto — última versão fechada: ${r.fecho.versao})` : ''}</span>`;
  const hist = (r.fecho && r.fecho.historico) || [];
  const dif = (fechado && r.fecho.diferencasParaAnterior) || [];
  const tabela = `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Colaborador</th>${FECHO_COLS.map(([, t]) => `<th>${t}</th>`).join('')}${FECHO_DIAS.map(([, t]) => `<th>${t}</th>`).join('')}</tr></thead><tbody>
    ${linhas.map(o => `<tr><td style="font-weight:700">${esc(o.nome)}</td>${FECHO_COLS.map(([k]) => `<td style="${k === 'faltaLiqMin' && o[k] ? 'color:var(--danger);font-weight:700' : k === 'compensadoMin' && o[k] ? 'color:#b45309' : ''}${k === 'total' ? ';font-weight:800' : ''}">${o[k] ? minParaHoraH(o[k]) : '—'}</td>`).join('')}${FECHO_DIAS.map(([k]) => `<td style="text-align:center">${o[k] || 0}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${1 + FECHO_COLS.length + FECHO_DIAS.length}">Sem dados.</td></tr>`}
    </tbody></table></div>
    <div style="font-size:.72rem;color:var(--text-muted);margin-top:.5rem">Compensado = horas extra que abatem às horas em falta no período (2h extra e 1h em falta → 1h extra e 0h em falta). Desconta primeiro na 1ª hora extra. Dias de férias/baixa/licença/outro = dias úteis dentro do período. Nocturno = todas as horas das 20h às 7h, e acumula com Sábado, Domingo, Feriado e horas extra (por isso as colunas podem somar mais do que o Total).</div>`;
  el.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;justify-content:space-between;margin-bottom:1rem">
      <div><b>Período ${fechoData(r.de)} a ${fechoData(r.ate)}</b> &nbsp; ${estadoHtml}</div>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap">
        <button class="btn-primary" style="width:auto;padding:.55rem 1rem;background:var(--teal)" onclick="fechoExportarExcel()">⬇ Excel ${fechado ? '(fechado)' : '(pré-visualização)'}</button>
        ${master && !fechado ? `<button class="btn-primary" style="width:auto;padding:.55rem 1rem;background:${chk.bloqueios.length ? '#9ab0b0' : 'var(--danger)'}" ${chk.bloqueios.length ? 'disabled title="Resolve primeiro os pontos ⛔ da lista"' : ''} onclick="fechoFechar()">🔒 Fechar período</button>` : ''}
        ${master && fechado ? `<button class="btn-primary" style="width:auto;padding:.55rem 1rem;background:#b45309" onclick="fechoReabrir()">🔓 Reabrir</button>` : ''}
      </div>
    </div>
    ${fechado ? '' : `<div class="panel" style="margin-bottom:1rem"><div style="font-weight:700;margin-bottom:.5rem">Lista de verificação</div>
      ${chk.bloqueios.length ? `<div style="color:var(--danger);font-size:.82rem;margin-bottom:.5rem">Ainda não é possível fechar: ${esc(chk.bloqueios.join(' '))}</div>` : '<div style="color:#00795a;font-size:.82rem;margin-bottom:.5rem">✓ Pode fechar-se.</div>'}
      ${bloco('Aprovações pendentes (Gestão → Aprovações)', L.aprovacoesPendentes || [], x => `${fechoData(x.data)} · ${esc(x.nome)} · ${esc(x.tipo)}`, true)}
      ${bloco('Entradas sem saída (Gestão → Editor Registos)', L.entradasSemSaida || [], x => `${fechoData(x.data)} · ${esc(x.nome)} · conta ${minParaHoraH(x.horasMin)} em falta`, true)}
      ${bloco('Férias/ausências pendentes (Gestão → Férias)', L.feriasPendentes || [], x => `${fechoData(x.de)}–${fechoData(x.ate)} · ${esc(x.nome)} · ${esc(x.tipo)}`, true)}
      ${bloco('Dias sem registo (contam como falta — confirma se falta lançar férias, baixa ou uma exceção)', L.diasSemRegisto || [], x => `${fechoData(x.data)} · ${esc(x.nome)} · ${minParaHoraH(x.horasMin)}`, false)}
    </div>`}
    ${dif.length ? `<div class="panel" style="margin-bottom:1rem;border-left:3px solid #b45309"><div style="font-weight:700;margin-bottom:.4rem">Diferenças para a versão anterior (a comunicar à contabilidade como acerto)</div><div style="font-size:.8rem">${dif.map(d => `<b>${esc(d.nome)}</b>: ${d.mudancas.map(m => `${esc((FECHO_COLS.concat(FECHO_DIAS).find(c => c[0] === m.campo) || [m.campo, m.campo])[1])} ${['ferias', 'baixa_medica', 'licenca', 'outro'].includes(m.campo) ? m.antes + ' → ' + m.depois : minParaHoraH(m.antes) + ' → ' + minParaHoraH(m.depois)}`).join(' · ')}`).join('<br>')}</div></div>` : ''}
    <div class="panel">${fechado ? '' : '<div style="font-size:.78rem;color:#b45309;margin-bottom:.5rem">Pré-visualização — os valores ainda podem mudar até o período ser fechado.</div>'}${tabela}</div>
    ${hist.length ? `<div style="font-size:.75rem;color:var(--text-muted);margin-top:.6rem">Histórico: ${hist.map(h => `${esc(h.acao)}${h.versao ? ' v' + h.versao : ''} por ${esc(h.por)} em ${esc(h.em)}${h.motivo ? ' — "' + esc(h.motivo) + '"' : ''}`).join(' · ')}</div>` : ''}`;
}

async function fechoFechar() {
  const r0 = FECHO_ATUAL; if (!r0) return;
  if (!confirm(`Fechar o período de ${fechoData(r0.de)} a ${fechoData(r0.ate)}?\n\nFica guardada a fotografia dos totais (é o que vai para a contabilidade) e deixam de ser possíveis alterações com datas deste período.`)) return;
  const r = await assApi({ acao: 'fecharPeriodo', periodo: r0.periodo });
  if (!r || !r.ok) { alert((r && r.erro) || 'Não foi possível fechar.'); await fechoCarregar(); return; }
  FECHOS_CACHE = null;
  await fechoCarregar();
  alert(`Período fechado (versão ${r.versao}).${r.diferencas && r.diferencas.length ? ' Há diferenças para a versão anterior — vê o quadro laranja.' : ''} Exporta o Excel para enviar à contabilidade.`);
}
async function fechoReabrir() {
  const r0 = FECHO_ATUAL; if (!r0) return;
  const motivo = prompt(`Reabrir o período de ${fechoData(r0.de)} a ${fechoData(r0.ate)}.\n\nMotivo (obrigatório):`);
  if (!motivo || !motivo.trim()) return;
  const r = await assApi({ acao: 'reabrirPeriodo', periodo: r0.periodo, motivo: motivo.trim() });
  if (!r || !r.ok) { alert((r && r.erro) || 'Não foi possível reabrir.'); return; }
  FECHOS_CACHE = null;
  await fechoCarregar();
}
function fechoCarregarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((ok, falha) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = () => ok(window.XLSX); s.onerror = () => falha(new Error('Não foi possível carregar a biblioteca do Excel.')); document.head.appendChild(s); });
}
async function fechoExportarExcel() {
  const r = FECHO_ATUAL; if (!r) return;
  let X; try { X = await fechoCarregarXLSX(); } catch (e) { alert(e.message); return; }
  const fechado = r.fecho && r.fecho.estado === 'fechado';
  const linhas = fechado && Array.isArray(r.fecho.snapshot) ? r.fecho.snapshot : r.mapaAtual;
  const h = m => Math.round((Number(m) || 0) / 60 * 100) / 100;
  const cab = ['Colaborador', ...FECHO_COLS.map(([, t]) => t + ' (h)'), ...FECHO_DIAS.map(([, t]) => t.replace(/^\S+\s/, '') + ' (dias)')];
  const dados = linhas.map(o => [o.nome, ...FECHO_COLS.map(([k]) => h(o[k])), ...FECHO_DIAS.map(([k]) => o[k] || 0)]);
  const topo = [[`Mapa de horas — período ${fechoData(r.de)} a ${fechoData(r.ate)}`], [fechado ? `FECHADO · versão ${r.fecho.versao} · por ${r.fecho.fechadoPor} em ${r.fecho.fechadoEm}` : 'PRÉ-VISUALIZAÇÃO (período ainda aberto)'], ['Horas extra compensam as horas em falta dentro do período; "1ª H. Extra", "H. Extra Seg." e "Em falta" já estão compensadas.'], []];
  const ws = X.utils.aoa_to_sheet(topo.concat([cab], dados));
  ws['!cols'] = [{ wch: 26 }].concat(cab.slice(1).map(() => ({ wch: 13 })));
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Mapa');
  const det = [['Colaborador', 'Data', 'Motivo', 'Previsto (h)', 'Trabalhado (h)', 'Em falta (h)']];
  (r.mapaAtual || []).forEach(o => (o.faltasDias || []).forEach(d => det.push([o.nome, fechoData(d.data), ({ sem_registo: 'sem registo', sem_saida: 'entrada sem saída', parcial: 'horário não cumprido' })[d.motivo] || d.motivo, h(d.previstoMin), h(d.trabalhadoMin), h(d.faltaMin)])));
  const ws2 = X.utils.aoa_to_sheet(det); ws2['!cols'] = [{ wch: 26 }, { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 12 }];
  X.utils.book_append_sheet(wb, ws2, 'Faltas (detalhe)');
  X.writeFile(wb, `mapa_horas_${r.periodo}${fechado ? '_fechado_v' + r.fecho.versao : '_previsualizacao'}.xlsx`);
}
try { fechoInjetarSeparador(); } catch (_) {}


// ═══════════════════════════════════════════════════════════════════════════
//  SALDO DE FÉRIAS (2026-12-28) — Gestão → Férias e "As Minhas Férias"
// ═══════════════════════════════════════════════════════════════════════════
// Servidor: lib/feriasSaldo.js no Cloud Run do registo de ponto. Direito por
// omissão 22 dias úteis; o Master altera direito/transitados por pessoa e ano.
// Gozados = dias úteis de férias aprovadas nesse ano (baixas não descontam).
let FSAL = { ano: null, linhas: [], edit: null };
function fsalInjetar() {
  const painel = document.getElementById('gpanel-ferias');
  if (!painel || document.getElementById('fsal-caixa')) return;
  const caixa = document.createElement('div');
  caixa.id = 'fsal-caixa'; caixa.className = 'panel'; caixa.style.marginBottom = '1.25rem';
  caixa.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:.75rem;margin-bottom:.75rem">
      <div><div style="font-weight:700">📊 Saldo de férias</div><div style="font-size:.75rem;color:var(--text-muted)">Dias úteis · direito por omissão 22 · gozados = férias aprovadas nesse ano (baixas, licenças e "outro" não descontam) · transitados podem ser gozados até 30/04</div></div>
      <div style="display:flex;gap:.5rem;align-items:flex-end"><div><label class="form-label">Ano</label><input type="number" class="form-input" id="fsal-ano" style="width:100px;padding:.45rem .6rem"></div>
      <button class="btn-primary" style="width:auto;padding:.5rem 1rem;background:var(--success)" onclick="fsalCarregar()">🔍 Ver saldo</button></div></div>
    <div id="fsal-lista" style="font-size:.85rem;color:var(--text-muted)">Escolhe o ano e carrega em "Ver saldo".</div>`;
  painel.insertBefore(caixa, painel.firstChild);
  document.getElementById('fsal-ano').value = new Date().getFullYear();
}
async function fsalCarregar() {
  const ano = Number(document.getElementById('fsal-ano').value) || new Date().getFullYear();
  const el = document.getElementById('fsal-lista');
  el.innerHTML = 'A carregar…';
  const r = await assApi({ acao: 'feriasSaldos', ano });
  if (!r || !r.ok) { el.innerHTML = `<span style="color:var(--danger)">${esc((r && r.erro) || 'Erro ao carregar o saldo.')}</span>`; return; }
  FSAL = { ano: r.ano, linhas: r.saldos, edit: null };
  fsalRender();
}
function fsalRender() {
  const el = document.getElementById('fsal-lista'); if (!el) return;
  const master = SESSION.role === 'master';
  const n = v => (Math.round(v * 10) / 10).toLocaleString('pt-PT');
  // Sugestão pelo CCT ACA cl. 55.ª (22 + majoração por faltas do ano anterior,
  // baixas médicas incluídas) — calculada no servidor, só mostrada.
  const sug = l => {
    const g = l.sugestao; if (!g) return '—';
    const det = `${g.anoFaltas}: ${minParaHoraH(g.horasEmFaltaMin || 0)} em falta (= ${g.diasHorasEmFalta || 0} dia(s) de 8h) + ${g.diasBaixa} dia(s) úteis de baixa médica = ${g.faltas} falta(s)${g.injustificadas ? ` · ${g.injustificadas} injustificada(s) → sem majoração` : ''}${g.parcial ? ` · ATENÇÃO: ${g.anoFaltas} não está todo no portal (faltas só desde set/2026)` : ''}`;
    const igual = g.direito === l.direito;
    return `<span title="${esc(det)}" style="font-weight:700;color:${igual ? 'var(--text-muted)' : '#b45309'}">${g.direito}${g.parcial ? '*' : ''}</span>${master && !igual ? ` <button class="btn-sm teal" title="Usar ${g.direito} como direito de ${FSAL.ano}" onclick="fsalUsarSugestao('${esc(l.username)}')">usar</button>` : ''}`;
  };
  const comSug = FSAL.linhas.some(l => l.sugestao);
  const sugTd = l => comSug ? `<td>${sug(l)}</td>` : '';
  const linhas = FSAL.linhas.map(l => {
    const cor = l.saldo < 0 ? 'var(--danger)' : l.saldo === 0 ? 'var(--text-muted)' : 'var(--teal)';
    if (FSAL.edit === l.username) {
      return `<tr><td style="font-weight:600">${esc(l.nome)}</td>
        <td><input class="form-input" id="fsal-dir" style="width:70px;padding:.3rem .4rem" value="${l.direitoPorOmissao ? '' : l.direito}" placeholder="22"></td>
        <td><input class="form-input" id="fsal-tra" style="width:70px;padding:.3rem .4rem" value="${l.transitados || ''}" placeholder="0"></td>
        ${sugTd(l)}<td>${n(l.gozados)}</td><td>${l.pendentes ? n(l.pendentes) : '—'}</td><td>—</td>
        <td><input class="form-input" id="fsal-nota" style="padding:.3rem .4rem;font-size:.78rem" value="${esc(l.nota)}" placeholder="Nota (ex.: suspendeu férias de dez/2026 a pedido próprio)"></td>
        <td style="white-space:nowrap"><button class="btn-sm teal" onclick="fsalGuardar('${esc(l.username)}')">Guardar</button> <button class="btn-sm" onclick="FSAL.edit=null;fsalRender()">✕</button></td></tr>`;
    }
    return `<tr><td style="font-weight:600">${esc(l.nome)}</td>
      <td>${n(l.direito)}${l.direitoPorOmissao ? '' : ' ✎'}</td><td>${l.transitados ? n(l.transitados) : '—'}</td>
      ${sugTd(l)}<td>${n(l.gozados)}</td><td>${l.pendentes ? `<span style="color:#b45309">${n(l.pendentes)}</span>` : '—'}</td>
      <td style="font-weight:800;color:${cor}">${n(l.saldo)}</td>
      <td style="font-size:.75rem;color:var(--text-muted)">${esc(l.nota)}</td>
      <td>${master ? `<button class="btn-sm" title="Alterar direito / transitados" onclick="FSAL.edit='${esc(l.username)}';fsalRender()">✎</button>` : ''}</td></tr>`;
  }).join('');
  el.innerHTML = `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Colaborador</th><th>Direito ${FSAL.ano}</th><th>Transitados</th>${comSug ? '<th title="CCT ACA cl. 55.ª: 22 dias + 3/2/1 com até 1/2/3 faltas no ano anterior (baixas médicas contam; falta injustificada tira a majoração)">Sugestão CCT</th>' : ''}<th>Gozados</th><th>Pendentes</th><th>Saldo</th><th>Nota</th><th></th></tr></thead><tbody>${linhas || `<tr><td colspan="${comSug ? 9 : 8}">Sem colaboradores.</td></tr>`}</tbody></table></div>
    <div style="font-size:.72rem;color:var(--text-muted);margin-top:.5rem">Saldo = direito + transitados − gozados. Pendentes ainda não descontam. ✎ = direito alterado à mão (ex.: ano de admissão). ${comSug ? 'Sugestão CCT: põe o rato por cima para ver as faltas contadas.' : 'A sugestão pelo CCT (majoração por faltas) aparece a partir das férias de 2028, com o histórico completo de 2027.'}</div>`;
}
async function fsalUsarSugestao(username) {
  const l = FSAL.linhas.find(x => x.username === username); if (!l || !l.sugestao) return;
  const g = l.sugestao;
  if (!confirm(`Pôr ${g.direito} dias de direito em ${FSAL.ano} para ${l.nome}?${g.parcial ? `\n\nAtenção: as faltas de ${g.anoFaltas} só estão no portal desde setembro de 2026.` : ''}`)) return;
  const r = await assApi({ acao: 'feriasDefinirSaldo', colaborador: username, ano: FSAL.ano, diasDireito: g.direito, diasTransitados: l.transitados || '',
    nota: l.nota || `CCT ACA cl. 55.ª — ${g.faltas} falta(s) em ${g.anoFaltas}` });
  if (!r || !r.ok) { alert((r && r.erro) || 'Não foi possível guardar.'); return; }
  await fsalCarregar();
}
async function fsalGuardar(username) {
  const r = await assApi({ acao: 'feriasDefinirSaldo', colaborador: username, ano: FSAL.ano,
    diasDireito: document.getElementById('fsal-dir').value.trim(), diasTransitados: document.getElementById('fsal-tra').value.trim(),
    nota: document.getElementById('fsal-nota').value.trim() });
  if (!r || !r.ok) { alert((r && r.erro) || 'Não foi possível guardar.'); return; }
  await fsalCarregar();
}
// "As Minhas Férias": linha com o próprio saldo, por cima da lista.
async function fsalMeuSaldo(ano) {
  const painel = document.getElementById('gpanel-minhasferias'); if (!painel) return;
  let el = document.getElementById('fsal-meu');
  if (!el) { el = document.createElement('div'); el.id = 'fsal-meu'; el.style.cssText = 'background:var(--teal-pale);border-radius:10px;padding:.7rem 1rem;margin-bottom:1rem;font-size:.85rem'; const lista = painel.querySelector('.panel'); painel.insertBefore(el, lista || null); }
  ano = Number(ano) || new Date().getFullYear();
  const r = await assApi({ acao: 'feriasSaldos', ano });
  const l = r && r.ok && r.saldos.find(x => x.username === SESSION.username);
  if (!l) { el.style.display = 'none'; return; }
  el.style.display = '';
  const n = v => (Math.round(v * 10) / 10).toLocaleString('pt-PT');
  el.innerHTML = `🏖 <b>O teu saldo de férias ${r.ano}:</b> ${n(l.direito)} dias de direito${l.transitados ? ` + ${n(l.transitados)} transitados` : ''} − ${n(l.gozados)} gozados = <b style="color:var(--teal);font-size:1rem">${n(l.saldo)} dias úteis</b>${l.pendentes ? ` <span style="color:#b45309">(${n(l.pendentes)} em pedidos pendentes)</span>` : ''}`;
}

function showGestaoTab(id, btn) {
  document.querySelectorAll('.gestao-panel').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.gestao-tab').forEach(t=>t.classList.remove('active'));
  document.getElementById('gpanel-'+id).classList.add('active');
  if (btn) btn.classList.add('active');
  if (id==='turnos') carregarTurnos();
  if (id==='avisos') carregarAvisosEquipa();
  if (id==='planear') plAbrir();
  if (id==='fecho') { fechoInjetarSeparador(); fechoCarregar(); }
  if (id==='ferias') fsalInjetar();
  if (id==='balizas') carregarBalizas();
  if (id==='horarios') {
    const carregarHor=()=>{ popularSelectLocal('hor-local'); popularSelectLocal('at-local'); carregarHorariosTipo(); popularFiltrosAtribuicoes(); popularFiltrosExcecoes(); };
    if (!LOCAIS_CACHE.length) carregarLocaisCache().then(carregarHor);
    else carregarHor();
    const hor=document.getElementById('hor-semana');
    if (hor&&!hor.value) hor.value=segundaFeira(new Date());
    const horMes=document.getElementById('hor-mes');
    if (horMes&&!horMes.value) { const h=new Date(); horMes.value=h.getFullYear()+'-'+String(h.getMonth()+1).padStart(2,'0'); }
  }
  // 2026-09-10: deixaram de carregar automaticamente ao abrir a aba (pedido
  // do Ricardo, mesmo padrão já aplicado a Atribuições/Exceções) — só
  // preenchem os dropdowns/o ano por omissão; os dados só vêm depois de
  // clicar em "Procurar"/"Actualizar".
  if (id==='ferias') {
    popularSelectLocal('fer-local'); popularColaboradoresSelect('fer-colaborador');
    const anoInp=document.getElementById('fer-filtro-ano');
    if (anoInp && !anoInp.value) anoInp.value = new Date().getFullYear();
  }
  if (id==='mapaferias') {
    const anoInp=document.getElementById('mapaferias-ano');
    if (anoInp && !anoInp.value) anoInp.value = new Date().getFullYear();
  }
  if (id==='aprovacoes') { aprovInjetarFiltros(); carregarAprovacoes(); }
  if (id==='mapa') {
    popularSelectLocal('mapa-local');
    const optTodos = document.querySelector('#mapa-local option[value=""]');
    if (optTodos) optTodos.textContent = 'Todos os locais';
  }
  if (id==='editorregistos') { popularColaboradoresSelect('editor-colaborador'); if (!LOCAIS_CACHE.length) carregarLocaisCache(); }
}
window.showGestaoTab = showGestaoTab;

// ═══════════════════════════════════════
//  OCUPAÇÃO DIÁRIA — vista de topo, visível a todos os colaboradores
// ═══════════════════════════════════════
function initOcupacaoDiaria() {
  const od=document.getElementById('ocup-data');
  if (od && !od.value) { const d=new Date(); od.value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  carregarOcupacaoDiaria();
}
window.initOcupacaoDiaria = initOcupacaoDiaria;

// ═══════════════════════════════════════
//  OCUPAÇÃO DIÁRIA — todas as lojas, registos reais
// ═══════════════════════════════════════
async function carregarOcupacaoDiaria() {
  const data=document.getElementById('ocup-data').value;
  const cont=document.getElementById('ocupacao-conteudo');
  if(!data){ cont.innerHTML='<div style="text-align:center;padding:2rem;color:var(--text-muted);grid-column:1/-1">Selecione uma data.</div>'; return; }
  const r=await assApi({acao:'ocupacaoDiaria',data});
  if(!r.ok){ cont.innerHTML=`<div style="text-align:center;padding:2rem;color:var(--danger);grid-column:1/-1">${r.erro||'Erro ao carregar.'}</div>`; return; }
  if(!r.locais||!r.locais.length){ cont.innerHTML='<div style="text-align:center;padding:2rem;color:var(--text-muted);grid-column:1/-1">Sem locais activos.</div>'; return; }

  const pausaAbertaDesde = p => {
    if(p.pausa1InicioMin!=null && p.pausa1FimMin==null) return p.pausa1InicioMin;
    if(p.pausa2InicioMin!=null && p.pausa2FimMin==null) return p.pausa2InicioMin;
    if(p.pausa3InicioMin!=null && p.pausa3FimMin==null) return p.pausa3InicioMin;
    return null;
  };

  cont.innerHTML=r.locais.map(l=>{
    const semSaida = l.presentes.filter(p=>p.saidaRealMin==null);
    const emPausa  = semSaida.filter(p=>pausaAbertaDesde(p)!=null);
    const agora    = semSaida.filter(p=>pausaAbertaDesde(p)==null);
    const saidos   = l.presentes.filter(p=>p.saidaRealMin!=null);

    const linha = (nome,cor,texto) => `<div style="display:flex;justify-content:space-between;padding:.3rem 0;font-size:.82rem;border-bottom:1px solid var(--gray-light)">
      <span>${esc(nome)}</span><span style="color:${cor};font-weight:600">${esc(texto)}</span>
    </div>`;

    const agoraHtml  = agora.map(p=>linha(p.nome,'var(--success)',`${minParaHora(p.entradaRealMin)} → em curso`)).join('');
    const pausaHtml   = emPausa.map(p=>linha(p.nome,'var(--warning)',`em pausa desde ${minParaHora(pausaAbertaDesde(p))}`)).join('');
    const saidosHtml  = saidos.map(p=>linha(p.nome,'var(--text-muted)',`${minParaHora(p.entradaRealMin)} → ${minParaHora(p.saidaRealMin)}`)).join('');
    const ausentesHtml = l.ausentes.map(a=>linha(a.nome,'var(--danger)',`previsto ${minParaHora(a.inicioPrevMin)}`)).join('');
    // 2026-10-09 — colaboradores de férias/baixa médica/licença aprovada não
    // são "ausentes" no sentido de alarme (esqueceram-se de bater o ponto);
    // mostram-se à parte, com o mesmo amarelo já usado no Mapa Mensal.
    const feriasLabel = { ferias:'Férias', baixa_medica:'Baixa médica', licenca:'Licença', outro:'Ausência aprovada' };
    const feriasHtml = (l.ferias||[]).map(a=>linha(a.nome,'var(--warning)',feriasLabel[a.tipoAusencia]||'Ausência aprovada')).join('');

    const badgeParts=[];
    if(agora.length) badgeParts.push(`${agora.length} presente(s) agora`);
    if(emPausa.length) badgeParts.push(`${emPausa.length} em pausa`);
    if(saidos.length) badgeParts.push(`${saidos.length} já saiu/saíram`);
    if(l.ausentes.length) badgeParts.push(`${l.ausentes.length} ausente(s)`);
    if((l.ferias||[]).length) badgeParts.push(`${l.ferias.length} de férias`);
    const badge = badgeParts.length ? badgeParts.join(' · ') : 'Sem movimento';

    const secao = (titulo,cor,html) => html
      ? `<div style="margin-top:.6rem;font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:${cor}">${titulo}</div>${html}`
      : '';

    const semNada = !agora.length && !emPausa.length && !saidos.length && !l.ausentes.length && !(l.ferias||[]).length;

    return `<div class="panel">
      <div class="panel-header"><div class="panel-title"><div class="dot"></div>${esc(l.localNome)}</div><span class="panel-badge">${esc(badge)}</span></div>
      ${semNada ? '<div style="font-size:.78rem;color:var(--text-muted);padding:.3rem 0">Sem presenças registadas.</div>' : ''}
      ${secao('Presentes agora','var(--success)',agoraHtml)}
      ${secao('Em pausa','var(--warning)',pausaHtml)}
      ${secao('Já saíram hoje','var(--text-muted)',saidosHtml)}
      ${secao('Ausentes (escalados, sem registo)','var(--danger)',ausentesHtml)}
      ${secao('De férias / ausência aprovada','var(--warning)',feriasHtml)}
    </div>`;
  }).join('');
}
window.carregarOcupacaoDiaria = carregarOcupacaoDiaria;

async function gestaoActivar() {
  await Promise.all([carregarLocaisCache(),carregarColaboradoresCache()]);
  // Um único pedido em vez de 3 em paralelo (IPs + Utilizadores + badge de
  // aprovações) — cada pedido conta contra a mesma quota partilhada de
  // execuções simultâneas do Apps Script (ver 12º seguimento, 2026-09-10),
  // por isso abrir "Gestão" deixa de "gastar" 3 lugares de uma vez.
  const dadosIniciais = await api({acao:'gestaoDadosIniciais',ip:SESSION.ip,username:SESSION.username,password:SESSION.password});
  if (dadosIniciais.ok) {
    renderIPs(dadosIniciais.ips);
    renderUtilizadores(dadosIniciais.utilizadores);
    renderAprovacoesBadge(dadosIniciais.aprovacoesPendentes);
  }
  const hor=document.getElementById('hor-semana'); if (hor) hor.value=segundaFeira(new Date());
  const mes=document.getElementById('mapa-mes'); if (mes) { const h=new Date(); mes.value=h.getFullYear()+'-'+String(h.getMonth()+1).padStart(2,'0'); }
  const tabEditor = document.getElementById('tab-editorregistos');
  if (tabEditor) tabEditor.style.display = (SESSION.role === 'master') ? '' : 'none';
}

// ═══════════════════════════════════════════════════════════════════════════
// EDITOR DE REGISTOS (só master)
// ═══════════════════════════════════════════════════════════════════════════
let EDITOR_REGISTOS_CACHE = [];

async function buscarRegistosEditor() {
  const err = document.getElementById('editor-err');
  err.style.display = 'none';
  const username = document.getElementById('editor-colaborador').value;
  if (!username) { showAlert(err, 'Escolhe um colaborador.'); return; }
  const data = document.getElementById('editor-data').value; // opcional
  const filtros = { username };
  if (data) filtros.data = data;

  const r = await assApi({ acao: 'listarRegistosEditor', filtros });
  if (!r.ok) { showAlert(err, r.erro); return; }
  EDITOR_REGISTOS_CACHE = r.registos;
  renderEditorRegistos();
}

function renderEditorRegistos() {
  const container = document.getElementById('editor-lista');
  if (!EDITOR_REGISTOS_CACHE.length) {
    container.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem registos para este colaborador (e filtro de data, se indicado).</div>';
    return;
  }
  container.innerHTML = `<table class="tbl"><thead><tr>
    <th>Data</th><th>Local</th><th>Entrada</th><th>Saída</th><th>Pausa 1</th><th>Pausa 2</th><th>Estado</th><th>Total</th><th></th>
  </tr></thead><tbody>${EDITOR_REGISTOS_CACHE.map(r => {
    const p1 = (r.pausa1InicioMin!=='' ) ? `${horaComReal(r.pausa1InicioMin, r.pausa1InicioRegistadoMin)}–${r.pausa1FimMin!==''?horaComReal(r.pausa1FimMin, r.pausa1FimRegistadoMin):'…'}` : '—';
    const p2 = (r.pausa2InicioMin!=='' ) ? `${horaComReal(r.pausa2InicioMin, r.pausa2InicioRegistadoMin)}–${r.pausa2FimMin!==''?horaComReal(r.pausa2FimMin, r.pausa2FimRegistadoMin):'…'}` : '—';
    const badgeManual = r.criadoManualmente ? ' <span style="font-size:.68rem;color:#d97706;font-weight:700" title="Criado manualmente por correcção">🖊 manual</span>' : '';
    const nomeLocal = (LOCAIS_CACHE.find(l => l.id === r.localId) || {}).nome || r.localId || '—';
    return `<tr>
      <td style="font-weight:600">${assFormatarData(r.data)}${badgeManual}</td>
      <td style="font-size:.78rem">${esc(nomeLocal)}</td>
      <td>${horaComReal(r.entradaRealMin, r.entradaRegistadaMin)}</td>
      <td>${horaComReal(r.saidaRealMin, r.saidaRegistadaMin)}</td>
      <td style="font-size:.75rem;color:var(--text-muted)">${p1}</td>
      <td style="font-size:.75rem;color:var(--text-muted)">${p2}</td>
      <td style="font-size:.78rem">${esc(r.estado)||'—'}</td>
      <td>${r.totalTrabalhadoMin?minParaHoraH(r.totalTrabalhadoMin):'—'}</td>
      <td style="white-space:nowrap">
        <button class="btn-sm teal" onclick="abrirEditarRegisto('${r.id}')">ed Editar</button>
        <button class="btn-sm danger" onclick="apagarRegistoEditor('${r.id}','${assFormatarData(r.data)}')">x</button>
        <button class="btn-sm" onclick="abrirHistoricoRegisto('${r.id}')" title="Ver histórico de alterações">🕘</button>
      </td>
    </tr>`;
  }).join('')}</tbody></table>`;
}

function abrirEditarRegisto(id) {
  const r = EDITOR_REGISTOS_CACHE.find(x => x.id === id);
  if (!r) return;
  document.getElementById('editor-registo-id').value = id;
  document.getElementById('editor-registo-info').textContent = `${assFormatarData(r.data)} — ${r.username || ''}`;
  // Local (2026-09-12, pedido do Ricardo): permite corrigir a loja onde o
  // registo ficou associado, além dos horários já editáveis.
  const definirLocal = () => { popularSelectLocal('editor-registo-local'); document.getElementById('editor-registo-local').value = r.localId || ''; };
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(definirLocal); else definirLocal();
  document.getElementById('editor-entrada').value = r.entradaRealMin!==''?minParaHoraInput(r.entradaRealMin):'';
  document.getElementById('editor-saida').value = r.saidaRealMin!==''?minParaHoraInput(r.saidaRealMin):'';
  document.getElementById('editor-p1-inicio').value = r.pausa1InicioMin!==''?minParaHoraInput(r.pausa1InicioMin):'';
  document.getElementById('editor-p1-fim').value = r.pausa1FimMin!==''?minParaHoraInput(r.pausa1FimMin):'';
  document.getElementById('editor-p2-inicio').value = r.pausa2InicioMin!==''?minParaHoraInput(r.pausa2InicioMin):'';
  document.getElementById('editor-p2-fim').value = r.pausa2FimMin!==''?minParaHoraInput(r.pausa2FimMin):'';
  document.getElementById('editor-motivo').value = '';
  document.getElementById('editor-registo-err').style.display = 'none';
  document.getElementById('modal-editar-registo').classList.add('open');
}

async function guardarRegistoEditado() {
  const err = document.getElementById('editor-registo-err');
  err.style.display = 'none';
  const id = document.getElementById('editor-registo-id').value;
  const motivo = document.getElementById('editor-motivo').value;
  if (!motivo || !motivo.trim()) { showAlert(err, 'Motivo obrigatório.'); return; }
  const local = document.getElementById('editor-registo-local').value;
  if (!local) { showAlert(err, 'Escolhe o local do registo.'); return; }
  const patch = {
    localId: local,
    entradaRealMin: document.getElementById('editor-entrada').value ? horaParaMin(document.getElementById('editor-entrada').value) : '',
    saidaRealMin: document.getElementById('editor-saida').value ? horaParaMin(document.getElementById('editor-saida').value) : '',
    pausa1InicioMin: document.getElementById('editor-p1-inicio').value ? horaParaMin(document.getElementById('editor-p1-inicio').value) : '',
    pausa1FimMin: document.getElementById('editor-p1-fim').value ? horaParaMin(document.getElementById('editor-p1-fim').value) : '',
    pausa2InicioMin: document.getElementById('editor-p2-inicio').value ? horaParaMin(document.getElementById('editor-p2-inicio').value) : '',
    pausa2FimMin: document.getElementById('editor-p2-fim').value ? horaParaMin(document.getElementById('editor-p2-fim').value) : ''
  };
  const r = await assApi({ acao: 'editarRegistoManual', id, patch, motivo });
  if (!r.ok) { showAlert(err, r.erro); return; }
  await recategorizarDepoisDoEditor(id);
  closeModal('modal-editar-registo');
  buscarRegistosEditor();
}

// 2026-12-30: o Editor grava pela Apps Script (classificação antiga); a seguir o
// Cloud Run reclassifica o registo com as regras actuais (nocturno acumula,
// sábado do horário = dia de semana, pausa mínima, extras sem aprovação).
async function recategorizarDepoisDoEditor(id) {
  try {
    const r = await assApi({ acao: 'recategorizarRegisto', id });
    if (!r || !r.ok) console.warn('recategorizarRegisto falhou', r && r.erro);
  } catch (e) { console.warn('recategorizarRegisto falhou', e); }
}

async function apagarRegistoEditor(id, dataLabel) {
  const motivo = prompt(`Motivo para apagar definitivamente o registo de ${dataLabel} (obrigatório):`);
  if (!motivo || !motivo.trim()) return;
  const r = await assApi({ acao: 'apagarRegistoManual', id, motivo });
  if (!r.ok) { alert(r.erro || 'Erro ao apagar.'); return; }
  buscarRegistosEditor();
}

// Criar registo manual — colaborador esqueceu-se de bater o ponto.
function abrirCriarRegisto() {
  if (!COLABORADORES_CACHE.length) carregarColaboradoresCache().then(()=>popularColaboradoresSelect('criar-colaborador')); else popularColaboradoresSelect('criar-colaborador');
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(()=>popularSelectLocal('criar-local')); else popularSelectLocal('criar-local');
  ['criar-data','criar-entrada','criar-saida','criar-p1-inicio','criar-p1-fim','criar-p2-inicio','criar-p2-fim','criar-motivo'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('criar-registo-err').style.display = 'none';
  document.getElementById('modal-criar-registo').classList.add('open');
}

async function guardarRegistoCriado() {
  const err = document.getElementById('criar-registo-err');
  err.style.display = 'none';
  const motivo = document.getElementById('criar-motivo').value;
  const dados = {
    username: document.getElementById('criar-colaborador').value,
    localId: document.getElementById('criar-local').value,
    data: document.getElementById('criar-data').value,
    entradaRealMin: document.getElementById('criar-entrada').value ? horaParaMin(document.getElementById('criar-entrada').value) : '',
    saidaRealMin: document.getElementById('criar-saida').value ? horaParaMin(document.getElementById('criar-saida').value) : '',
    pausa1InicioMin: document.getElementById('criar-p1-inicio').value ? horaParaMin(document.getElementById('criar-p1-inicio').value) : '',
    pausa1FimMin: document.getElementById('criar-p1-fim').value ? horaParaMin(document.getElementById('criar-p1-fim').value) : '',
    pausa2InicioMin: document.getElementById('criar-p2-inicio').value ? horaParaMin(document.getElementById('criar-p2-inicio').value) : '',
    pausa2FimMin: document.getElementById('criar-p2-fim').value ? horaParaMin(document.getElementById('criar-p2-fim').value) : '',
    motivo
  };
  if (!dados.username || !dados.localId || !dados.data) { showAlert(err, 'Preencha colaborador, local e data.'); return; }
  if (dados.entradaRealMin === '') { showAlert(err, 'Indique pelo menos a hora de entrada.'); return; }
  if (!motivo || !motivo.trim()) { showAlert(err, 'Motivo obrigatório.'); return; }
  const r = await assApi({ acao: 'criarRegistoManual', dados });
  if (!r.ok) { showAlert(err, r.erro); return; }
  if (r.id) await recategorizarDepoisDoEditor(r.id);
  closeModal('modal-criar-registo');
  buscarRegistosEditor();
}

// Histórico de alterações a um registo (auditoria de correcções manuais).
async function abrirHistoricoRegisto(id) {
  const r = await assApi({ acao: 'historicoRegisto', registoId: id });
  const container = document.getElementById('historico-registo-conteudo');
  if (!r.ok) { container.innerHTML = `<div style="color:var(--danger)">${r.erro}</div>`; document.getElementById('modal-historico-registo').classList.add('open'); return; }
  if (!r.historico.length) {
    container.innerHTML = '<div style="text-align:center;padding:1rem;color:var(--text-muted)">Sem alterações manuais registadas para este registo.</div>';
  } else {
    const tipoLabel = { criacao_manual: '➕ Criado manualmente', edicao_manual: '✎ Editado', eliminacao_manual: '🗑 Apagado' };
    container.innerHTML = r.historico.map(h => `
      <div style="border-bottom:1px solid var(--border);padding:.6rem 0">
        <div style="font-weight:600">${esc(tipoLabel[h.tipo]||h.tipo)} — ${esc(h.alteradoEm)}</div>
        <div style="color:var(--text-muted)">por ${esc(h.alteradoPor)}</div>
        <div style="margin-top:.3rem"><b>Motivo:</b> ${esc(h.motivo)||'—'}</div>
      </div>`).join('');
  }
  // Eventos do registo móvel (foto+GPS) deste registo, se algum evento tiver
  // sido feito por telemóvel (entrada/saída/pausa) — pedido de Ricardo,
  // 2026-09-09, para poder ver no mapa onde cada evento foi feito.
  const eventosMovel = r.eventosMovel || [];
  const tipoEventoLabel = { entrada: '▶ Entrada', saida: '⏹ Saída', pausa1_inicio: '☕ Pausa 1 (início)', pausa1_fim: '▶ Pausa 1 (retorno)', pausa2_inicio: '☕ Pausa 2 (início)', pausa2_fim: '▶ Pausa 2 (retorno)', pausa3_inicio: '☕ Pausa 3 (início)', pausa3_fim: '▶ Pausa 3 (retorno)' };
  const blocoMovel = document.getElementById('historico-registo-movel');
  if (blocoMovel) {
    if (!eventosMovel.length) {
      blocoMovel.innerHTML = '';
    } else {
      blocoMovel.innerHTML = `<div style="font-weight:600;margin:.8rem 0 .4rem">📱 Registo móvel (foto + localização)</div>` + eventosMovel.map(e => {
        const balizaNome = esc(e.balizaNome), fotoUrl = esc(e.fotoUrl);
        return `
        <div style="border-bottom:1px solid var(--border);padding:.6rem 0">
          <div style="font-weight:600">${esc(tipoEventoLabel[e.tipoEvento]||e.tipoEvento)} — ${esc(e.criadoEm)}</div>
          <div style="color:${e.dentroBaliza==='TRUE'?'var(--success)':'#d97706'}">${e.dentroBaliza==='TRUE'?`✓ Dentro da baliza${balizaNome?' ('+balizaNome+')':''}`:`⚠ Fora das zonas habituais${balizaNome?' — mais próxima: '+balizaNome:''}${e.distanciaMetros!==''?' ('+esc(e.distanciaMetros)+'m)':''}`}</div>
          <div style="margin-top:.3rem;display:flex;gap:.75rem;font-size:.85rem">
            ${(e.lat!==''&&e.lng!=='')?`<a href="https://www.google.com/maps?q=${encodeURIComponent(e.lat)},${encodeURIComponent(e.lng)}" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">📍 Ver no mapa</a>`:''}
            ${e.fotoUrl?`<a href="${fotoUrl}" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">📷 Ver foto</a>`:''}
          </div>
        </div>`;}).join('');
    }
  }
  document.getElementById('modal-historico-registo').classList.add('open');
}

async function carregarLocaisCache() {
  const r=await assApi({acao:'listarLocais'}); if (r.ok) LOCAIS_CACHE=r.locais;
  popularTodosSelects();
}

async function carregarColaboradoresCache() {
  const r=await assApi({acao:'listarColaboradores'}); if (r.ok) COLABORADORES_CACHE=r.colaboradores;
}

function popularSelectLocal(id) {
  const s=document.getElementById(id); if (!s) return;
  s.innerHTML='<option value="">Selecionar local…</option>';
  LOCAIS_CACHE.forEach(l=>s.innerHTML+=`<option value="${l.id}">${esc(l.nome)}</option>`);
}

// 2026-09-12 (2ª ronda de auditoria): a lista de ids estava hardcoded aqui
// — já tinha divergido do HTML sem ninguém notar ('hor-local-mes' já não
// existe em equipa-redemovel-v3.html; passava sempre em branco por
// popularSelectLocal ter um "if (!s) return"). Passa a descobrir os selects
// pelo atributo data-local-select no próprio HTML — acrescentar um select
// novo de "local" deixa de exigir lembrar de o adicionar aqui também.
function popularTodosSelects() {
  document.querySelectorAll('[data-local-select]').forEach(s => popularSelectLocal(s.id));
}

function popularColaboradoresSelect(id) {
  const s=document.getElementById(id); if (!s) return;
  s.innerHTML='<option value="">Selecionar…</option>';
  COLABORADORES_CACHE.forEach(c=>s.innerHTML+=`<option value="${c.username}">${esc(c.nome)}</option>`);
}

// ═══════════════════════════════════════
//  TURNOS TIPO
// ═══════════════════════════════════════
async function carregarTurnos() {
  const r=await assApi({acao:'listarTurnosTipo',incluirInativos:true}); if (!r.ok) return;
  TURNOS_TODOS=r.turnos;
  TURNOS_CACHE=r.turnos.filter(t=>t.ativo!==false);
  r.turnos=TURNOS_CACHE;
  const lista=document.getElementById('lista-turnos');
  if (!lista) return;
  if (!r.turnos.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem turnos criados.</div>'; return; }
  lista.innerHTML=`<table class="tbl"><thead><tr><th>Nome</th><th>Local</th><th>Início</th><th>Fim</th><th>Pausas</th><th></th></tr></thead><tbody>${r.turnos.map(t=>{const loc=LOCAIS_CACHE.find(l=>l.id===t.localId);const pausas=[t.pausa1Label,t.pausa2Label,t.pausa3Label].filter(Boolean).join(', ')||'—';return `<tr><td style="font-weight:700">${esc(t.nome)}</td><td>${esc(loc?.nome)||'—'}</td><td style="color:var(--teal);font-weight:600">${minParaHora(t.inicioMin)}</td><td style="color:var(--teal);font-weight:600">${minParaHora(t.fimMin)}</td><td style="font-size:.78rem;color:var(--text-muted)">${esc(pausas)}</td><td><button class="btn-sm teal" onclick="editarTurno('${t.id}')">✎</button> <button class="btn-sm danger" onclick="apagarTurno('${t.id}')">✕</button></td></tr>`;}).join('')}</tbody></table>`;
}

function abrirModalTurno() {
  document.getElementById('modal-turno-titulo').textContent='Novo Turno Tipo';
  document.getElementById('turno-id').value='';
  ['turno-nome','turno-inicio','turno-fim','p1-label','p1-inicio','p1-fim','p2-label','p2-inicio','p2-fim','p3-label','p3-inicio','p3-fim'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  document.getElementById('turno-err').style.display='none';
  const abrir=()=>{popularTodosSelects();document.getElementById('modal-turno').classList.add('open');};
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(abrir); else abrir();
}

function editarTurno(id) {
  const t=TURNOS_CACHE.find(x=>x.id===id); if (!t) return;
  document.getElementById('modal-turno-titulo').textContent='Editar Turno Tipo';
  document.getElementById('turno-id').value=id;
  document.getElementById('turno-nome').value=t.nome;
  document.getElementById('turno-local-sel').value=t.localId;
  document.getElementById('turno-inicio').value=minParaHoraInput(t.inicioMin);
  document.getElementById('turno-fim').value=minParaHoraInput(t.fimMin);
  ['1','2','3'].forEach(n=>{
    document.getElementById(`p${n}-label`).value=t[`pausa${n}Label`]||'';
    document.getElementById(`p${n}-inicio`).value=t[`pausa${n}InicioMin`]!==''?minParaHoraInput(t[`pausa${n}InicioMin`]):'';
    document.getElementById(`p${n}-fim`).value=t[`pausa${n}FimMin`]!==''?minParaHoraInput(t[`pausa${n}FimMin`]):'';
  });
  popularTodosSelects();
  document.getElementById('modal-turno').classList.add('open');
}

async function guardarTurno() {
  const err=document.getElementById('turno-err'); err.style.display='none';
  const id=document.getElementById('turno-id').value;
  const turno={nome:document.getElementById('turno-nome').value.trim(),localId:document.getElementById('turno-local-sel').value,inicioMin:horaParaMin(document.getElementById('turno-inicio').value),fimMin:horaParaMin(document.getElementById('turno-fim').value),pausa1Label:document.getElementById('p1-label').value,pausa1InicioMin:document.getElementById('p1-inicio').value?horaParaMin(document.getElementById('p1-inicio').value):'',pausa1FimMin:document.getElementById('p1-fim').value?horaParaMin(document.getElementById('p1-fim').value):'',pausa2Label:document.getElementById('p2-label').value,pausa2InicioMin:document.getElementById('p2-inicio').value?horaParaMin(document.getElementById('p2-inicio').value):'',pausa2FimMin:document.getElementById('p2-fim').value?horaParaMin(document.getElementById('p2-fim').value):'',pausa3Label:document.getElementById('p3-label').value,pausa3InicioMin:document.getElementById('p3-inicio').value?horaParaMin(document.getElementById('p3-inicio').value):'',pausa3FimMin:document.getElementById('p3-fim').value?horaParaMin(document.getElementById('p3-fim').value):''};
  if (!turno.nome||!turno.localId||turno.inicioMin===''||turno.fimMin==='') { err.textContent='Preencha nome, local, início e fim.'; err.style.display='block'; return; }
  const r=id?await assApi({acao:'editarTurnoTipo',id,turno}):await assApi({acao:'criarTurnoTipo',turno});
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  closeModal('modal-turno'); carregarTurnos();
}

async function apagarTurno(id) {
  if (!confirm('Desativar este turno tipo?')) return;
  await assApi({acao:'apagarTurnoTipo',id}); carregarTurnos();
}

// ═══════════════════════════════════════════════════════════════════════════
//  BALIZAS DE LOCALIZAÇÃO (registo por telemóvel — comerciais/AVAC) — 2026-09-09
// ═══════════════════════════════════════════════════════════════════════════
let BALIZAS_CACHE = [];

async function carregarBalizas() {
  const r = await assApi({acao:'listarBalizas'}); if (!r.ok) return;
  BALIZAS_CACHE = r.balizas;
  const lista = document.getElementById('lista-balizas');
  if (!r.balizas.length) { lista.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem balizas criadas — o registo por telemóvel fica sempre pendente de aprovação até criares pelo menos uma.</div>'; return; }
  lista.innerHTML = `<table class="tbl"><thead><tr><th>Nome</th><th>Latitude</th><th>Longitude</th><th>Raio</th><th></th></tr></thead><tbody>${r.balizas.map(b=>`<tr><td style="font-weight:700">${esc(b.nome)}</td><td style="font-family:monospace">${esc(b.lat)}</td><td style="font-family:monospace">${esc(b.lng)}</td><td>${esc(b.raioMetros)} m</td><td><button class="btn-sm teal" onclick="editarBaliza('${b.id}')">✎</button> <button class="btn-sm danger" onclick="apagarBaliza('${b.id}')">✕</button></td></tr>`).join('')}</tbody></table>`;
}

function abrirModalBaliza() {
  document.getElementById('modal-baliza-titulo').textContent = 'Nova Baliza';
  document.getElementById('baliza-id').value = '';
  ['baliza-nome','baliza-lat','baliza-lng'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('baliza-raio').value = 150;
  document.getElementById('baliza-err').style.display = 'none';
  document.getElementById('modal-baliza').classList.add('open');
}

function editarBaliza(id) {
  const b = BALIZAS_CACHE.find(x=>x.id===id); if (!b) return;
  document.getElementById('modal-baliza-titulo').textContent = 'Editar Baliza';
  document.getElementById('baliza-id').value = id;
  document.getElementById('baliza-nome').value = b.nome;
  document.getElementById('baliza-lat').value = b.lat;
  document.getElementById('baliza-lng').value = b.lng;
  document.getElementById('baliza-raio').value = b.raioMetros;
  document.getElementById('baliza-err').style.display = 'none';
  document.getElementById('modal-baliza').classList.add('open');
}

async function guardarBaliza() {
  const err = document.getElementById('baliza-err'); err.style.display = 'none';
  const id = document.getElementById('baliza-id').value;
  const lat = parseFloat(document.getElementById('baliza-lat').value);
  const lng = parseFloat(document.getElementById('baliza-lng').value);
  const raioMetros = parseInt(document.getElementById('baliza-raio').value, 10) || 150;
  const nome = document.getElementById('baliza-nome').value.trim();
  if (!nome || !isFinite(lat) || !isFinite(lng)) { err.textContent = 'Preenche nome, latitude e longitude.'; err.style.display = 'block'; return; }
  const baliza = {nome, lat, lng, raioMetros};
  const r = id ? await assApi({acao:'editarBaliza',id,baliza}) : await assApi({acao:'criarBaliza',baliza});
  if (!r.ok) { err.textContent = r.erro; err.style.display = 'block'; return; }
  closeModal('modal-baliza'); carregarBalizas();
}

async function apagarBaliza(id) {
  if (!confirm('Desativar esta baliza?')) return;
  await assApi({acao:'apagarBaliza',id}); carregarBalizas();
}

// ═══════════════════════════════════════
//  HORÁRIOS TIPO SEMANAIS
// ═══════════════════════════════════════
async function carregarHorariosTipo() {
  if (!TURNOS_TODOS.length) await carregarTurnos();
  const localId=document.getElementById('hor-local').value;
  const r=await assApi({acao:'listarHorariosTipoSemanal',localId:localId||undefined}); if (!r.ok) return;
  HORARIOS_TIPO_CACHE=r.horarios;
  const lista=document.getElementById('lista-horarios-tipo');
  if (!r.horarios.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem horários tipo criados. Crie o primeiro.</div>'; return; }
  const DIAS=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'], CAMPOS=['turnoSeg','turnoTer','turnoQua','turnoQui','turnoSex','turnoSab','turnoDom'];
  lista.innerHTML=`<table class="tbl"><thead><tr><th>Nome</th><th>Seg</th><th>Ter</th><th>Qua</th><th>Qui</th><th>Sex</th><th>Sáb</th><th>Dom</th><th></th></tr></thead><tbody>${r.horarios.map(h=>{const celulas=CAMPOS.map(c=>{const t=h[c]?turnoPorId(h[c]):null;const off=t&&t.ativo===false;return `<td style="font-size:.75rem">${t?`<span ${off?`title="Turno '${esc(t.nome)}' está desativado, mas este horário ainda o usa (o registo de ponto e o Gantt contam-no). Escolhe um turno ativo ou mantém-no."`:''} style="background:${off?'#fff7ed':'var(--teal-pale)'};color:${off?'#b45309':'var(--teal)'};border-radius:5px;padding:2px 6px;font-weight:600">${off?'⚠ ':''}${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)}</span>`:(h[c]?'<span title="Turno inexistente" style="color:var(--danger);font-weight:700">⚠ ?</span>':'<span style="color:var(--gray-mid)">—</span>')}</td>`;}).join('');return `<tr><td style="font-weight:700">${esc(h.nome)}</td>${celulas}<td><button class="btn-sm teal" onclick="editarHorarioTipo('${h.id}')">✎</button> <button class="btn-sm danger" onclick="apagarHorarioTipo('${h.id}')">✕</button></td></tr>`;}).join('')}</tbody></table>`;
}

async function popularHorariosTipoSelect(selectId) {
  if (!HORARIOS_TIPO_CACHE.length) await carregarHorariosTipo();
  const s=document.getElementById(selectId); if (!s) return;
  s.innerHTML='<option value="">Selecionar horário tipo…</option>';
  HORARIOS_TIPO_CACHE.forEach(h=>s.innerHTML+=`<option value="${h.id}">${esc(h.nome)}</option>`);
}

function popularTurnosNosSelects(prefixo) {
  ['Seg','Ter','Qua','Qui','Sex','Sab','Dom'].forEach(d=>{
    const s=document.getElementById(`${prefixo}turno${d}`); if (!s) return;
    s.innerHTML='<option value="">— Folga —</option>';
    TURNOS_CACHE.forEach(t=>s.innerHTML+=`<option value="${t.id}">${esc(t.nome)} (${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)})</option>`);
  });
}

function abrirModalHorarioTipo() {
  document.getElementById('modal-ht-titulo').textContent='Novo Horário Tipo Semanal';
  document.getElementById('ht-id').value=''; document.getElementById('ht-nome').value=''; document.getElementById('ht-err').style.display='none';
  popularSelectLocal('ht-local');
  if (!TURNOS_CACHE.length) carregarTurnos().then(()=>popularTurnosNosSelects('ht-'));
  else popularTurnosNosSelects('ht-');
  document.getElementById('modal-horario-tipo').classList.add('open');
}

function editarHorarioTipo(id) {
  const h=HORARIOS_TIPO_CACHE.find(x=>x.id===id); if (!h) return;
  document.getElementById('modal-ht-titulo').textContent='Editar Horário Tipo Semanal';
  document.getElementById('ht-id').value=id; document.getElementById('ht-nome').value=h.nome; document.getElementById('ht-err').style.display='none';
  popularSelectLocal('ht-local');
  const aplicar=()=>{ popularTurnosNosSelects('ht-'); ['Seg','Ter','Qua','Qui','Sex','Sab','Dom'].forEach(d=>{const el=document.getElementById(`ht-turno${d}`);if(!el)return;const v=h[`turno${d}`]||'';
    // Turno desativado/inexistente: acrescenta-o à lista para não virar "Folga" sem querer ao guardar.
    if (v && ![...el.options].some(o=>o.value===v)) { const t=turnoPorId(v); el.insertAdjacentHTML('beforeend',`<option value="${esc(v)}">⚠ ${t?`${esc(t.nome)} (${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)}) — desativado`:'turno inexistente'}</option>`); }
    el.value=v;}); document.getElementById('ht-local').value=h.localId; };
  if (!TURNOS_TODOS.length) carregarTurnos().then(aplicar); else aplicar();
  document.getElementById('modal-horario-tipo').classList.add('open');
}

async function guardarHorarioTipo() {
  const err=document.getElementById('ht-err'); err.style.display='none';
  const id=document.getElementById('ht-id').value;
  const horario={nome:document.getElementById('ht-nome').value.trim(),localId:document.getElementById('ht-local').value,turnoSeg:document.getElementById('ht-turnoSeg').value,turnoTer:document.getElementById('ht-turnoTer').value,turnoQua:document.getElementById('ht-turnoQua').value,turnoQui:document.getElementById('ht-turnoQui').value,turnoSex:document.getElementById('ht-turnoSex').value,turnoSab:document.getElementById('ht-turnoSab').value,turnoDom:document.getElementById('ht-turnoDom').value};
  if (!horario.nome||!horario.localId) { err.textContent='Preencha nome e local.'; err.style.display='block'; return; }
  const r=id?await assApi({acao:'editarHorarioTipoSemanal',id,horario}):await assApi({acao:'criarHorarioTipoSemanal',horario});
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  closeModal('modal-horario-tipo'); HORARIOS_TIPO_CACHE=[]; carregarHorariosTipo();
}

async function apagarHorarioTipo(id) {
  if (!confirm('Apagar este horário tipo?')) return;
  await assApi({acao:'apagarHorarioTipoSemanal',id}); HORARIOS_TIPO_CACHE=[]; carregarHorariosTipo();
}

// ═══════════════════════════════════════
//  GANTT — SEMANAL
// ═══════════════════════════════════════
async function carregarGantt() {
  const localId = document.getElementById('hor-local').value;
  const semana = document.getElementById('hor-semana').value;
  if (!localId || !semana) return;
  document.getElementById('gantt-semana-label').textContent = 'Semana de ' + assFormatarData(semana);
  const r = await assApi({ acao:'gantSemanal', localId, semanaInicio:semana });
  if (!r.ok) return;
  const container = document.getElementById('gantt-container');
  const DIAS_PT = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];

  const cols = [...new Map(r.semana.flatMap(d => d.colaboradores.map(c => [c.username,c])))].map(([,c]) => c);
  if (!cols.length) {
    container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted)">Sem colaboradores atribuídos nesta semana.</div>';
    return;
  }
  const totalColab = cols.length;

  function corCobertura(n) {
    if (n === 0) return 'transparent';
    const pct = (n / totalColab) * 100;
    if (pct > 80) return '#15803d';
    if (pct > 60) return '#84cc16';
    if (pct > 40) return '#eab308';
    if (pct > 20) return '#f97706';
    return '#ef4444';
  }

  const SLOT = 30;

  const blocosDias = r.semana.map(d => {
    const dt = new Date(d.dia + 'T12:00:00');
    const diaNome = DIAS_PT[dt.getDay()];
    const dataStr = String(dt.getDate()).padStart(2,'0') + '/' + String(dt.getMonth()+1).padStart(2,'0') + '/' + dt.getFullYear();
    const ehFeriado = d.eFeriado;
    const ehFimDeSemana = (dt.getDay() === 0 || dt.getDay() === 6);

    const horasDia = d.colaboradores.flatMap(c => c.turno ? [c.turno.inicioMin, c.turno.fimMin] : []);
    if (!horasDia.length) {
      const corHdr = ehFeriado ? '#7c3aed' : (ehFimDeSemana ? '#64748b' : 'var(--teal)');
      const labelDia = ehFeriado ? (diaNome + ' ' + dataStr + ' · 🎉 Feriado') : (diaNome + ' ' + dataStr);
      return '<div style="border-radius:10px;overflow:hidden;border:1px solid var(--gray-light);margin-bottom:1.25rem;background:var(--white)"><div style="background:' + corHdr + ';color:white;padding:.6rem 1rem;font-size:.85rem;font-weight:700">' + labelDia + '</div><div style="padding:1rem;text-align:center;color:var(--text-muted);font-size:.8rem">Sem turnos atribuídos</div></div>';
    }

    const horaMin = Math.floor(Math.min(...horasDia)/60);
    const horaMax = Math.ceil(Math.max(...horasDia)/60);
    const totalHoras = horaMax - horaMin;
    const slotsPerDay = (totalHoras*60) / SLOT;
    const passoStr = (100/slotsPerDay).toFixed(4);

    const grelhaStyle = 'background:repeating-linear-gradient(to right, transparent 0, transparent calc(' + passoStr + '% - 1px), rgba(0,0,0,.10) calc(' + passoStr + '% - 1px), rgba(0,0,0,.10) ' + passoStr + '%)';

    const escalaDia = Array.from({length: totalHoras+1}, (_,i) =>
      '<div style="flex:0 0 ' + (100/totalHoras) + '%;text-align:center;font-size:.7rem;color:var(--text-muted);font-weight:600">' + String(horaMin+i).padStart(2,'0') + 'h</div>'
    ).join('');

    const segmentos = [];
    for (let s = 0; s < slotsPerDay; s++) {
      const minutoAbs = horaMin*60 + s*SLOT;
      const ativos = d.colaboradores.filter(c => {
        if (c.emFerias || c.folga || !c.turno) return false;
        const t = c.turno;
        if (minutoAbs < t.inicioMin || minutoAbs >= t.fimMin) return false;
        const emPausa = (t.pausas||[]).some(p => minutoAbs >= p.inicio && minutoAbs < p.fim);
        return !emPausa;
      }).length;
      const cor = corCobertura(ativos);
      const horaSlot = String(Math.floor(minutoAbs/60)).padStart(2,'0') + ':' + String(minutoAbs%60).padStart(2,'0');
      segmentos.push('<div style="flex:1;height:100%;background:' + cor + '" title="' + horaSlot + ' — ' + ativos + '/' + totalColab + ' colaborador(es)"></div>');
    }

const linhasColab = cols.map(col => {
      const info = d.colaboradores.find(c => c.username === col.username);
      let conteudo;
      if (info && info.emFerias) {
        const ausLbl={ferias:'🏖 Férias',baixa_medica:'🏥 Baixa médica',licenca:'📄 Licença',outro:'❓ Ausência'}[info.tipoAusencia]||'🏖 Férias';
        conteudo = '<div style="height:24px;display:flex;align-items:center;justify-content:flex-start;padding-left:.5rem"><span style="font-size:.7rem;background:#e0f2ff;color:#0369a1;border-radius:4px;padding:2px 8px">'+ausLbl+'</span></div>';
      } else if (!info || info.folga || !info.turno) {
        conteudo = '<div style="height:24px;display:flex;align-items:center;padding-left:.5rem;color:var(--text-muted);font-size:.7rem;font-style:italic">Folga</div>';
      } else {
        const t = info.turno;
        const pctInicio = ((t.inicioMin/60 - horaMin)/totalHoras)*100;
        const largura = ((t.fimMin - t.inicioMin)/60/totalHoras)*100;
        const cor = info.especial ? '#f59e0b' : 'var(--teal)';
        const pausas = (t.pausas||[]).map(p => {
          const duracaoTurno = t.fimMin - t.inicioMin;
          const pPI = ((p.inicio - t.inicioMin) / duracaoTurno) * 100;
          const pL = ((p.fim - p.inicio) / duracaoTurno) * 100;
          return '<div style="position:absolute;left:' + pPI + '%;width:' + pL + '%;height:100%;background:rgba(255,255,255,.45);border-radius:2px" title="Pausa: ' + p.label + '"></div>';
        }).join('');
        conteudo = '<div style="position:relative;height:24px;width:100%"><div style="position:absolute;left:' + pctInicio + '%;width:' + largura + '%;height:100%;background:' + cor + ';border-radius:4px;display:flex;align-items:center;overflow:hidden" title="' + esc(t.nome) + ': ' + minParaHora(t.inicioMin) + '–' + minParaHora(t.fimMin) + '">' + pausas + '<span style="font-size:.7rem;font-weight:700;color:white;padding:0 6px;white-space:nowrap;overflow:hidden">' + minParaHora(t.inicioMin) + '–' + minParaHora(t.fimMin) + '</span></div></div>';
      }
      return '<div style="display:grid;grid-template-columns:160px 1fr;border-bottom:1px solid var(--gray-light);background:var(--white)" onmouseover="this.style.background=\'var(--off-white)\'" onmouseout="this.style.background=\'var(--white)\'"><div style="padding:.4rem .75rem;font-size:.78rem;font-weight:600;border-right:1px solid var(--gray-light);display:flex;align-items:center">' + esc(col.nome) + '</div><div style="padding:.3rem .25rem;' + grelhaStyle + '">' + conteudo + '</div></div>';
    }).join('');

    const corHdr = ehFeriado ? '#7c3aed' : (ehFimDeSemana ? '#64748b' : 'var(--teal)');
    const labelDia = ehFeriado ? (diaNome + ' ' + dataStr + ' · 🎉 Feriado') : (diaNome + ' ' + dataStr);

    return '<div style="border-radius:10px;overflow:hidden;border:1px solid var(--gray-light);margin-bottom:1.25rem;background:var(--white)">'
      + '<div style="background:' + corHdr + ';color:white;padding:.6rem 1rem;font-size:.85rem;font-weight:700">' + labelDia + '</div>'
      + '<div style="display:grid;grid-template-columns:160px 1fr;background:var(--gray-light);padding:.4rem 0"><div></div><div style="display:flex;padding:0 .25rem">' + escalaDia + '</div></div>'
      + '<div style="display:grid;grid-template-columns:160px 1fr;background:var(--off-white);border-bottom:2px solid var(--gray-light)"><div style="padding:.4rem .75rem;font-size:.7rem;font-weight:700;color:var(--text-muted);border-right:1px solid var(--gray-light);display:flex;align-items:center">Cobertura</div><div style="padding:.3rem .25rem;' + grelhaStyle + '"><div style="display:flex;height:14px;border-radius:3px;overflow:hidden">' + segmentos.join('') + '</div></div></div>'
      + linhasColab
      + '</div>';
  }).join('');

  const legenda = '<div style="display:flex;gap:.75rem;align-items:center;padding:.6rem .9rem;font-size:.72rem;color:var(--text-muted);background:var(--off-white);border-radius:8px;margin-bottom:1rem;flex-wrap:wrap">'
    + '<span style="font-weight:700">Cobertura (' + totalColab + ' colab.):</span>'
    + '<span style="display:flex;align-items:center;gap:.25rem"><span style="width:14px;height:10px;background:#ef4444;border-radius:2px"></span>1–20%</span>'
    + '<span style="display:flex;align-items:center;gap:.25rem"><span style="width:14px;height:10px;background:#f97706;border-radius:2px"></span>21–40%</span>'
    + '<span style="display:flex;align-items:center;gap:.25rem"><span style="width:14px;height:10px;background:#eab308;border-radius:2px"></span>41–60%</span>'
    + '<span style="display:flex;align-items:center;gap:.25rem"><span style="width:14px;height:10px;background:#84cc16;border-radius:2px"></span>61–80%</span>'
    + '<span style="display:flex;align-items:center;gap:.25rem"><span style="width:14px;height:10px;background:#15803d;border-radius:2px"></span>81–100%</span>'
    + '</div>';

  container.innerHTML = '<div style="width:100%">' + legenda + blocosDias + '</div>';
}

// ═══════════════════════════════════════
//  GANTT — MENSAL (versão única)
// ═══════════════════════════════════════
async function carregarGanttMensal() {
  const localId=document.getElementById('hor-local').value;
  const semana=document.getElementById('hor-semana').value;
  if (!localId||!semana) return;
  // Período do "mês" corre de dia 20 a dia 19 do mês seguinte. A semana
  // seleccionada pode cair na primeira parte desse período (dias 1–19, que
  // pertencem ao período iniciado no mês ANTERIOR) — por isso o mês do
  // período não é simplesmente o mês da data escolhida; tem de recuar um
  // mês quando o dia da semana escolhida é anterior a 20.
  const semanaDt=new Date(semana+'T12:00:00');
  const anoInicio=semanaDt.getFullYear();
  const mesInicio=semanaDt.getDate()<20 ? semanaDt.getMonth()-1 : semanaDt.getMonth();
  const inicio=new Date(anoInicio,mesInicio,20,12,0,0);
  const fim=new Date(anoInicio,mesInicio+1,19,12,0,0);
  const inicioStr=inicio.getFullYear()+'-'+String(inicio.getMonth()+1).padStart(2,'0')+'-'+String(inicio.getDate()).padStart(2,'0');
  const fimStr=fim.getFullYear()+'-'+String(fim.getMonth()+1).padStart(2,'0')+'-'+String(fim.getDate()).padStart(2,'0');
  const meses=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const dtFim=new Date(anoInicio,mesInicio+1,1);
  document.getElementById('gantt-mes-label').textContent=meses[dtFim.getMonth()]+' '+dtFim.getFullYear();
  const container=document.getElementById('gantt-mes-container');
  container.innerHTML='<div style="text-align:center;padding:2rem;color:var(--text-muted)">A carregar…</div>';
  // Um único pedido para o período inteiro (em vez de um por semana em
  // paralelo) — evita gastar várias das execuções simultâneas partilhadas
  // do Apps Script de uma só vez (ver 12º seguimento, 2026-09-10).
  const respostaPeriodo=await assApi({acao:'gantPeriodo',localId,inicioStr,fimStr});
  if (!respostaPeriodo.ok) { container.innerHTML='<div style="text-align:center;padding:2rem;color:var(--danger)">Erro ao carregar. Tenta novamente.</div>'; return; }
  const diasMes={};
  for (const d of respostaPeriodo.dias) diasMes[d.dia]=d;
  const cols=[...new Map(Object.values(diasMes).flatMap(d=>d.colaboradores.map(c=>[c.username,c])))].map(([,c])=>c);
  if (!cols.length) { container.innerHTML='<div style="text-align:center;padding:2rem;color:var(--text-muted)">Sem colaboradores atribuídos neste mês.</div>'; return; }
  const diasOrdenados=Object.keys(diasMes).sort(), DIAS_PT=['D','S','T','Q','Q','S','S'];
  const cabDias=diasOrdenados.map(dia=>{
    const d=new Date(dia+'T12:00:00'), ds=d.getDay();
    const fd=diasMes[dia]?.eFeriado?'background:rgba(245,158,11,.18);':'';
    const fw=(ds===0||ds===6)?'background:rgba(0,0,0,.04);':'';
    return `<div style="${fd}${fw}padding:.3rem .1rem;text-align:center;font-size:.62rem;font-weight:700;border-right:1px solid var(--gray-light);min-width:28px"><div style="color:var(--text-muted);font-weight:400">${DIAS_PT[ds]}</div><div>${d.getDate()}</div></div>`;
  }).join('');
  const linhas=cols.map(col=>{
    const celulas=diasOrdenados.map(dia=>{
      const d=diasMes[dia], info=d?.colaboradores.find(c=>c.username===col.username), ds=new Date(dia+'T12:00:00').getDay();
      const fundo=(ds===0||ds===6)?'background:rgba(0,0,0,.03);':'';
if (info?.emFerias) { const ausIco={ferias:'🏖',baixa_medica:'🏥',licenca:'📄',outro:'❓'}[info.tipoAusencia]||'🏖'; return `<div style="${fundo}border-right:1px solid var(--gray-light);min-width:28px;display:flex;align-items:center;justify-content:center;padding:.2rem 0"><span style="font-size:.55rem">${ausIco}</span></div>`; }
      if (!info||info.folga||!info.turno) {
        return `<div style="${fundo}border-right:1px solid var(--gray-light);min-width:28px"></div>`;
      }
      const t=info.turno, cor=info.especial?'#f59e0b':'var(--teal)';
      const label=minParaHora(t.inicioMin).replace(':','h').replace(/^0/,'');
      return `<div style="${fundo}border-right:1px solid var(--gray-light);min-width:28px;padding:.2rem .1rem" title="${esc(t.nome)}: ${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)}"><div style="background:${cor};border-radius:3px;height:20px;display:flex;align-items:center;justify-content:center"><span style="font-size:.55rem;font-weight:700;color:white">${esc(label)}</span></div></div>`;
    }).join('');
    return `<div style="display:grid;grid-template-columns:110px repeat(${diasOrdenados.length},1fr);border-bottom:1px solid var(--gray-light);background:var(--white)" onmouseover="this.style.background='var(--off-white)'" onmouseout="this.style.background='var(--white)'"><div style="padding:.4rem .6rem;font-size:.75rem;font-weight:600;border-right:1px solid var(--gray-light);display:flex;align-items:center">${esc(col.nome)}</div>${celulas}</div>`;
  }).join('');
  container.innerHTML=`<div style="min-width:500px"><div style="display:grid;grid-template-columns:110px repeat(${diasOrdenados.length},1fr);background:var(--teal);color:white;border-radius:8px 8px 0 0"><div style="padding:.5rem .6rem;font-size:.72rem;font-weight:700">Colaborador</div>${cabDias}</div>${linhas}</div>`;
}

// dispara ambas as vistas e expõe no window
function carregarAmbasVistas() { carregarGantt(); carregarGanttMensal(); }
window.carregarAmbasVistas = carregarAmbasVistas;
window.carregarGantt       = carregarGantt;
window.carregarGanttMensal = carregarGanttMensal;

// ═══════════════════════════════════════
//  MODAL ATRIBUIR SEMANA
// ═══════════════════════════════════════
function abrirModalAtribuir() {
  document.getElementById('atribuir-err').style.display='none';
  document.getElementById('atribuir-ok').style.display='none';
  delete document.getElementById('modal-atribuir').dataset.editId;
  document.querySelector('#modal-atribuir .modal-title').textContent = 'Atribuir Horário à Semana(s)';
  popularColaboradoresSelect('at-colaborador');
  popularSelectLocal('at-local');
  popularHorariosTipoSelect('at-horario-tipo');
  const semAtual=document.getElementById('hor-semana').value;
  if (semAtual) document.getElementById('at-semana').value=semAtual;
  // Novo: injectar UI de multi-colaborador + repetição no modo criar
  injectarUIMultiAtribuicao(false);
  document.getElementById('modal-atribuir').classList.add('open');
}

// Adiciona (uma vez) a UI de multi-select e repetição ao modal.
// Se modoEdicao=true, esconde essa UI; se false, mostra e prepara.
function injectarUIMultiAtribuicao(modoEdicao) {
  const selColab = document.getElementById('at-colaborador');
  if (!selColab) return;

  // Detectar se já foi injectado — se sim, só actualizar visibilidade
  let bloco = document.getElementById('at-multi-bloco');
  if (!bloco) {
    // Container do bloco novo, inserido logo depois do select antigo de colaborador
    bloco = document.createElement('div');
    bloco.id = 'at-multi-bloco';
    bloco.style.cssText = 'margin-top:.5rem';
    bloco.innerHTML = `
      <div style="font-size:.72rem;color:var(--text-muted);margin-bottom:.35rem">
        Colaboradores adicionais (opcional — para atribuir a vários de uma vez)
      </div>
      <div id="at-checkboxes" style="max-height:130px;overflow-y:auto;border:1px solid var(--gray-light);border-radius:8px;padding:.4rem .6rem;background:var(--off-white);display:flex;flex-wrap:wrap;gap:.35rem .8rem;font-size:.78rem"></div>
      <div style="display:flex;justify-content:space-between;margin-top:.3rem;font-size:.7rem">
        <button type="button" onclick="atMarcarTodosColab(true)" style="background:none;border:none;color:var(--teal);cursor:pointer;font-family:inherit;padding:0;font-weight:600">✓ Selecionar todos</button>
        <button type="button" onclick="atMarcarTodosColab(false)" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-family:inherit;padding:0">Limpar</button>
      </div>

      <div style="margin-top:1rem;border-top:1px solid var(--gray-light);padding-top:.75rem">
        <div class="form-label" style="margin-bottom:.4rem">Repetir</div>
        <div style="display:flex;flex-direction:column;gap:.3rem;font-size:.82rem">
          <label style="display:flex;align-items:center;gap:.4rem;cursor:pointer">
            <input type="radio" name="at-repetir" value="nao" checked onchange="atAtualizarUIRepetir()">
            <span>Apenas esta semana</span>
          </label>
          <label style="display:flex;align-items:center;gap:.4rem;cursor:pointer">
            <input type="radio" name="at-repetir" value="nSemanas" onchange="atAtualizarUIRepetir()">
            <span>Por</span>
            <input type="number" id="at-rep-nsemanas" min="2" max="60" value="4" disabled style="width:60px;padding:.25rem .4rem;border:1px solid var(--gray-light);border-radius:6px;font-family:inherit">
            <span>semanas</span>
          </label>
          <label style="display:flex;align-items:center;gap:.4rem;cursor:pointer">
            <input type="radio" name="at-repetir" value="ateData" onchange="atAtualizarUIRepetir()">
            <span>Até</span>
            <input type="date" id="at-rep-ate" disabled style="padding:.25rem .4rem;border:1px solid var(--gray-light);border-radius:6px;font-family:inherit">
          </label>
        </div>
      </div>
    `;
    // Inserir logo a seguir ao container do select colaborador
    const grupoColab = selColab.closest('.form-group') || selColab.parentElement;
    if (grupoColab && grupoColab.parentElement) grupoColab.parentElement.insertBefore(bloco, grupoColab.nextSibling);
  }

  // Preencher checkboxes com todos os colaboradores
  const div = document.getElementById('at-checkboxes');
  if (div) {
    div.innerHTML = COLABORADORES_CACHE.map(c =>
      `<label style="display:flex;align-items:center;gap:.35rem;cursor:pointer;white-space:nowrap"><input type="checkbox" class="at-chk-colab" value="${c.username}"><span>${esc(c.nome)}</span></label>`
    ).join('');
  }

  // Mostrar ou esconder conforme modo
  bloco.style.display = modoEdicao ? 'none' : 'block';
}

function atAtualizarUIRepetir() {
  const modo = (document.querySelector('input[name="at-repetir"]:checked')||{}).value;
  document.getElementById('at-rep-nsemanas').disabled = (modo !== 'nSemanas');
  document.getElementById('at-rep-ate').disabled = (modo !== 'ateData');
}

function atMarcarTodosColab(marcar) {
  document.querySelectorAll('.at-chk-colab').forEach(c => c.checked = !!marcar);
}

// Recolhe todos os usernames seleccionados: o do select principal + checkboxes
function atRecolherUsernames() {
  const principal = document.getElementById('at-colaborador').value;
  const marcados = Array.from(document.querySelectorAll('.at-chk-colab:checked')).map(c => c.value);
  const set = new Set();
  if (principal) set.add(principal);
  marcados.forEach(u => set.add(u));
  return Array.from(set);
}

function atRecolherRepetir() {
  const el = document.querySelector('input[name="at-repetir"]:checked');
  const modo = el ? el.value : 'nao';
  if (modo === 'nao') return null;
  if (modo === 'nSemanas') {
    const n = Number(document.getElementById('at-rep-nsemanas').value);
    if (!(n >= 2)) return null;
    return {modo:'nSemanas', valor:n};
  }
  if (modo === 'ateData') {
    const v = document.getElementById('at-rep-ate').value;
    if (!v) return null;
    return {modo:'ateData', valor:v};
  }
  return null;
}

async function guardarAtribuicao() {
  const err=document.getElementById('atribuir-err'), ok=document.getElementById('atribuir-ok');
  err.style.display='none'; ok.style.display='none';
  const localId = document.getElementById('at-local').value;
  const semanaInicio = document.getElementById('at-semana').value;
  const horarioTipoId = document.getElementById('at-horario-tipo').value;
  const editId = document.getElementById('modal-atribuir').dataset.editId;

  // ── MODO EDIÇÃO — comportamento antigo (single) ──
  if (editId) {
    const atribuicao = {
      username: document.getElementById('at-colaborador').value,
      localId, semanaInicio, horarioTipoId
    };
    if (!atribuicao.username || !localId || !semanaInicio || !horarioTipoId) {
      err.textContent = 'Preencha todos os campos.'; err.style.display = 'block'; return;
    }
    const r = await assApi({acao:'editarAtribuicaoSemana', id:editId, atribuicao});
    if (!r.ok) { err.textContent = r.erro; err.style.display = 'block'; return; }
    ok.textContent = '✅ '+r.mensagem; ok.style.display = 'block';
    delete document.getElementById('modal-atribuir').dataset.editId;
    setTimeout(() => closeModal('modal-atribuir'), 1000);
    carregarAmbasVistas();
    if (typeof carregarAtribuicoes === 'function') carregarAtribuicoes();
    return;
  }

  // ── MODO CRIAÇÃO — multi-colaborador + repetição + conflitos ──
  const usernames = atRecolherUsernames();
  const repetir = atRecolherRepetir();
  if (!usernames.length || !localId || !semanaInicio || !horarioTipoId) {
    err.textContent = 'Preencha todos os campos (incluindo pelo menos um colaborador).';
    err.style.display = 'block'; return;
  }

  const payloadBase = {acao:'atribuirSemana', usernames, localId, semanaInicio, horarioTipoId, repetir};
  const r = await assApi(payloadBase);

  if (r.ok) {
    ok.textContent = '✅ '+r.mensagem; ok.style.display = 'block';
    setTimeout(() => closeModal('modal-atribuir'), 1200);
    carregarAmbasVistas();
    if (typeof carregarAtribuicoes === 'function') carregarAtribuicoes();
    return;
  }

  if (r.conflitos && r.conflitos.length) {
    // Fecha o modal principal e abre resolução de conflitos
    abrirModalConflitosAtribuicao(r.conflitos, payloadBase);
    return;
  }

  err.textContent = r.erro || 'Erro ao atribuir.'; err.style.display = 'block';
}

// ═══════════════════════════════════════
//  MODAL — Resolução de conflitos de atribuição
// ═══════════════════════════════════════
let ATRIB_CONFLITOS_ESTADO = null;

function abrirModalConflitosAtribuicao(conflitos, payloadBase) {
  ATRIB_CONFLITOS_ESTADO = { restantes: conflitos.slice(), decisoes: [], payloadBase };
  let overlay = document.getElementById('modal-conflito-atrib');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'modal-conflito-atrib';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:100000;display:none;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(3px)';
    overlay.innerHTML = `
      <div style="background:var(--card-bg);border-radius:14px;padding:1.25rem 1.5rem;max-width:440px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,.5);font-family:inherit;position:relative;z-index:100001">
        <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.75rem">
          <span style="font-size:1.4rem">⚠</span>
          <div style="font-weight:700;font-size:1.05rem">Conflito de atribuição</div>
        </div>
        <div id="conf-atrib-body" style="font-size:.85rem;color:var(--text-main);line-height:1.55;margin-bottom:1rem"></div>
        <div style="display:flex;flex-direction:column;gap:.4rem">
          <button id="conf-atrib-manter" style="padding:.55rem;border-radius:8px;border:1.5px solid var(--border);background:transparent;color:var(--text-main);font-weight:600;font-size:.85rem;cursor:pointer;font-family:inherit">Manter existente</button>
          <button id="conf-atrib-subst"  style="padding:.55rem;border-radius:8px;border:none;background:var(--teal);color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:inherit">Substituir</button>
          <button id="conf-atrib-substodos" style="padding:.55rem;border-radius:8px;border:none;background:#d97706;color:white;font-weight:700;font-size:.85rem;cursor:pointer;font-family:inherit">Substituir tudo</button>
          <button id="conf-atrib-cancelar" style="padding:.4rem;border:none;background:transparent;color:var(--text-muted);font-size:.78rem;cursor:pointer;font-family:inherit;margin-top:.2rem">Cancelar tudo</button>
        </div>
        <div id="conf-atrib-progresso" style="font-size:.72rem;color:var(--text-muted);margin-top:.5rem;text-align:right"></div>
      </div>`;
    document.body.appendChild(overlay);
    document.getElementById('conf-atrib-manter').onclick   = () => atResolverConflito('manter');
    document.getElementById('conf-atrib-subst').onclick    = () => atResolverConflito('substituir');
    document.getElementById('conf-atrib-substodos').onclick= () => atResolverConflito('substituirTudo');
    document.getElementById('conf-atrib-cancelar').onclick = () => atCancelarConflitos();
  }
  overlay.style.display = 'flex';
  // Esconder temporariamente o modal principal de atribuir para não interferir visualmente
  const modalPrincipal = document.getElementById('modal-atribuir');
  if (modalPrincipal) modalPrincipal.style.visibility = 'hidden';
  atMostrarProximoConflito();
}

function atMostrarProximoConflito() {
  const est = ATRIB_CONFLITOS_ESTADO;
  if (!est) return;
  if (!est.restantes.length) {
    document.getElementById('modal-conflito-atrib').style.display = 'none';
    // Restaurar visibilidade do modal principal (fica com o overlay a resultar de sucesso)
    const modalPrincipal = document.getElementById('modal-atribuir');
    if (modalPrincipal) modalPrincipal.style.visibility = '';
    atSubmeterComDecisoes();
    return;
  }
  const c = est.restantes[0];
  const colab = (COLABORADORES_CACHE.find(x => x.username === c.username)||{}).nome || c.username;
  const nomeNovo = (HORARIOS_TIPO_CACHE.find(h => h.id === est.payloadBase.horarioTipoId)||{}).nome || est.payloadBase.horarioTipoId;
  document.getElementById('conf-atrib-body').innerHTML =
    `<div style="font-weight:700;font-size:.95rem;margin-bottom:.35rem">${colab}</div>
     <div>Semana de <strong>${assFormatarData(String(c.semanaInicio).slice(0,10))}</strong></div>
     <div style="margin-top:.5rem;color:var(--text-muted)">Já tem atribuído:</div>
     <div style="font-weight:600">${c.horarioNomeActual || c.horarioTipoIdActual}</div>
     <div style="margin-top:.5rem;color:var(--text-muted)">Vais atribuir:</div>
     <div style="font-weight:600;color:var(--teal)">${nomeNovo}</div>`;
  document.getElementById('conf-atrib-progresso').textContent = `Restantes: ${est.restantes.length}`;
}

function atResolverConflito(accao) {
  const est = ATRIB_CONFLITOS_ESTADO;
  if (!est) return;
  if (accao === 'substituirTudo') {
    est.restantes.forEach(c => est.decisoes.push({username:c.username, semanaInicio:c.semanaInicio, accao:'substituir'}));
    est.restantes = [];
    atMostrarProximoConflito();
    return;
  }
  const c = est.restantes.shift();
  est.decisoes.push({username:c.username, semanaInicio:c.semanaInicio, accao});
  atMostrarProximoConflito();
}

function atCancelarConflitos() {
  document.getElementById('modal-conflito-atrib').style.display = 'none';
  // Restaurar visibilidade do modal principal
  const modalPrincipal = document.getElementById('modal-atribuir');
  if (modalPrincipal) modalPrincipal.style.visibility = '';
  ATRIB_CONFLITOS_ESTADO = null;
  const err = document.getElementById('atribuir-err');
  if (err) { err.textContent = 'Operação cancelada.'; err.style.display = 'block'; }
}

async function atSubmeterComDecisoes() {
  const est = ATRIB_CONFLITOS_ESTADO;
  if (!est) return;
  const payload = Object.assign({}, est.payloadBase, {decisoesConflito: est.decisoes});
  ATRIB_CONFLITOS_ESTADO = null;
  const r = await assApi(payload);
  const err = document.getElementById('atribuir-err');
  const ok  = document.getElementById('atribuir-ok');
  if (!r.ok) {
    if (err) { err.textContent = r.erro || 'Erro ao atribuir.'; err.style.display = 'block'; }
    return;
  }
  if (ok) { ok.textContent = '✅ '+r.mensagem; ok.style.display = 'block'; }
  setTimeout(() => closeModal('modal-atribuir'), 1200);
  carregarAmbasVistas();
  if (typeof carregarAtribuicoes === 'function') carregarAtribuicoes();
}

// ═══════════════════════════════════════
//  ATRIBUIÇÕES — listar / editar / apagar
// ═══════════════════════════════════════
function popularFiltrosAtribuicoes() {
  const selColab = document.getElementById('atrib-filtro-colab');
  const selLocal = document.getElementById('atrib-filtro-local');
  if (selColab && !selColab.dataset.populated) {
    selColab.innerHTML = '<option value="">Todos</option>';
    COLABORADORES_CACHE.forEach(c => selColab.innerHTML += `<option value="${c.username}">${esc(c.nome)}</option>`);
    selColab.dataset.populated = '1';
  }
  if (selLocal && !selLocal.dataset.populated) {
    selLocal.innerHTML = '<option value="">Todos</option>';
    LOCAIS_CACHE.forEach(l => selLocal.innerHTML += `<option value="${l.id}">${esc(l.nome)}</option>`);
    selLocal.dataset.populated = '1';
  }
}

async function carregarAtribuicoes() {
  popularFiltrosAtribuicoes();
  const selColab = document.getElementById('atrib-filtro-colab');
  const selLocal = document.getElementById('atrib-filtro-local');
  const filtros = {};
  const fU = selColab?.value;       if (fU) filtros.username = fU;
  const fL = selLocal?.value;       if (fL) filtros.localId = fL;
  const fS = document.getElementById('atrib-filtro-semana')?.value; if (fS) filtros.semanaInicio = fS;
  const r = await assApi({acao:'listarAtribuicoesSemana', filtros});
  if (!r.ok) return;
  ATRIBUICOES_CACHE = r.atribuicoes; // reaproveitado por editarAtribuicao — evita repetir o pedido só para achar 1 item
  if (!HORARIOS_TIPO_CACHE.length) await carregarHorariosTipo();
  const lista = document.getElementById('lista-atribuicoes');
  if (!r.atribuicoes.length) {
    lista.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem atribuições para mostrar.</div>';
    return;
  }
  const ordenadas = r.atribuicoes.slice().sort((a,b) => {
    const sA = String(a.semanaInicio).slice(0,10);
    const sB = String(b.semanaInicio).slice(0,10);
    if (sA !== sB) return sB.localeCompare(sA);
    return (a.username||'').localeCompare(b.username||'');
  });
  lista.innerHTML = `<table class="tbl"><thead><tr><th>Colaborador</th><th>Local</th><th>Semana</th><th>Horário Tipo</th><th></th></tr></thead><tbody>${
    ordenadas.map(a => {
      const col = COLABORADORES_CACHE.find(c => c.username === a.username);
      const loc = LOCAIS_CACHE.find(l => l.id === a.localId);
      const hor = HORARIOS_TIPO_CACHE.find(h => h.id === a.horarioTipoId);
      const semStr = String(a.semanaInicio).slice(0,10);
      return `<tr>
        <td style="font-weight:600">${esc(col?.nome || a.username)}</td>
        <td>${esc(loc?.nome || a.localId)}</td>
        <td>${assFormatarData(semStr)}</td>
        <td><span style="background:var(--teal-pale);color:var(--teal);border-radius:5px;padding:2px 8px;font-weight:600;font-size:.78rem">${esc(hor?.nome || a.horarioTipoId)}</span></td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn-sm teal" onclick="editarAtribuicao('${a.id}')">✎ Editar</button>
          <button class="btn-sm danger" onclick="apagarAtribuicao('${a.id}','${(col?.nome||a.username).replace(/'/g,"\\'")}','${semStr}')">✕ Apagar</button>
        </td>
      </tr>`;
    }).join('')
  }</tbody></table>`;
}

// 2026-09-12 (2ª ronda de auditoria): usava sempre um pedido
// listarAtribuicoesSemana sem filtros (todas as atribuições, de todos os
// colaboradores) só para encontrar 1 item — quando a lista já tinha acabado
// de ser carregada por carregarAtribuicoes (é o que desenhou o botão que
// chama esta função). Procura primeiro em ATRIBUICOES_CACHE; só pede ao
// servidor se, por algum motivo, não encontrar lá (ex.: item fora do filtro
// actualmente aplicado).
async function editarAtribuicao(id) {
  let a = ATRIBUICOES_CACHE.find(x => x.id === id);
  if (!a) {
    const r = await assApi({acao:'listarAtribuicoesSemana', filtros:{}});
    if (!r.ok) return;
    a = r.atribuicoes.find(x => x.id === id);
  }
  if (!a) { alert('Atribuição não encontrada.'); return; }
  document.getElementById('atribuir-err').style.display='none';
  document.getElementById('atribuir-ok').style.display='none';
  popularColaboradoresSelect('at-colaborador');
  popularSelectLocal('at-local');
  popularHorariosTipoSelect('at-horario-tipo').then(() => {
    document.getElementById('at-colaborador').value = a.username;
    document.getElementById('at-local').value = a.localId;
    document.getElementById('at-semana').value = String(a.semanaInicio).slice(0,10);
    document.getElementById('at-horario-tipo').value = a.horarioTipoId;
  });
  // Modo edição: esconder o bloco de multi-select + repetição
  injectarUIMultiAtribuicao(true);
  document.getElementById('modal-atribuir').dataset.editId = id;
  document.querySelector('#modal-atribuir .modal-title').textContent = 'Editar Atribuição';
  document.getElementById('modal-atribuir').classList.add('open');
}

async function apagarAtribuicao(id, nomeColab, semana) {
  if (!confirm(`Apagar atribuição de ${nomeColab} para a semana de ${assFormatarData(semana)}?`)) return;
  const r = await assApi({acao:'apagarAtribuicaoSemana', id});
  if (!r.ok) { alert(r.erro || 'Erro ao apagar.'); return; }
  carregarAtribuicoes();
  carregarAmbasVistas();
}

// ═══════════════════════════════════════
//  EXCEÇÕES DIÁRIAS (Horários Especiais)
// ═══════════════════════════════════════
function popularFiltrosExcecoes() {
  const selColab = document.getElementById('exc-filtro-colab');
  const selLocal = document.getElementById('exc-filtro-local');
  if (selColab && !selColab.dataset.populated) {
    selColab.innerHTML = '<option value="">Todos</option>';
    COLABORADORES_CACHE.forEach(c => selColab.innerHTML += `<option value="${c.username}">${esc(c.nome)}</option>`);
    selColab.dataset.populated = '1';
  }
  if (selLocal && !selLocal.dataset.populated) {
    selLocal.innerHTML = '<option value="">Todos</option>';
    LOCAIS_CACHE.forEach(l => selLocal.innerHTML += `<option value="${l.id}">${esc(l.nome)}</option>`);
    selLocal.dataset.populated = '1';
  }
}

async function carregarExcecoes() {
  popularFiltrosExcecoes();
  const lista=document.getElementById('lista-excecoes');
  if (!lista) return;
  if (!TURNOS_CACHE.length) await carregarTurnos();
  const filtros = {};
  const fU = document.getElementById('exc-filtro-colab')?.value; if (fU) filtros.username = fU;
  const fL = document.getElementById('exc-filtro-local')?.value; if (fL) filtros.localId = fL;
  const fD = document.getElementById('exc-filtro-data')?.value;  if (fD) filtros.data = fD;
  const r=await assApi({acao:'listarExcecoesDia',filtros});
  if (!r.ok) return;
  if (!r.excecoes.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem exceções registadas.</div>'; return; }
  const ordenadas=r.excecoes.slice().sort((a,b)=>b.data.localeCompare(a.data));
  lista.innerHTML=`<table class="tbl"><thead><tr><th>Colaborador</th><th>Data</th><th>Turno</th><th>Local</th><th>Motivo</th><th></th></tr></thead><tbody>${
    ordenadas.map(e=>{
      const col=COLABORADORES_CACHE.find(c=>c.username===e.username);
      const t=TURNOS_CACHE.find(x=>x.id===e.turnoTipoId);
      const loc=LOCAIS_CACHE.find(l=>l.id===e.localId);
      return `<tr>
        <td style="font-weight:600">${esc(col?.nome||e.username)}</td>
        <td>${assFormatarData(e.data)}</td>
        <td>${t?`<span style="background:#fff3e0;color:#d97706;border-radius:5px;padding:2px 8px;font-weight:600;font-size:.78rem">${esc(t.nome)}: ${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)}</span>`:esc(e.turnoTipoId)}</td>
        <td>${esc(loc?.nome||e.localId)}</td>
        <td style="font-size:.78rem;color:var(--text-muted)">${esc(e.motivo)||'—'}</td>
        <td style="text-align:right"><button class="btn-sm danger" onclick="removerExcecao('${e.id}')">✕</button></td>
      </tr>`;
    }).join('')
  }</tbody></table>`;
}

function abrirModalExcecao() {
  document.getElementById('exc-err').style.display='none';
  document.getElementById('exc-ok').style.display='none';
  popularColaboradoresSelect('exc-colaborador');
  const selT=document.getElementById('exc-turno');
  const popularTurnos=()=>{
    selT.innerHTML='<option value="">Selecionar turno…</option>';
    TURNOS_CACHE.forEach(t=>{
      const loc=LOCAIS_CACHE.find(l=>l.id===t.localId);
      selT.innerHTML+=`<option value="${t.id}">${esc(t.nome)} (${minParaHora(t.inicioMin)}–${minParaHora(t.fimMin)}) · ${esc(loc?.nome||t.localId)}</option>`;
    });
  };
  if (!TURNOS_CACHE.length) carregarTurnos().then(popularTurnos); else popularTurnos();
  document.getElementById('modal-excecao').classList.add('open');
}

async function guardarExcecao() {
  const err=document.getElementById('exc-err'), ok=document.getElementById('exc-ok');
  err.style.display='none'; ok.style.display='none';
  const excecao={
    username:document.getElementById('exc-colaborador').value,
    data:document.getElementById('exc-data').value,
    turnoTipoId:document.getElementById('exc-turno').value,
    motivo:document.getElementById('exc-motivo').value.trim()
  };
  if (!excecao.username||!excecao.data||!excecao.turnoTipoId) { err.textContent='Preencha colaborador, data e turno.'; err.style.display='block'; return; }
  const r=await assApi({acao:'criarExcecaoDia',excecao});
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  ok.textContent='✅ '+r.mensagem; ok.style.display='block';
  setTimeout(()=>closeModal('modal-excecao'),1000);
  carregarExcecoes();
  carregarAmbasVistas();
}

async function removerExcecao(id) {
  if (!confirm('Remover esta exceção? O colaborador volta ao horário normal nesse dia.')) return;
  const r=await assApi({acao:'apagarExcecaoDia',id});
  if (!r.ok) { alert(r.erro||'Erro ao remover.'); return; }
  carregarExcecoes();
  carregarAmbasVistas();
}

// ═══════════════════════════════════════
//  TABELAS ORDENÁVEIS E FILTRÁVEIS (utilitário genérico)
// ═══════════════════════════════════════
// Pedido do Ricardo (2026-09-10): as tabelas de férias deveriam poder ser
// ordenadas e filtradas por qualquer coluna. Em vez de resolver isto só
// para essa tabela, ficou como utilitário genérico (indexado por um "id"
// próprio por tabela) para poder ser reaproveitado noutras listas no
// futuro. Cada linha de dados é um objecto simples {coluna: valor, ...}
// usado para ordenar; quando o texto a filtrar deve ser diferente do valor
// de ordenação (ex.: datas — ordenar por ISO, filtrar pelo formato
// dd/mm/aaaa que é o que aparece no ecrã), usa-se a chave "coluna__t".
const TABELA_ESTADO = {};
function tabelaEstado_(id) {
  if (!TABELA_ESTADO[id]) TABELA_ESTADO[id] = { sortCol: null, sortDir: 1, filtros: {} };
  return TABELA_ESTADO[id];
}
function tabelaAplicar_(id, linhas) {
  const est = tabelaEstado_(id);
  let idx = linhas.map((_, i) => i);
  Object.keys(est.filtros).forEach(col => {
    const termo = (est.filtros[col] || '').toString().trim().toLowerCase();
    if (!termo) return;
    idx = idx.filter(i => {
      const v = linhas[i][col + '__t'] !== undefined ? linhas[i][col + '__t'] : linhas[i][col];
      return String(v ?? '').toLowerCase().includes(termo);
    });
  });
  if (est.sortCol) {
    idx.sort((a, b) => {
      const va = linhas[a][est.sortCol], vb = linhas[b][est.sortCol];
      if (va == null && vb == null) return 0;
      if (va == null) return -1 * est.sortDir;
      if (vb == null) return 1 * est.sortDir;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * est.sortDir;
      return String(va).localeCompare(String(vb), 'pt') * est.sortDir;
    });
  }
  return idx;
}
function tabelaOrdenarPor(id, col, renderFn) {
  const est = tabelaEstado_(id);
  if (est.sortCol === col) est.sortDir *= -1; else { est.sortCol = col; est.sortDir = 1; }
  renderFn();
}
function tabelaFiltrar(id, col, valor, renderFn) {
  tabelaEstado_(id).filtros[col] = valor;
  // renderFn() reconstrói toda a tabela (innerHTML) — incluindo o próprio
  // campo onde se está a escrever, que fica um elemento DOM novo e perde o
  // foco. Sem isto, cada letra digitada tira o foco do campo e é preciso
  // clicar outra vez antes da letra seguinte ("só permite uma letra de cada
  // vez", reportado pelo Ricardo, 2026-09-10). Guarda a posição do cursor
  // antes de reconstruir e volta a focar + repor o cursor no elemento novo
  // com o mesmo id/coluna a seguir.
  const activo = document.activeElement;
  const cursor = (activo && typeof activo.selectionStart === 'number') ? activo.selectionStart : null;
  renderFn();
  const novo = document.querySelector(`[data-tfiltro-id="${id}"][data-tfiltro-col="${col}"]`);
  if (novo) {
    novo.focus();
    if (cursor !== null && typeof novo.setSelectionRange === 'function') {
      try { novo.setSelectionRange(cursor, cursor); } catch (_) {}
    }
  }
}
function tabelaLimparFiltros(id, renderFn) {
  tabelaEstado_(id).filtros = {};
  renderFn();
}
function tabelaTemFiltros_(id) {
  const f = tabelaEstado_(id).filtros;
  return Object.keys(f).some(k => (f[k] || '').toString().trim() !== '');
}
function tabelaSeta_(id, col) {
  const est = tabelaEstado_(id);
  if (est.sortCol !== col) return '';
  return est.sortDir === 1 ? ' ▲' : ' ▼';
}
function tabelaTh_(id, label, col, renderFnNome) {
  return `<th class="sortavel" onclick="tabelaOrdenarPor('${id}','${col}',${renderFnNome})">${label}${tabelaSeta_(id, col)}</th>`;
}
function tabelaFiltroTexto_(id, col, renderFnNome, placeholder) {
  const v = (tabelaEstado_(id).filtros[col] || '').toString().replace(/"/g, '&quot;');
  return `<input type="text" data-tfiltro-id="${id}" data-tfiltro-col="${col}" placeholder="${placeholder || 'filtrar…'}" value="${v}" oninput="tabelaFiltrar('${id}','${col}',this.value,${renderFnNome})">`;
}
function tabelaFiltroSelect_(id, col, renderFnNome, opcoes) {
  const actual = (tabelaEstado_(id).filtros[col] || '').toString();
  const opts = ['<option value="">Todos</option>', ...opcoes.map(([v,l]) => `<option value="${v}"${v===actual?' selected':''}>${l}</option>`)].join('');
  return `<select data-tfiltro-id="${id}" data-tfiltro-col="${col}" onchange="tabelaFiltrar('${id}','${col}',this.value,${renderFnNome})">${opts}</select>`;
}

// ═══════════════════════════════════════
//  FÉRIAS
// ═══════════════════════════════════════
const TIPO_AUSENCIA_LABEL = {ferias:'🏖 Férias',baixa_medica:'🏥 Baixa médica',licenca:'📄 Licença',outro:'❓ Outro'};

function renderFeriasTabela() {
  const lista=document.getElementById('lista-ferias');
  const dados = FERIAS_CACHE || [];
  if (!dados.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem registos de férias.</div>'; return; }
  const linhas = dados.map(f => {
    const col=COLABORADORES_CACHE.find(c=>c.username===f.username), loc=LOCAIS_CACHE.find(l=>l.id===f.localId);
    return {
      colaborador: col?.nome||f.username,
      tipo: TIPO_AUSENCIA_LABEL[f.tipo]||TIPO_AUSENCIA_LABEL.ferias, tipo__t: f.tipo,
      local: loc?.nome||f.localId, local__t: f.localId,
      inicio: String(f.dataInicio).slice(0,10), inicio__t: assFormatarData(f.dataInicio),
      fim: String(f.dataFim).slice(0,10), fim__t: assFormatarData(f.dataFim),
      dias: Number(f.diasUteis)||0,
      estado: f.estado,
      _f: f
    };
  });
  const idx = tabelaAplicar_('ferias', linhas);
  const th = (label, col) => tabelaTh_('ferias', label, col, 'renderFeriasTabela');
  const locaisOpts = LOCAIS_CACHE.map(l => [l.id, l.nome]);
  const tiposOpts = Object.keys(TIPO_AUSENCIA_LABEL).map(k => [k, TIPO_AUSENCIA_LABEL[k]]);
  const estadosOpts = [['pendente','pendente'],['aprovado','aprovado'],['rejeitado','rejeitado']];
  const linhaFiltros = `<tr class="tbl-filtros">
      <td>${tabelaFiltroTexto_('ferias','colaborador','renderFeriasTabela')}</td>
      <td>${tabelaFiltroSelect_('ferias','tipo','renderFeriasTabela',tiposOpts)}</td>
      <td>${tabelaFiltroSelect_('ferias','local','renderFeriasTabela',locaisOpts)}</td>
      <td>${tabelaFiltroTexto_('ferias','inicio','renderFeriasTabela','dd/mm/aaaa')}</td>
      <td>${tabelaFiltroTexto_('ferias','fim','renderFeriasTabela','dd/mm/aaaa')}</td>
      <td>${tabelaFiltroTexto_('ferias','dias','renderFeriasTabela')}</td>
      <td>${tabelaFiltroSelect_('ferias','estado','renderFeriasTabela',estadosOpts)}</td>
      <td>${tabelaTemFiltros_('ferias')?'<span class="tbl-limpar-filtros" onclick="tabelaLimparFiltros(\'ferias\',renderFeriasTabela)">✕ limpar</span>':''}</td>
    </tr>`;
  const corpo = idx.length
    ? idx.map(i=>{
        const f = linhas[i]._f, o=linhas[i];
        const cor=o.estado==='aprovado'?'color:#00a878':o.estado==='rejeitado'?'color:var(--danger)':'color:#d97706';
        return `<tr><td style="font-weight:600">${esc(o.colaborador)}</td><td style="font-size:.8rem">${o.tipo}</td><td>${esc(o.local)}</td><td>${o.inicio__t}</td><td>${o.fim__t}</td><td style="text-align:center;font-weight:700">${o.dias}</td><td style="${cor};font-weight:600;font-size:.8rem">${o.estado}</td><td style="white-space:nowrap">${f.estado==='pendente'?`<button class="btn-sm teal" onclick="decidirFerias('${f.id}','aprovado')">✓</button> <button class="btn-sm danger" onclick="decidirFerias('${f.id}','rejeitado')">✕</button> `:''}<button class="btn-sm" onclick="abrirEditarFerias('${f.id}')" title="Editar">✎</button>${SESSION.role==='master'?` <button class="btn-sm danger" onclick="apagarFeriasConfirm('${f.id}')" title="Apagar">🗑</button>`:''}</td></tr>`;
      }).join('')
    : `<tr><td colspan="8" style="text-align:center;padding:1.2rem;color:var(--text-muted)">Nenhum registo com estes filtros.</td></tr>`;
  lista.innerHTML = `<table class="tbl"><thead><tr>${th('Colaborador','colaborador')}${th('Tipo','tipo')}${th('Local','local')}${th('Início','inicio')}${th('Fim','fim')}${th('Dias úteis','dias')}${th('Estado','estado')}<th></th></tr>${linhaFiltros}</thead><tbody>${corpo}</tbody></table>`;
}

async function carregarFerias() {
  const ano = document.getElementById('fer-filtro-ano')?.value;
  const filtros = {}; if (ano) filtros.ano = ano;
  const r=await assApi({acao:'listarFerias',filtros}); if (!r.ok) return;
  FERIAS_CACHE = r.ferias;
  renderFeriasTabela();
}

// 2026-09-10: apagar uma ausência — só master (ver fsApagarFerias). Pede
// sempre um motivo (obrigatório no backend) e confirmação extra, por ser
// destrutivo e irreversível.
async function apagarFeriasConfirm(id) {
  const motivo = prompt('Motivo para apagar esta ausência (obrigatório):');
  if (!motivo || !motivo.trim()) return;
  if (!confirm('Apagar definitivamente esta ausência? Esta acção não pode ser desfeita.')) return;
  const r = await assApi({acao:'apagarFerias', id, motivo:motivo.trim()});
  if (!r.ok) { alert(r.erro||'Erro ao apagar.'); return; }
  carregarFerias();
}

function abrirEditarFerias(id) {
  const f = (FERIAS_CACHE||[]).find(x => x.id === id);
  if (!f) return;
  const col = COLABORADORES_CACHE.find(c => c.username === f.username);
  document.getElementById('feredit-id').value = id;
  document.getElementById('feredit-info').textContent = `${col?.nome||f.username}`;
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(()=>{ popularSelectLocal('feredit-local'); document.getElementById('feredit-local').value = f.localId; }); else { popularSelectLocal('feredit-local'); document.getElementById('feredit-local').value = f.localId; }
  document.getElementById('feredit-tipo').value = f.tipo || 'ferias';
  document.getElementById('feredit-inicio').value = String(f.dataInicio).slice(0,10);
  document.getElementById('feredit-fim').value = String(f.dataFim).slice(0,10);
  document.getElementById('feredit-aviso').textContent = f.estado !== 'pendente' ? '⚠ Esta ausência já foi ' + f.estado + '. Ao guardar, volta a ficar pendente para nova aprovação.' : '';
  document.getElementById('mferedit-err').style.display = 'none';
  document.getElementById('modal-editar-ferias').classList.add('open');
}

async function guardarFeriasEditada() {
  const err = document.getElementById('mferedit-err');
  err.style.display = 'none';
  const id = document.getElementById('feredit-id').value;
  const patch = {
    localId: document.getElementById('feredit-local').value,
    tipo: document.getElementById('feredit-tipo').value,
    dataInicio: document.getElementById('feredit-inicio').value,
    dataFim: document.getElementById('feredit-fim').value
  };
  if (!patch.localId || !patch.dataInicio || !patch.dataFim) { showAlert(err, 'Preencha todos os campos.'); return; }
  const r = await assApi({ acao: 'editarFerias', id, patch });
  if (!r.ok) { showAlert(err, r.erro); return; }
  closeModal('modal-editar-ferias');
  carregarFerias();
}

function abrirModalFerias() {
  document.getElementById('mferias-err').style.display='none'; document.getElementById('mferias-conflitos').style.display='none';
  if (!COLABORADORES_CACHE.length) carregarColaboradoresCache().then(()=>popularColaboradoresSelect('fer-colaborador')); else popularColaboradoresSelect('fer-colaborador');
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(()=>popularSelectLocal('fer-local')); else popularSelectLocal('fer-local');
  document.getElementById('modal-ferias').classList.add('open');
}

async function guardarFerias() {
  const err=document.getElementById('mferias-err'), conf=document.getElementById('mferias-conflitos');
  err.style.display='none'; conf.style.display='none';
  const ferias={username:document.getElementById('fer-colaborador').value,localId:document.getElementById('fer-local').value,dataInicio:document.getElementById('fer-inicio').value,dataFim:document.getElementById('fer-fim').value,tipo:(document.getElementById('fer-tipo')?document.getElementById('fer-tipo').value:'ferias')};
  if (!ferias.username||!ferias.localId||!ferias.dataInicio||!ferias.dataFim) { err.textContent='Preencha todos os campos.'; err.style.display='block'; return; }
  const r=await assApi({acao:'registarFerias',ferias});
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  if (r.conflitos&&r.conflitos.length) { conf.textContent=`⚠ Conflitos: loja sem cobertura em ${r.conflitos.length} dia(s): ${r.conflitos.map(assFormatarData).join(', ')}`; conf.style.display='block'; }
  closeModal('modal-ferias'); carregarFerias();
}

async function decidirFerias(id, decisao) {
  const nota=prompt('Nota de justificação (obrigatória):'); if (!nota) return;
  const r=decisao==='aprovado'?await assApi({acao:'aprovarFerias',id,nota}):await assApi({acao:'rejeitarFerias',id,nota});
  if (r.ok) carregarFerias();
}

// ═══════════════════════════════════════
//  FÉRIAS — AUTO-SERVIÇO (2026-09-10)
//  Vista "🏖 Férias", visível a qualquer colaborador autenticado (não só
//  master/coordenador): pedir férias para si próprio e consultar o mapa da
//  sua função. Usa os mesmos gestao-tab/gestao-panel do painel de Gestão só
//  para o estilo — a troca de separador é feita por uma função própria,
//  scoped a #view-ferias, para não interferir com os separadores de Gestão
//  (showGestaoTab mexe nesses elementos a nível do documento inteiro).
// ═══════════════════════════════════════
async function feriasColabActivar() {
  if (!LOCAIS_CACHE.length) await carregarLocaisCache();
  const primeiraTab = document.querySelector('#view-ferias .gestao-tab');
  showFeriasColabTab('minhasferias', primeiraTab);
}

function showFeriasColabTab(id, btn) {
  const view = document.getElementById('view-ferias');
  view.querySelectorAll('.gestao-panel').forEach(p=>p.classList.remove('active'));
  view.querySelectorAll('.gestao-tab').forEach(t=>t.classList.remove('active'));
  document.getElementById('gpanel-'+id).classList.add('active');
  if (btn) btn.classList.add('active');
  // 2026-09-10: idem — deixou de carregar sozinho ao abrir a sub-aba, só
  // preenche o ano por omissão; espera pelo clique em "Procurar"/"Actualizar".
  if (id==='minhasferias') {
    const anoInp=document.getElementById('minhasferias-ano');
    if (anoInp && !anoInp.value) anoInp.value = new Date().getFullYear();
  }
  if (id==='mapaferiascolab') {
    const anoInp=document.getElementById('mapaferiascolab-ano');
    if (anoInp && !anoInp.value) anoInp.value = new Date().getFullYear();
  }
}

function renderMinhasFeriasTabela() {
  const lista=document.getElementById('lista-minhas-ferias');
  const dados = MINHAS_FERIAS_CACHE || [];
  if (!dados.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Ainda não tem pedidos de ausência.</div>'; return; }
  const linhas = dados.map(f => {
    const loc=LOCAIS_CACHE.find(l=>l.id===f.localId);
    return {
      tipo: TIPO_AUSENCIA_LABEL[f.tipo]||TIPO_AUSENCIA_LABEL.ferias, tipo__t: f.tipo,
      local: loc?.nome||f.localId||'—', local__t: f.localId||'',
      inicio: String(f.dataInicio).slice(0,10), inicio__t: assFormatarData(f.dataInicio),
      fim: String(f.dataFim).slice(0,10), fim__t: assFormatarData(f.dataFim),
      dias: Number(f.diasUteis)||0,
      estado: f.estado,
      _f: f
    };
  });
  const idx = tabelaAplicar_('minhasferias', linhas);
  const th = (label, col) => tabelaTh_('minhasferias', label, col, 'renderMinhasFeriasTabela');
  const locaisOpts = LOCAIS_CACHE.map(l => [l.id, l.nome]);
  const tiposOpts = Object.keys(TIPO_AUSENCIA_LABEL).map(k => [k, TIPO_AUSENCIA_LABEL[k]]);
  const estadosOpts = [['pendente','pendente'],['aprovado','aprovado'],['rejeitado','rejeitado']];
  const linhaFiltros = `<tr class="tbl-filtros">
      <td>${tabelaFiltroSelect_('minhasferias','tipo','renderMinhasFeriasTabela',tiposOpts)}</td>
      <td>${tabelaFiltroSelect_('minhasferias','local','renderMinhasFeriasTabela',locaisOpts)}</td>
      <td>${tabelaFiltroTexto_('minhasferias','inicio','renderMinhasFeriasTabela','dd/mm/aaaa')}</td>
      <td>${tabelaFiltroTexto_('minhasferias','fim','renderMinhasFeriasTabela','dd/mm/aaaa')}</td>
      <td>${tabelaFiltroTexto_('minhasferias','dias','renderMinhasFeriasTabela')}</td>
      <td>${tabelaFiltroSelect_('minhasferias','estado','renderMinhasFeriasTabela',estadosOpts)}${tabelaTemFiltros_('minhasferias')?'<span class="tbl-limpar-filtros" onclick="tabelaLimparFiltros(\'minhasferias\',renderMinhasFeriasTabela)">✕ limpar</span>':''}</td>
    </tr>`;
  const corpo = idx.length
    ? idx.map(i=>{
        const o=linhas[i];
        const cor=o.estado==='aprovado'?'color:#00a878':o.estado==='rejeitado'?'color:var(--danger)':'color:#d97706';
        return `<tr><td style="font-size:.8rem">${o.tipo}</td><td>${esc(o.local)}</td><td>${o.inicio__t}</td><td>${o.fim__t}</td><td style="text-align:center;font-weight:700">${o.dias}</td><td style="${cor};font-weight:600;font-size:.8rem">${o.estado}</td></tr>`;
      }).join('')
    : `<tr><td colspan="6" style="text-align:center;padding:1.2rem;color:var(--text-muted)">Nenhum registo com estes filtros.</td></tr>`;
  lista.innerHTML = `<table class="tbl"><thead><tr>${th('Tipo','tipo')}${th('Local','local')}${th('Início','inicio')}${th('Fim','fim')}${th('Dias úteis','dias')}${th('Estado','estado')}</tr>${linhaFiltros}</thead><tbody>${corpo}</tbody></table>`;
}

async function carregarMinhasFerias() {
  if (!LOCAIS_CACHE.length) await carregarLocaisCache();
  // Envia sempre o próprio username no filtro: para um colaborador comum o
  // backend força isto de qualquer forma, mas para master/coordenador é
  // preciso pedir explicitamente — sem isto, fsListarFerias devolve-lhes
  // TODOS os pedidos do sistema (é o que já fazem em Gestão → Férias), não
  // só os seus próprios, que é o que esta aba de auto-serviço deve mostrar.
  const ano = document.getElementById('minhasferias-ano')?.value;
  const filtros = {username:SESSION.username}; if (ano) filtros.ano = ano;
  fsalMeuSaldo(ano);
  const r=await assApi({acao:'listarFerias',filtros}); if (!r.ok) return;
  MINHAS_FERIAS_CACHE = [...r.ferias].sort((a,b)=>String(b.dataInicio).localeCompare(String(a.dataInicio)));
  // Ordenação por data (mais recente primeiro) só como ponto de partida — se
  // o colaborador clicar num cabeçalho, tabelaAplicar_ passa a mandar.
  if (!tabelaEstado_('minhasferias').sortCol) { tabelaEstado_('minhasferias').sortCol = 'inicio'; tabelaEstado_('minhasferias').sortDir = -1; }
  renderMinhasFeriasTabela();
}

function abrirModalPedirFerias() {
  document.getElementById('mpedirferias-err').style.display='none';
  document.getElementById('pf-tipo').value='ferias';
  document.getElementById('pf-inicio').value='';
  document.getElementById('pf-fim').value='';
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(()=>popularSelectLocal('pf-local')); else popularSelectLocal('pf-local');
  document.getElementById('modal-pedir-ferias').classList.add('open');
}

async function guardarPedidoFerias() {
  const err=document.getElementById('mpedirferias-err'); err.style.display='none';
  const ferias={
    tipo: document.getElementById('pf-tipo').value,
    localId: document.getElementById('pf-local').value,
    dataInicio: document.getElementById('pf-inicio').value,
    dataFim: document.getElementById('pf-fim').value
  };
  if (!ferias.dataInicio||!ferias.dataFim) { err.textContent='Preencha as datas de início e fim.'; err.style.display='block'; return; }
  const r=await assApi({acao:'registarFerias',ferias});
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  closeModal('modal-pedir-ferias');
  carregarMinhasFerias();
}

// ═══════════════════════════════════════
//  APROVAÇÕES
// ═══════════════════════════════════════
// 2026-12-30: filtros de colaborador, datas e tipo (o "Todas" não aparecia —
// o valor vazio era trocado por 'pendente' — e não havia forma de procurar).
async function aprovInjetarFiltros() {
  const sel = document.getElementById('aprov-filtro');
  if (!sel || document.getElementById('aprov-f-colab')) return;
  if (!COLABORADORES_CACHE.length) await carregarColaboradoresCache();
  const barra = sel.parentElement;
  barra.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;align-items:flex-end;justify-content:flex-end;margin-bottom:1.25rem';
  const colabs = COLABORADORES_CACHE.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { sensitivity: 'base' }));
  barra.insertAdjacentHTML('afterbegin', `
    <select class="form-input" style="width:auto" id="aprov-f-colab"><option value="">Todos os colaboradores</option>${colabs.map(c => `<option value="${esc(c.username)}">${esc(c.nome)}</option>`).join('')}</select>
    <select class="form-input" style="width:auto" id="aprov-f-tipo"><option value="">Todos os tipos</option><option value="entrada_fora_janela">⏰ Entrada fora de janela</option><option value="saida_fora_janela">⏰ Saída fora de janela</option><option value="pedido_hora_extra">🕐 Pedido de hora extra</option><option value="pedido_entrada_antecipada">🕐 Entrada antecipada</option><option value="entrada_local_diferente">📍 Local diferente</option></select>
    <label style="font-size:.72rem;color:var(--text-muted)">De<input type="date" class="form-input" id="aprov-f-de" style="width:auto;padding:.5rem"></label>
    <label style="font-size:.72rem;color:var(--text-muted)">Até<input type="date" class="form-input" id="aprov-f-ate" style="width:auto;padding:.5rem"></label>`);
  sel.insertAdjacentHTML('afterend', '<button class="btn-primary" style="width:auto;padding:.6rem 1rem;background:var(--success)" onclick="carregarAprovacoes()">🔍 Procurar</button>');
  sel.onchange = null;
  const op = [...sel.options].find(o => o.value === ''); if (op) op.textContent = 'Todas (decididas e pendentes)';
  [...sel.options].forEach(o => { if (o.value === 'pendente') o.textContent = 'Só pendentes'; });
}
async function carregarAprovacoes() {
  const selE = document.getElementById('aprov-filtro');
  const estado = selE ? selE.value : 'pendente';
  const v = id => (document.getElementById(id) || {}).value || '';
  const filtros = {};
  if (estado) filtros.estado = estado;
  if (v('aprov-f-colab')) filtros.colaborador = v('aprov-f-colab');
  if (v('aprov-f-tipo')) filtros.tipo = v('aprov-f-tipo');
  if (v('aprov-f-de')) filtros.de = v('aprov-f-de');
  if (v('aprov-f-ate')) filtros.ate = v('aprov-f-ate');
  // "Todas" sem colaborador nem datas traria a colecção inteira: limita aos últimos 60 dias.
  if (!estado && !filtros.colaborador && !filtros.de) { const d = new Date(); d.setDate(d.getDate() - 60); filtros.de = d.toISOString().slice(0, 10); const el = document.getElementById('aprov-f-de'); if (el) el.value = filtros.de; }
  const r=await assApi({acao:'listarAprovacoes',filtros}); if (!r.ok) return;
  APROVACOES_CACHE = r.aprovacoes;
  const lista=document.getElementById('lista-aprovacoes');
  if (!r.aprovacoes.length) { lista.innerHTML='<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem aprovações para mostrar.</div>'; return; }
  lista.innerHTML=r.aprovacoes.map(a=>{const col=COLABORADORES_CACHE.find(c=>c.username===a.username),loc=LOCAIS_CACHE.find(l=>l.id===a.localId);const tipoLabel={entrada_fora_janela:'⏰ Entrada fora de janela',saida_fora_janela:'⏰ Saída fora de janela',entrada_local_diferente:'📍 Entrada em local diferente',pedido_hora_extra:'🕐 Pedido de hora extra',pedido_entrada_antecipada:'🕐 Pedido de entrada antecipada'}[a.tipo]||a.tipo;
    // Registo móvel (foto+GPS) fora de baliza: mostra link para o mapa e para a
    // foto tirada no momento, se existirem (ver fsListarAprovacoes) — para o
    // coordenador poder confirmar visualmente antes de decidir.
    const linksMovel = (a.movelLat != null && a.movelLng != null)
      ? `<div style="margin-top:.4rem;display:flex;gap:.75rem;font-size:.78rem">
           <a href="https://www.google.com/maps?q=${encodeURIComponent(a.movelLat)},${encodeURIComponent(a.movelLng)}" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">📍 Ver no mapa</a>
           ${a.movelFotoUrl?`<a href="${esc(a.movelFotoUrl)}" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">📷 Ver foto</a>`:''}
         </div>` : '';
    // 2026-09-11, pedido do Ricardo: hora real do registo + hora prevista do
    // turno bem visíveis no cartão (em vez de só embutidas no texto do
    // motivo) — ajuda a decidir sem ter de ir ler a frase toda. Nem todas as
    // aprovações têm turno previsto (ex.: comerciais/AVAC sem horário fixo).
    const temHoras = a.horaRealMin !== undefined && a.horaRealMin !== null && a.horaRealMin !== '';
    const horasLinha = temHoras
      ? `<div style="margin-top:.3rem;font-size:.78rem;color:var(--text-muted)">🕐 Registo real: <strong style="color:var(--text)">${minParaHora(a.horaRealMin)}</strong> · Turno previsto: <strong style="color:var(--text)">${(a.horaPrevistaMin !== undefined && a.horaPrevistaMin !== null && a.horaPrevistaMin !== '') ? minParaHora(a.horaPrevistaMin) : 'sem turno atribuído'}</strong></div>`
      : '';
    // 2026-09-12 (2ª ronda de auditoria) — item crítico de segurança: a.motivo
    // é texto livre escrito pelo PRÓPRIO colaborador (justificação ao registar
    // fora de baliza, ou ao pedir hora extra/entrada antecipada) e ia direto
    // para innerHTML sem escape nenhum — um colaborador podia pôr HTML/script
    // no motivo e ver isso correr no ecrã do master/coordenador que abrisse
    // esta lista para decidir. esc() aplicado a tudo o que pode conter texto
    // não controlado (nome, local, motivo, notas de decisão).
    return `<div class="aprov-card"><div class="aprov-hdr"><div><div class="aprov-nome">${esc(col?.nome||a.username)}</div><div class="aprov-meta">${esc(loc?.nome||a.localId)} · ${assFormatarData(a.data)} · ${esc(tipoLabel)}</div></div><span style="font-size:.75rem;font-weight:600;color:${a.estado==='pendente'?'#d97706':a.estado==='aprovado'?'#00a878':'var(--danger)'}">${esc(a.estado)}</span></div><div class="aprov-motivo">${esc(a.motivo)}</div>${horasLinha}${linksMovel}${a.estado==='pendente'?`<button class="btn-sm teal" onclick="abrirDecisao('${a.id}')">Decidir</button>`:`<div style="font-size:.75rem;color:var(--text-muted)">Decidido por ${esc(a.decididoPor)}: ${esc(a.notaDecisao)}</div>`}</div>`;}).join('');
}

function renderAprovacoesBadge(count) {
  const b = document.getElementById('badge-aprov');
  if (!b) return;
  if (count) { b.textContent = count; b.style.display = 'inline'; }
  else { b.textContent = ''; b.style.display = 'none'; }
}

// 2026-09-12 (2ª ronda de auditoria): esta chamada contornava o
// fetchComRetry/assApi que o resto do ficheiro usa — um fetch cru, sem
// qualquer tentativa extra, que falhava em silêncio (catch vazio) numa rede
// instável, deixando o badge desactualizado sem se notar. Passa a usar
// fetchComRetry directamente (não assApi, porque esta chamada corre em
// segundo plano e não deve mostrar o ecrã de "A processar…") com 2
// tentativas — chega para um badge, sem gastar demasiado tempo.
async function carregarAprovacoesBadge() {
  try {
    const r = await fetchComRetry(urlParaAccao('listarAprovacoes'), {
      acao:'listarAprovacoes', filtros:{estado:'pendente'},
      username: SESSION.username, password: SESSION.password
    }, 2);
    if (r.ok) renderAprovacoesBadge(r.aprovacoes.length);
  } catch(_) {}
}

function abrirDecisao(id) {
  DECISAO_ATUAL = APROVACOES_CACHE.find(a => a.id === id) || null;
  document.getElementById('decisao-id').value=id; document.getElementById('decisao-nota').value=''; document.getElementById('decisao-err').style.display='none';
  atualizarAjusteHora();
  document.getElementById('modal-decisao').classList.add('open');
}
// Constrói a lista de opções de 30 em 30 min entre o horário original e o valor
// pedido, para o dropdown "Hora a considerar" do modal de decisão. Cada tipo tem
// uma regra ligeiramente diferente sobre quais extremos entram na lista — está
// tudo confirmado com exemplos reais, não é uma fórmula "inventada":
//  - entrada tardia / pedido de hora extra: exclui o horário original (nunca se
//    pode "perdoar tudo"), inclui o valor pedido (penalização/crédito máximo).
//  - saída antecipada: exclui o valor pedido (esse é só o valor de "Rejeitado"),
//    inclui o horário original (perdão total é uma opção aqui).
//  - pedido de entrada antecipada: inclui os dois extremos.
function assConstruirListaAjuste(tipo, valorOriginalMin, valorPedidoMin) {
  const min = Math.min(valorOriginalMin, valorPedidoMin);
  const max = Math.max(valorOriginalMin, valorPedidoMin);
  const inicio = (tipo === 'pedido_entrada_antecipada') ? min : (min + 30);
  const opcoes = [];
  for (let v = inicio; v <= max; v += 30) opcoes.push(v);
  return opcoes.length ? opcoes : [max]; // salvaguarda: nunca fica uma lista vazia
}

// Extrai a hora real (HH:MM) embutida no texto do motivo, ex: "Entrada às 09:39
// (previsto 09:30)" → 579 (minutos). Evita precisar de uma coluna nova na Sheet
// só para guardar a hora real em bruto — já está lá, no texto.
function assExtrairMinutosDoMotivo(motivo) {
  const m = /(\d{2}):(\d{2})/.exec(motivo || '');
  if (!m) return null;
  return Number(m[1])*60 + Number(m[2]);
}

function atualizarAjusteHora() {
  const decisao = document.getElementById('decisao-tipo').value;
  const bloco = document.getElementById('fg-ajuste-hora');
  const TIPOS_AJUSTE = ['entrada_fora_janela','saida_fora_janela','pedido_hora_extra','pedido_entrada_antecipada'];
  const mostrar = decisao==='aprovado' && DECISAO_ATUAL && TIPOS_AJUSTE.includes(DECISAO_ATUAL.tipo);
  if (mostrar) {
    const original = Number(DECISAO_ATUAL.valorOriginalMin);
    const pedido = Number(DECISAO_ATUAL.valorPedidoMin);
    let opcoes = assConstruirListaAjuste(DECISAO_ATUAL.tipo, original, pedido);

    // Exceção de benevolência: entrada tardia até 15 min de atraso — o horário
    // original passa também a ser uma opção (perdão total), além da lista normal.
    // Acima de 15 min, só a lista normal (sem o horário original).
    if (DECISAO_ATUAL.tipo === 'entrada_fora_janela') {
      const realMin = assExtrairMinutosDoMotivo(DECISAO_ATUAL.motivo);
      if (realMin !== null && (realMin - original) <= 15 && !opcoes.includes(original)) {
        opcoes = [original, ...opcoes];
      }
    }

    document.getElementById('decisao-ajuste').innerHTML =
      opcoes.map(v => `<option value="${v}">${minParaHora(v)}</option>`).join('');
    bloco.style.display='';
  } else {
    bloco.style.display='none';
  }
}

async function confirmarDecisao() {
  const err=document.getElementById('decisao-err'); err.style.display='none';
  const id=document.getElementById('decisao-id').value, decisao=document.getElementById('decisao-tipo').value, nota=document.getElementById('decisao-nota').value.trim();
  if (!nota) { err.textContent='Nota obrigatória.'; err.style.display='block'; return; }
  const payload = {acao:'decidirAprovacao', id, decisao, nota};
  const blocoAjuste = document.getElementById('fg-ajuste-hora');
  if (blocoAjuste.style.display !== 'none') {
    payload.valorAjustadoMin = Number(document.getElementById('decisao-ajuste').value);
  }
  const r=await assApi(payload);
  if (!r.ok) { err.textContent=r.erro; err.style.display='block'; return; }
  DECISAO_ATUAL = null;
  closeModal('modal-decisao'); carregarAprovacoes(); carregarAprovacoesBadge();
}

// ═══════════════════════════════════════
//  MAPA MENSAL
// ═══════════════════════════════════════
// anoElId/contElId: por omissão usa o painel de Gestão (master/coordenador);
// a vista de auto-serviço "Férias" (2026-09-10) chama isto com os IDs do seu
// próprio painel ('mapaferiascolab-ano'/'mapaferiascolab-conteudo') para
// reaproveitar a mesma renderização sem colidir com o painel de Gestão.
async function carregarMapaFerias(anoElId, contElId) {
  anoElId = anoElId || 'mapaferias-ano';
  contElId = contElId || 'mapaferias-conteudo';
  const ano = document.getElementById(anoElId).value;
  const cont = document.getElementById(contElId);
  if (!ano) { cont.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Indique um ano.</div>'; return; }
  const r = await assApi({acao:'mapaFerias', ano});
  if (!r.ok) { cont.innerHTML = `<div style="text-align:center;padding:1.5rem;color:var(--danger)">${r.erro||'Erro ao carregar.'}</div>`; return; }
  if (!r.colaboradores.length) { cont.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted)">Sem colaboradores activos.</div>'; return; }

  const MESES_ABREV = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const ICONE = {ferias:'🏖', baixa_medica:'🏥', licenca:'📄', outro:'❓'};

  const primeiroDiaMes = (a,m) => `${a}-${String(m+1).padStart(2,'0')}-01`;
  const ultimoDiaMes = (a,m) => { const d = new Date(Number(a), m+1, 0); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

  const thMeses = MESES_ABREV.map(m=>`<th style="padding:4px 3px;font-size:.68rem;text-align:center;border:1px solid #ddd;min-width:80px">${m}</th>`).join('');
  const thTotais = `<th style="padding:4px 6px;font-size:.68rem;text-align:center;border:1px solid #ddd;background:#f0fafa">🏖 Dias</th><th style="padding:4px 6px;font-size:.68rem;text-align:center;border:1px solid #ddd;background:#f0fafa">🏥 Dias</th><th style="padding:4px 6px;font-size:.68rem;text-align:center;border:1px solid #ddd;background:#f0fafa">📄 Dias</th><th style="padding:4px 6px;font-size:.68rem;text-align:center;border:1px solid #ddd;background:#f0fafa">❓ Dias</th>`;

  const tdTotais = t => `<td style="padding:4px 6px;font-size:.75rem;text-align:center;border:1px solid #ddd;background:#f7fdfd;font-weight:600">${t.ferias||'–'}</td><td style="padding:4px 6px;font-size:.75rem;text-align:center;border:1px solid #ddd;background:#f7fdfd;font-weight:600">${t.baixa_medica||'–'}</td><td style="padding:4px 6px;font-size:.75rem;text-align:center;border:1px solid #ddd;background:#f7fdfd;font-weight:600">${t.licenca||'–'}</td><td style="padding:4px 6px;font-size:.75rem;text-align:center;border:1px solid #ddd;background:#f7fdfd;font-weight:600">${t.outro||'–'}</td>`;

  const trLinhas = r.colaboradores.map(col => {
    const tds = MESES_ABREV.map((_,i) => {
      const pIni = primeiroDiaMes(ano,i), pFim = ultimoDiaMes(ano,i);
      const relevantes = col.ausencias.filter(a => a.dataFim>=pIni && a.dataInicio<=pFim);
      if (!relevantes.length) return '<td style="border:1px solid #eee;padding:3px"></td>';
      const badges = relevantes.map(a => {
        const pendente = a.estado==='pendente';
        const dIniFmt = a.dataInicio.slice(8,10)+'/'+a.dataInicio.slice(5,7);
        const dFimFmt = a.dataFim.slice(8,10)+'/'+a.dataFim.slice(5,7);
        const estilo = pendente
          ? 'border:1px dashed var(--teal);color:var(--teal);background:transparent'
          : 'background:var(--teal-pale);color:var(--teal)';
        return `<div title="${esc(a.localNome)} · ${esc(a.diasUteis)} dia(s) útil(eis) · ${esc(a.estado)}" style="font-size:.62rem;border-radius:4px;padding:1px 4px;margin-bottom:2px;white-space:nowrap;${estilo}">${ICONE[a.tipo]||'❓'} ${dIniFmt}–${dFimFmt}</div>`;
      }).join('');
      return `<td style="border:1px solid #eee;padding:3px;vertical-align:top">${badges}</td>`;
    }).join('');
    return `<tr><td style="padding:4px 8px;font-weight:600;font-size:.78rem;border:1px solid #ddd;white-space:nowrap;background:#fafafa">${esc(col.nome)}</td>${tdTotais(col.totais)}${tds}</tr>`;
  }).join('');

  const tg = r.totaisGerais || {ferias:0,baixa_medica:0,licenca:0,outro:0};
  const trTotalGeral = `<tr style="background:var(--teal-pale)"><td style="padding:4px 8px;font-weight:800;font-size:.78rem;border:1px solid #ddd">TOTAL GERAL</td>${tdTotais(tg)}<td colspan="12" style="border:1px solid #ddd"></td></tr>`;

  cont.innerHTML = `<table style="border-collapse:collapse;width:100%">
    <thead><tr style="background:var(--teal);color:white">
      <th style="padding:5px 8px;font-size:.75rem;text-align:left;border:1px solid #005f5f;white-space:nowrap">Colaborador</th>
      ${thTotais}
      ${thMeses}
    </tr></thead>
    <tbody>${trLinhas}${trTotalGeral}</tbody>
  </table>`;
}
window.carregarMapaFerias = carregarMapaFerias;

async function carregarMapa() {
  const localId=document.getElementById('mapa-local').value, mesAno=document.getElementById('mapa-mes').value;
  if (!mesAno) { alert('Seleciona um mês no Mapa Mensal.'); return; }
  if (!TURNOS_TODOS.length) await carregarTurnos();
  const r=await assApi({acao:'mapaMenusal',mesAno,localId}); if (!r.ok) return;
  MAPA_CACHE=r;
  // Horas em falta (2026-12-30): calculadas no servidor (lib/faltas.js do
  // registo de ponto) — horário não cumprido, dias sem registo, entrada sem
  // saída. Quem só tem faltas (nenhum registo no período) também aparece.
  const rf = await assApi({ acao: 'listarFaltas', de: r.periodoInicio, ate: r.periodoFim, localId });
  const pf = (rf && rf.ok && rf.porUser) || {};
  const nomes = {}; (COLABORADORES_CACHE.length ? COLABORADORES_CACHE : (await carregarColaboradoresCache(), COLABORADORES_CACHE)).forEach(c => { nomes[c.username] = c.nome; });
  Object.keys(pf).forEach(u => { if (!r.colaboradores.some(c => c.username === u)) r.colaboradores.push({ username: u, nome: nomes[u] || u, dias: [], totais: { normal: 0, noturno: 0, sabado: 0, domingo: 0, feriado: 0, extraPrimeira: 0, extraSubsequente: 0, total: 0 }, ausencias: {} }); });
  r.colaboradores.forEach(col => { col.emFalta = mapaFaltasDetalhe(pf[col.username], rf && rf.ok); col.extraDet = mapaExtrasDetalhe(col.dias || []); });
  r.colaboradores.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { sensitivity: 'base' }));
  const container=document.getElementById('mapa-conteudo');
  if (!r.colaboradores.length) { container.innerHTML='<div style="text-align:center;padding:2rem;color:var(--text-muted)">Sem registos neste período.</div>'; return; }
  if (FECHOS_CACHE === null) await fechoCarregarLista();
  const fechoDoMapa = fechoPeriodoFechado(r.periodoFim);
  container.innerHTML=`<div style="margin-bottom:1rem;font-size:.82rem;color:var(--text-muted)">Período: ${assFormatarData(r.periodoInicio)} a ${assFormatarData(r.periodoFim)}</div>
  ${fechoDoMapa ? `<div style="background:#e6f9f3;border:1px solid #99e0c8;color:#00795a;border-radius:10px;padding:.6rem .9rem;margin-bottom:1rem;font-size:.82rem">🔒 Período fechado (versão ${fechoDoMapa.versao}, por ${esc(fechoDoMapa.fechadoPor)} em ${esc(fechoDoMapa.fechadoEm)}). Os valores oficiais, já com a compensação horas extra × faltas, estão em <b>Gestão → 🔒 Fecho do mês</b>.</div>` : ''}
  <table class="tbl"><thead><tr><th>Colaborador</th><th>Normal</th><th>Nocturno</th><th>Sábado</th><th>Domingo</th><th>Feriado</th><th>1ª H. Extra</th><th>H. Extra Seg.</th><th>Total</th><th title="Horário estipulado não cumprido: chegar tarde, sair cedo, pausa a mais, dia sem registo ou entrada sem saída (férias, baixas e feriados não contam). Põe o rato por cima do valor para ver os dias.">⛔ Em falta</th><th>Distribuição</th><th>🏖 Férias</th><th>🏥 Baixa</th><th>📄 Licença</th><th>❓ Outro</th></tr></thead><tbody>
  ${r.colaboradores.map(col=>{const t=col.totais,total=t.total||1,a=col.ausencias||{};return `<tr><td style="font-weight:700">${esc(col.nome)}</td><td>${minParaHoraH(t.normal)}</td><td style="color:#1e40af">${minParaHoraH(t.noturno)}</td><td style="color:#d97706">${minParaHoraH(t.sabado)}</td><td style="color:var(--danger)">${minParaHoraH(t.domingo)}</td><td style="color:#7c3aed">${minParaHoraH(t.feriado)}</td><td title="${esc(col.extraDet)}" style="color:#dc2626;cursor:${t.extraPrimeira ? 'help' : 'default'}">${minParaHoraH(t.extraPrimeira)}</td><td title="${esc(col.extraDet)}" style="color:#f97316;cursor:${t.extraSubsequente ? 'help' : 'default'}">${minParaHoraH(t.extraSubsequente)}</td><td style="font-weight:800">${minParaHoraH(t.total)}</td><td title="${esc(col.emFalta.detalhe)}" style="color:${col.emFalta.min ? 'var(--danger)' : 'var(--text-muted)'};font-weight:${col.emFalta.min ? 700 : 400};cursor:${col.emFalta.min ? 'help' : 'default'}">${col.emFalta.erro ? '<span style="color:#b45309">⚠</span>' : col.emFalta.min ? minParaHoraH(col.emFalta.min) : '—'}</td><td style="min-width:120px"><div class="hora-bar">${barra('normal',t.normal,total)}${barra('noturno',t.noturno,total)}${barra('sabado',t.sabado,total)}${barra('domingo',t.domingo,total)}${barra('feriado',t.feriado,total)}${barra('extraPrimeira',t.extraPrimeira,total)}${barra('extraSubsequente',t.extraSubsequente,total)}</div></td><td style="text-align:center">${a.ferias||0}</td><td style="text-align:center">${a.baixa_medica||0}</td><td style="text-align:center">${a.licenca||0}</td><td style="text-align:center">${a.outro||0}</td></tr>`;}).join('')}</tbody></table>`;
}

// 2026-12-30, pedido do Ricardo: o Mapa Mensal mostrava as horas trabalhadas
// e as extra, mas não as que faltaram (ex.: turno até às 18h, saiu às 17h →
// 7h em vez de 8h, sem aparecer a 1h em falta). Por registo com saída:
//   previsto = (saída prevista − entrada prevista) − pausas do turno
//              (a partir de 10/12/2026, turnos > 6h descontam pelo menos 1h —
//              a mesma regra da pausa mínima do registo de ponto);
//   em falta = previsto − total trabalhado (se positivo).
// O total trabalhado já vem com as decisões das Aprovações: uma saída
// antecipada aprovada com a hora prevista não conta como falta.
// Não inclui dias em que a pessoa tinha turno e não registou ponto nenhum.
// Dias com horas extra (o registo de ponto conta como extra os minutos
// trabalhados acima de 8h num dia útil) — para conferir no Mapa Mensal.
function mapaExtrasDetalhe(dias) {
  const l = dias.filter(r => (Number(r.minExtraPrimeira) || 0) + (Number(r.minExtraSubsequente) || 0) + (Number(r.minExtra) || 0) > 0)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)))
    .map(r => `${assFormatarData(String(r.data).slice(0, 10))}: +${minParaHoraH((Number(r.minExtraPrimeira) || 0) + (Number(r.minExtraSubsequente) || 0) + (Number(r.minExtra) || 0))} · ${r.entradaRealMin !== '' ? minParaHora(r.entradaRealMin) : '?'}–${r.saidaRealMin !== '' ? minParaHora(r.saidaRealMin) : '?'} (previsto ${r.entradaPrevMin !== '' && r.entradaPrevMin != null ? minParaHora(r.entradaPrevMin) : '?'}–${r.saidaPrevMin !== '' && r.saidaPrevMin != null ? minParaHora(r.saidaPrevMin) : '?'}) · trabalhado ${minParaHoraH(Number(r.totalTrabalhadoMin) || 0)}${r.estado === 'pendente_aprovacao' ? ' · AGUARDA APROVAÇÃO' : ''}`);
  return l.length ? 'Dias com horas extra (acima de 8h no dia):\n' + l.join('\n') : 'Sem horas extra';
}
const FALTA_MOTIVO = { sem_registo: 'sem registo de ponto', sem_saida: 'entrada sem saída', parcial: 'horário não cumprido' };
function mapaFaltasDetalhe(o, okServidor) {
  if (!okServidor) return { min: 0, erro: true, detalhe: 'Não foi possível calcular as horas em falta — o servidor do registo de ponto ainda não tem esta função (falta publicar o pacote no Cloud Shell?).' };
  if (!o || !o.totalMin) return { min: 0, detalhe: 'Sem horas em falta' };
  return { min: o.totalMin, detalhe: o.dias.map(d => `${assFormatarData(d.data)}: ${minParaHoraH(d.faltaMin)} — ${FALTA_MOTIVO[d.motivo] || d.motivo}${d.motivo === 'parcial' ? ` (previsto ${minParaHoraH(d.previstoMin)}, trabalhado ${minParaHoraH(d.trabalhadoMin)})` : ''}`).join('\n') };
}
function mapaHorasEmFalta(dias) {
  let min = 0; const linhas = [];
  dias.forEach(r => {
    if (r.saidaRealMin === '' || r.saidaRealMin == null || r.entradaPrevMin === '' || r.entradaPrevMin == null || r.saidaPrevMin === '' || r.saidaPrevMin == null) return;
    const dur = Number(r.saidaPrevMin) - Number(r.entradaPrevMin);
    if (!(dur > 0)) return;
    const t = r.turnoTipoId ? turnoPorId(r.turnoTipoId) : null;
    let p = 0;
    if (t) for (let n = 1; n <= 3; n++) { const a = t['pausa'+n+'InicioMin'], b = t['pausa'+n+'FimMin']; if (a !== '' && a != null && b !== '' && b != null && Number(b) > Number(a)) p += Number(b) - Number(a); }
    if (String(r.data).slice(0, 10) >= '2026-12-10' && dur > 360) p = Math.max(p, 60);
    const previsto = dur - p, feito = Number(r.totalTrabalhadoMin) || 0;
    const falta = previsto - feito;
    if (falta >= 1) { min += falta; linhas.push(`${assFormatarData(String(r.data).slice(0,10))}: ${minParaHoraH(falta)} (previsto ${minParaHoraH(previsto)}, trabalhado ${minParaHoraH(feito)})`); }
  });
  return { min, detalhe: linhas.length ? linhas.join('\n') : 'Sem horas em falta' };
}

function barra(tipo,val,total) { if(!val) return ''; const pct=Math.round((val/total)*100); return `<div class="hora-seg ${tipo}" style="width:${pct}%" title="${tipo}: ${minParaHoraH(val)}"></div>`; }

// 2026-09-10, pedido do Ricardo: exportar para Excel (.xlsx) já formatado —
// cabeçalho a cor/negrito, larguras de coluna, dias de férias/baixa/licença
// juntos com as horas no mesmo ficheiro — em vez do .csv simples anterior.
// O ficheiro é montado no backend (fsExportarMapaMenusalExcel, usa uma folha
// de cálculo temporária para ter formatação real) e devolvido em base64;
// aqui só é preciso transformar isso num ficheiro e descarregar.
async function exportarExcel() {
  const localId=document.getElementById('mapa-local').value, mesAno=document.getElementById('mapa-mes').value;
  if (!mesAno) { alert('Seleciona um mês no Mapa Mensal.'); return; }
  const btn = document.getElementById('btn-exportar-excel');
  const textoOriginal = btn ? btn.textContent : null;
  if (btn) { btn.disabled = true; btn.textContent = 'A gerar…'; }
  try {
    const r = await assApi({acao:'exportarMapaMenusalExcel', mesAno, localId});
    if (!r.ok) { alert(r.erro || 'Erro ao gerar o Excel.'); return; }
    const bin = atob(r.ficheiro);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=r.nomeFicheiro||`mapa_horas_${mesAno}.xlsx`; a.click();
    URL.revokeObjectURL(a.href);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = textoOriginal; }
  }
}

// ═══════════════════════════════════════
//  ESCALA PDF
// ═══════════════════════════════════════
// Modal PDF — acessível a todos os utilizadores
function abrirModalPDF() {
  const modal = document.getElementById('modal-escala-pdf');
  // Popular locais
  const sel = document.getElementById('pdf-modal-local');
  sel.innerHTML = '<option value="">Selecionar local…</option>';
  const popular = () => {
    LOCAIS_CACHE.forEach(l => sel.innerHTML += `<option value="${l.id}">${esc(l.nome)}</option>`);
    // Pré-seleccionar local do utilizador se existir
    if (SESSION && SESSION.localId) sel.value = SESSION.localId;
  };
  if (!LOCAIS_CACHE.length) carregarLocaisCache().then(popular); else popular();
  // Mês actual
  const inp = document.getElementById('pdf-modal-mes');
  if (!inp.value) { const h=new Date(); inp.value=h.getFullYear()+'-'+String(h.getMonth()+1).padStart(2,'0'); }
  modal.style.display = 'flex';
}

function fecharModalPDF() {
  document.getElementById('modal-escala-pdf').style.display = 'none';
}

async function gerarEscalaPDFModal() {
  const localId = document.getElementById('pdf-modal-local').value;
  const mesAno  = document.getElementById('pdf-modal-mes').value;
  if (!localId) { alert('Seleciona um local de trabalho.'); return; }
  if (!mesAno)  { alert('Seleciona o mês.'); return; }
  fecharModalPDF();
  await gerarEscalaPDFComDados(localId, mesAno);
}

async function gerarEscalaPDF() {
  const localId = document.getElementById('mapa-local').value;
  const mesAno  = document.getElementById('mapa-mes').value;
  if (!localId) { alert('Seleciona um local de trabalho no Mapa Mensal.'); return; }
  if (!mesAno)  { alert('Seleciona um mês no Mapa Mensal.'); return; }
  await gerarEscalaPDFComDados(localId, mesAno);
}

async function gerarEscalaPDFComDados(localId, mesAno) {

  // Garantir caches carregadas
  if (!TURNOS_CACHE.length) { const rt=await assApi({acao:'listarTurnosTipo'}); if(rt.ok) TURNOS_CACHE=rt.turnos; }
  if (!COLABORADORES_CACHE.length) await carregarColaboradoresCache();

  // Período 20-19: mês seleccionado 2026-05 → 20 Abr a 19 Mai
  const [ano, mes] = mesAno.split('-').map(Number);
  const inicio = new Date(ano, mes-2, 20, 12, 0, 0);
  const fim    = new Date(ano, mes-1, 19, 12, 0, 0);
  const anoInicio = inicio.getFullYear(), mesInicio = inicio.getMonth();

  const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const nomMes = MESES[mes-1] + ' de ' + ano;
  const local  = LOCAIS_CACHE.find(l => l.id === localId);
  const nomLocal = local ? local.nome : localId;

  const fmt = d => String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear();
  const periodoStr = fmt(inicio) + ' a ' + fmt(fim);
  const fmtISO = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  const inicioStr = fmtISO(inicio);
  const fimStr    = fmtISO(fim);

  // Um único pedido para o período inteiro (em vez de um por semana em
  // paralelo) — evita gastar várias das execuções simultâneas partilhadas
  // do Apps Script de uma só vez (ver 12º seguimento, 2026-09-10).
  let respostaPeriodo = await assApi({acao:'gantPeriodo', localId, inicioStr, fimStr});
  for (let tentativa = 0; tentativa < 2 && !respostaPeriodo.ok; tentativa++) {
    await new Promise(r => setTimeout(r, 900));
    respostaPeriodo = await assApi({acao:'gantPeriodo', localId, inicioStr, fimStr});
  }
  if (!respostaPeriodo.ok) {
    alert('Não foi possível carregar os dados deste período (falha de ligação temporária). O PDF não foi gerado — tenta novamente.');
    return;
  }

  // Consolidar dias do período
  const diasMes = {};
  for (const d of respostaPeriodo.dias) diasMes[d.dia] = d;

  const diasOrdenados = Object.keys(diasMes).sort();

  // Todos os colaboradores presentes no período
  const colsMap = new Map();
  for (const dia of diasOrdenados) {
    for (const c of (diasMes[dia].colaboradores || [])) {
      if (!colsMap.has(c.username)) colsMap.set(c.username, c.nome || c.username);
    }
  }
  const cols = [...colsMap.entries()].map(([username, nome]) => ({username, nome}));

  // Turnos presentes neste local neste período
  const turnosUsados = new Map();
  for (const dia of diasOrdenados) {
    for (const c of (diasMes[dia].colaboradores || [])) {
      if (c.turno && !turnosUsados.has(c.turno.id)) {
        turnosUsados.set(c.turno.id, c.turno);
      }
    }
  }
  // Completar com info detalhada do TURNOS_CACHE (pausas, etc.)
  const turnosDetalhados = [...turnosUsados.values()].map(t => {
    const cached = TURNOS_CACHE.find(x => x.id === t.id) || t;
    return cached;
  }).sort((a,b) => (a.inicioMin||0) - (b.inicioMin||0));

  const DIAS_PT = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const corBg = dia => { const dow = new Date(dia+'T12:00:00').getDay(); return dow===0?'#fde8e8':dow===6?'#fef9e7':'#fff'; };
  const durMin = (ini, fim) => { let d = fim - ini; if(d<0) d+=1440; return d; };
  const hm = min => { const h=Math.floor(min/60),m=min%60; return h+'h'+(m?String(m).padStart(2,'0'):''); };

  // ── SECÇÃO 1: Ficha de Turnos ──
  const fichaLinhas = turnosDetalhados.length ? turnosDetalhados.map(t => {
    const durBruta = durMin(t.inicioMin||0, t.fimMin||0);
    const durPausa1 = (t.pausa1InicioMin!=='' && t.pausa1FimMin!=='') ? durMin(t.pausa1InicioMin,t.pausa1FimMin) : 0;
    const durPausa2 = (t.pausa2InicioMin!=='' && t.pausa2FimMin!=='') ? durMin(t.pausa2InicioMin,t.pausa2FimMin) : 0;
    const durPausa3 = (t.pausa3InicioMin!=='' && t.pausa3FimMin!=='') ? durMin(t.pausa3InicioMin,t.pausa3FimMin) : 0;
    const dur = Math.max(0, durBruta - durPausa1 - durPausa2 - durPausa3);
    const pausas = [
      (t.pausa1Label && t.pausa1InicioMin!=='' && t.pausa1FimMin!=='') ? `${t.pausa1Label}: ${minParaHora(t.pausa1InicioMin)}–${minParaHora(t.pausa1FimMin)} (${hm(durPausa1)})` : null,
      (t.pausa2Label && t.pausa2InicioMin!=='' && t.pausa2FimMin!=='') ? `${t.pausa2Label}: ${minParaHora(t.pausa2InicioMin)}–${minParaHora(t.pausa2FimMin)} (${hm(durPausa2)})` : null,
      (t.pausa3Label && t.pausa3InicioMin!=='' && t.pausa3FimMin!=='') ? `${t.pausa3Label}: ${minParaHora(t.pausa3InicioMin)}–${minParaHora(t.pausa3FimMin)} (${hm(durPausa3)})` : null,
    ].filter(Boolean);
    return `<tr>
      <td style="padding:2px 6px;font-weight:700;font-size:.62rem;border:1px solid #ccc;white-space:nowrap">${esc(t.nome)||'—'}</td>
      <td style="padding:2px 6px;font-size:.62rem;border:1px solid #ccc;text-align:center;font-weight:600;color:#007878">${minParaHora(t.inicioMin||0)}</td>
      <td style="padding:2px 6px;font-size:.62rem;border:1px solid #ccc;text-align:center;font-weight:600;color:#007878">${minParaHora(t.fimMin||0)}</td>
      <td style="padding:2px 6px;font-size:.62rem;border:1px solid #ccc;text-align:center">${hm(dur)}</td>
      <td style="padding:2px 6px;font-size:.58rem;border:1px solid #ccc;color:#555">${pausas.join('<br>')||'—'}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="5" style="padding:6px;text-align:center;color:#999;font-size:.62rem;border:1px solid #ccc">Sem turnos definidos para este local neste período.</td></tr>`;

  // ── SECÇÃO 2: Grelha Colaboradores × Dias (tabela única, condensada) ──
  const thDias = diasOrdenados.map(dia => {
    const d = new Date(dia+'T12:00:00');
    const bg = corBg(dia);
    return `<th style="min-width:24px;width:24px;padding:2px 1px;text-align:center;font-size:.56rem;background:${bg};border:1px solid #ccc;line-height:1.2;color:#111">
      <div style="font-weight:700;color:#111">${d.getDate()}</div>
      <div style="color:#666;font-weight:400;font-size:.48rem">${DIAS_PT[d.getDay()]}</div>
    </th>`;
  }).join('');

  const trColabs = cols.length ? cols.map(col => {
    const celdas = diasOrdenados.map(dia => {
      const dInfo = diasMes[dia];
      const info  = dInfo?.colaboradores.find(c => c.username === col.username);
      const bg    = corBg(dia);
      let label = '–', cor = '#ccc', title = '';
      if (info?.emFerias) { label = {ferias:'🏖',baixa_medica:'🏥',licenca:'📄',outro:'❓'}[info.tipoAusencia]||'🏖'; cor='transparent'; }
      else if (info?.turno && !info.folga) {
        label = info.turno.nome || minParaHora(info.turno.inicioMin);
        cor = info.especial ? '#d97706' : '#007878';
        title = `${info.turno.nome}: ${minParaHora(info.turno.inicioMin)}–${minParaHora(info.turno.fimMin)}`;
      }
      return `<td style="text-align:center;font-size:.5rem;padding:2px 1px;border:1px solid #ddd;background:${bg}" title="${esc(title)}">
        ${label==='–'?'<span style="color:#ddd">–</span>':`<span style="color:${cor};font-weight:700">${esc(label)}</span>`}
      </td>`;
    }).join('');
    return `<tr>
      <td style="padding:2px 6px;font-weight:600;font-size:.64rem;border:1px solid #ccc;white-space:nowrap;background:#fafafa">${esc(col.nome)}</td>
      ${celdas}
    </tr>`;
  }).join('') : `<tr><td colspan="${diasOrdenados.length+1}" style="padding:6px;text-align:center;color:#999;font-size:.7rem;border:1px solid #ccc">Sem colaboradores atribuídos neste período.</td></tr>`;

  // ── SECÇÃO 3: Trocas / Alterações ──
  const linhasTrocas = Array.from({length:6}, (_,i) =>
    `<tr style="height:15px">
      <td style="border:1px solid #ccc;padding:1px 5px;font-size:.58rem;color:#bbb;text-align:center">${i+1}</td>
      <td style="border:1px solid #ccc"></td>
      <td style="border:1px solid #ccc"></td>
      <td style="border:1px solid #ccc"></td>
      <td style="border:1px solid #ccc"></td>
      <td style="border:1px solid #ccc"></td>
    </tr>`
  ).join('');

  const hoje = new Date().toLocaleDateString('pt-PT');

  const html = `
    <div style="font-family:'Outfit',Arial,sans-serif;color:#111;font-size:8.5pt;line-height:1.25">
      <!-- CABEÇALHO -->
      <div style="display:flex;align-items:flex-start;justify-content:space-between;border-bottom:2px solid #007878;padding-bottom:5px;margin-bottom:8px">
        <div>
          <div style="font-size:11pt;font-weight:800;color:#007878;text-transform:uppercase;letter-spacing:-.01em">Arpuro &amp; Redemóvel, Lda</div>
          <div style="font-size:6.5pt;color:#555;margin-top:1px">NIPC 503 198 749 &nbsp;·&nbsp; Mapa de Trabalho para Afixação Obrigatória</div>
          <div style="font-size:7.5pt;font-weight:700;color:#333;margin-top:2px">📍 ${nomLocal}</div>
          <div style="font-size:6.5pt;color:#666;margin-top:1px">Período: <strong>${periodoStr}</strong> &nbsp;·&nbsp; Escala de ${nomMes}</div>
        </div>
        <div style="text-align:right;font-size:6pt;color:#999;line-height:1.5;border:1px solid #eee;padding:3px 7px;border-radius:5px">
          <div style="font-weight:700;color:#555">Emitido em ${hoje}</div>
          <div>Portal Redemóvel</div>
          <div style="margin-top:2px;font-size:5.5pt">Art.º 215.º CT — Afixar no local de trabalho</div>
        </div>
      </div>
      <!-- SECÇÃO A: FICHA DE TURNOS -->
      <div style="font-size:7pt;font-weight:800;color:#007878;text-transform:uppercase;letter-spacing:.05em;margin-bottom:3px;margin-top:2px">
        A — Definição de Turnos
      </div>
      <table style="border-collapse:collapse;width:100%;margin-bottom:8px">
        <thead>
          <tr style="background:#007878;color:white">
            <th style="padding:2px 6px;font-size:.6rem;text-align:left;border:1px solid #005f5f">Designação do Turno</th>
            <th style="padding:2px 6px;font-size:.6rem;text-align:center;border:1px solid #005f5f">Entrada</th>
            <th style="padding:2px 6px;font-size:.6rem;text-align:center;border:1px solid #005f5f">Saída</th>
            <th style="padding:2px 6px;font-size:.6rem;text-align:center;border:1px solid #005f5f">Duração&nbsp;líquida</th>
            <th style="padding:2px 6px;font-size:.6rem;text-align:left;border:1px solid #005f5f">Pausas / Intervalos</th>
          </tr>
        </thead>
        <tbody>${fichaLinhas}</tbody>
      </table>
      <!-- SECÇÃO B: GRELHA DE ATRIBUIÇÃO -->
      <div style="font-size:7pt;font-weight:800;color:#007878;text-transform:uppercase;letter-spacing:.05em;margin-bottom:3px">
        B — Atribuição de Turnos por Colaborador
      </div>
      <div style="overflow-x:auto;margin-bottom:10px">
        <table style="border-collapse:collapse;width:100%;table-layout:fixed">
          <thead>
            <tr style="background:#007878;color:white">
              <th style="padding:3px 6px;font-size:.64rem;text-align:left;border:1px solid #005f5f;white-space:nowrap;min-width:110px">Nome Completo</th>
              ${thDias}
            </tr>
          </thead>
          <tbody>${trColabs}</tbody>
        </table>
      </div>
      <div style="font-size:6pt;color:#888;margin-bottom:8px">
        🏖 Férias &nbsp;·&nbsp; <span style="color:#007878;font-weight:700">■</span> Turno normal &nbsp;·&nbsp; <span style="color:#d97706;font-weight:700">■</span> Turno especial &nbsp;·&nbsp; – Folga/não atribuído &nbsp;·&nbsp; <span style="background:#fde8e8;padding:0 3px">Domingo</span> &nbsp;·&nbsp; <span style="background:#fef9e7;padding:0 3px">Sábado</span>
      </div>
      <!-- SECÇÃO C: TROCAS -->
      <div style="font-size:7pt;font-weight:800;color:#007878;text-transform:uppercase;letter-spacing:.05em;margin-bottom:3px">
        C — Trocas e Alterações de Turno
      </div>
      <table style="border-collapse:collapse;width:100%;margin-bottom:10px">
        <thead>
          <tr style="background:#f0fafa">
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem;width:18px;text-align:center">#</th>
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem">Data</th>
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem">Colaborador (cede turno)</th>
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem">Colaborador (assume turno)</th>
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem">Turno</th>
            <th style="border:1px solid #ccc;padding:2px 5px;font-size:.58rem">Ass. Responsável</th>
          </tr>
        </thead>
        <tbody>${linhasTrocas}</tbody>
      </table>
      <!-- RODAPÉ LEGAL -->
      <div style="border-top:1px solid #007878;padding-top:5px;display:flex;justify-content:space-between;align-items:flex-end">
        <div style="font-size:6pt;color:#555">
          <div style="font-weight:700">Responsável pelo estabelecimento:</div>
          <div style="margin-top:10px;border-top:1px solid #555;width:160px;padding-top:2px;font-size:5.5pt;color:#888">Assinatura e data</div>
        </div>
        <div style="font-size:5.5pt;color:#bbb;text-align:right">
          <div>Arpuro &amp; Redemóvel, Lda · NIPC 503 198 749</div>
          <div>Gerado automaticamente pelo Portal Redemóvel · ${hoje}</div>
        </div>
      </div>
    </div>
  `;

  // Gerar o PDF diretamente (sem popup nem impressão manual) — usa html2pdf.js
  // Invólucro com altura zero: esconde visualmente o conteúdo (nada aparece no ecrã)
  // sem o tirar das coordenadas normais da página — posicionar com left:-9999px
  // confundia o html2canvas e produzia uma captura em branco.
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'height:0;overflow:hidden;';
  const container = document.createElement('div');
  // Largura já ajustada para caber numa página A4 paisagem (297mm) menos margens, a ~96dpi.
  // Tentar "encolher depois" com CSS zoom baralhava o texto (mau suporte no html2canvas) —
  // é mais fiável dar-lhe logo a largura certa e deixar as tabelas (width:100%) ajustarem-se.
  container.style.cssText = 'width:1000px;background:#fff;padding:1.2cm;font-family:Outfit,Arial,sans-serif;color:#111';
  container.innerHTML = html;
  wrapper.appendChild(container);
  document.body.appendChild(wrapper);

  const nomeFicheiro = `Escala_${nomLocal.replace(/[^a-zA-Z0-9]+/g,'_')}_${nomMes.replace(/\s+/g,'_')}.pdf`;

  try {
    await html2pdf().set({
      margin: 8,
      filename: nomeFicheiro,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
      pagebreak: { mode: ['avoid-all','css','legacy'] }
    }).from(container).save();
  } catch(e) {
    alert('Erro ao gerar o PDF: ' + (e && e.message ? e.message : e));
  } finally {
    document.body.removeChild(wrapper);
  }
}


function minParaHora(min) { const h=Math.floor(Number(min)/60),m=Number(min)%60; return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0'); }
// 2026-10-09 — mostra a hora contabilizada (após arredondamento/tolerância) e,
// quando existir e for diferente, a hora real do clique ("...RegistadoMin"),
// lado a lado na mesma coluna. Registos anteriores a esta correção não têm
// o campo "...RegistadoMin" — nesse caso mostra-se apenas a hora contabilizada.
function horaComReal(contabMin, registadoMin) {
  if (contabMin === '' || contabMin === undefined || contabMin === null) return '—';
  const base = minParaHora(contabMin);
  const temReal = registadoMin !== '' && registadoMin !== undefined && registadoMin !== null;
  if (temReal && Number(registadoMin) !== Number(contabMin)) {
    return `${base} <span style="font-size:.72rem;color:var(--text-muted)">(real: ${minParaHora(registadoMin)})</span>`;
  }
  return base;
}
function minParaHoraH(min) { const m=Number(min),h=Math.floor(m/60),r=m%60; return r>0?`${h}h${String(r).padStart(2,'0')}m`:`${h}h`; }
function minParaHoraInput(min) { return minParaHora(min); }
function horaParaMin(str) { if(!str) return ''; const [h,m]=str.split(':').map(Number); return h*60+m; }
function segundaFeira(d) { const dt=new Date(d),dow=dt.getDay(),diff=dow===0?-6:1-dow; dt.setDate(dt.getDate()+diff); return dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0'); }

// ═══════════════════════════════════════
//  REGRAS E RGPD — leitura obrigatória (2026-09-09)
// ═══════════════════════════════════════
// REGRAS_VERSAO: bump manual sempre que o texto em #view-regras (HTML) mudar
// de forma substantiva — invalida as confirmações anteriores (ficam presas à
// versão antiga) e faz reaparecer o aviso "por confirmar" para todos.
// IMPORTANTE: manter sincronizado com a constante homónima em registo-movel.html.
// v2 (2026-12-11): pausa mínima obrigatória (secção 3) e avisos de marcação
// no telemóvel (nova secção 6).
const REGRAS_VERSAO = 2;

// Devolve true/false consoante o colaborador já confirmou (ou não) a versão
// actual do texto — usado quer para actualizar a própria vista "Regras"
// (banner, info, botão de rodapé, badge no separador), quer por
// verificarRegrasGate() para decidir se bloqueia a navegação.

// ── Regras v2 (2026-12-11): pausa mínima + avisos no telemóvel ─────────────
// O texto das Regras vive no equipa-redemovel-v3.html (GAS). Para não obrigar
// a editar esse ficheiro, os dois acrescentos são inseridos aqui, no sítio
// certo da página: depois do parágrafo das pausas que ultrapassam o previsto
// (secção 3) e antes de "Qualquer dúvida sobre estas regras" (nova secção 6).
// Idempotente: só insere uma vez; se o texto já estiver no HTML, não duplica.
const REGRAS_V2_BLOCO1 = '<p><strong>Pausa mínima obrigatória (a partir de 10 de dezembro de 2026).</strong> Nenhum trabalhador pode prestar mais de 5 horas de trabalho seguidas sem pausa. Por isso, em todos os dias com mais de 6 horas entre a entrada e a saída, o sistema desconta sempre, no mínimo, a pausa prevista no horário de cada trabalhador — 1 hora na generalidade dos horários e 1 hora e 30 minutos nos horários que a preveem.</p> <p>Se a pausa marcada for mais curta do que a prevista (por exemplo, por esquecimento ou por uma marcação desfasada), o tempo em falta é descontado na mesma e não é contabilizado como tempo de trabalho nem como trabalho adicional. Se a pausa marcada for mais longa do que a prevista, conta o tempo efetivamente marcado.</p> <p>Esta regra não dispensa a marcação: o início e o regresso de cada pausa devem continuar a ser sempre registados no sistema.</p>';
const REGRAS_V2_BLOCO2 = '<h3 style="font-size:1rem;color:var(--teal);margin:1.5rem 0 .75rem 0">6. Avisos de marcação no telemóvel</h3> <p>Para ajudar a evitar esquecimentos, cada trabalhador pode ativar no seu telemóvel avisos automáticos à hora de cada movimento do seu horário: <strong>entrada, início da pausa, regresso da pausa e saída</strong>. O aviso só é enviado se essa marcação ainda não tiver sido feita. Não há avisos nos dias de folga nem durante as férias.</p> <p><strong>Como ativar (uma única vez em cada telemóvel):</strong></p> <p>1. No telemóvel, abrir <a href="https://redemovel-registo-ponto-389728721690.europe-west1.run.app/avisos" target="_blank" rel="noopener" style="color:var(--teal);font-weight:600">a página dos Avisos de Ponto</a> (link: <span style="font-family:monospace;font-size:.8rem">redemovel-registo-ponto-389728721690.europe-west1.run.app/avisos</span>).<br> 2. Entrar com o mesmo utilizador e password do portal.<br> 3. Tocar em <strong>Ativar avisos neste telemóvel</strong> e aceitar o pedido de notificações.<br> 4. Tocar em <strong>Enviar aviso de teste</strong> para confirmar que está a funcionar.</p> <p><strong>Android:</strong> usar o Chrome. <strong>iPhone:</strong> abrir a página no Safari, tocar em <em>Partilhar</em> → <em>Adicionar ao ecrã principal</em>, abrir a partir do novo ícone <em>Avisos Ponto</em> e ativar aí (a Apple só permite avisos a partir do ícone no ecrã principal).</p> <p>Os avisos são uma ajuda e não substituem a marcação: a responsabilidade de registar corretamente a entrada, as pausas e a saída continua a ser de cada trabalhador. Os avisos podem ser desativados a qualquer momento na mesma página.</p> <p><strong>Dados:</strong> para enviar os avisos, o sistema guarda apenas o endereço técnico de notificações do telemóvel associado ao utilizador. Os avisos não recolhem localização, fotografias nem qualquer outro dado do telemóvel, e esse endereço é apagado quando os avisos são desativados ou deixam de ser válidos.</p>';
function regrasAplicarV2() {
  const vista = document.getElementById('view-regras');
  if (!vista || vista.querySelector('[data-regras-v2]') || /Pausa mínima obrigatória/.test(vista.textContent)) return;
  const ps = [...vista.querySelectorAll('p')];
  const hs = [...vista.querySelectorAll('h3')];
  const painel = vista.querySelector('.panel') || vista;
  const bloco = (n, html) => { const d = document.createElement('div'); d.setAttribute('data-regras-v2', n); d.innerHTML = html; return d; };
  // Bloco 1: depois do parágrafo das pausas que ultrapassam o previsto; sem
  // ele, antes da secção 4; em último caso, no fim do painel das regras.
  const pPausas = ps.find(p => /pausa que ultrapass/i.test(p.textContent));
  const h4 = hs.find(h => /^\s*4\./.test(h.textContent));
  if (pPausas) pPausas.after(bloco('1', REGRAS_V2_BLOCO1));
  else if (h4) h4.before(bloco('1', REGRAS_V2_BLOCO1));
  else painel.appendChild(bloco('1', REGRAS_V2_BLOCO1));
  // Bloco 2 (secção 6): antes de "Qualquer dúvida…"; sem ele, no fim do painel.
  const pDuvidas = ps.find(p => /Qualquer d[úu]vida/i.test(p.textContent));
  if (pDuvidas) pDuvidas.before(bloco('2', REGRAS_V2_BLOCO2));
  else painel.appendChild(bloco('2', REGRAS_V2_BLOCO2));
}
try { regrasAplicarV2(); } catch (_) {}

async function regrasActivar() {
  try { regrasAplicarV2(); } catch (_) {}
  const r = await assApi({acao:'minhaConfirmacaoRegras', versao:REGRAS_VERSAO});
  // 2026-09-12 (correcção no mesmo dia): r.ok===false significa "não
  // conseguimos perguntar ao servidor" (falha de rede/timeout) — não é o
  // mesmo que o servidor responder "ainda não confirmaste". Antes desta
  // correcção, `r.ok && r.confirmado` tratava qualquer falha de rede como
  // "por confirmar", o que — combinado com o timeout de fetchComRetry —
  // chegou a mandar de volta para "Regras" um colaborador que já tinha
  // confirmado, só por causa de uma resposta lenta. Em caso de falha,
  // não mexe no aviso/badge existentes e não bloqueia a navegação.
  if (!r.ok) return true;
  const banner = document.getElementById('regras-banner-pendente');
  const info = document.getElementById('regras-confirmado-info');
  const badge = document.getElementById('badge-regras');
  const rodapePendente = document.getElementById('regras-confirmar-pendente-rodape');
  const rodapeFeito = document.getElementById('regras-confirmar-feito-rodape');
  const confirmado = !!r.confirmado;
  if (confirmado) {
    if (banner) banner.style.display = 'none';
    if (info) { info.style.display = 'block'; info.textContent = `✅ Confirmaste a leitura destas regras em ${r.confirmadoEm}.`; }
    if (badge) badge.style.display = 'none';
    if (rodapePendente) rodapePendente.style.display = 'none';
    if (rodapeFeito) rodapeFeito.style.display = 'block';
  } else {
    if (banner) banner.style.display = 'block';
    if (info) info.style.display = 'none';
    if (badge) badge.style.display = 'inline';
    if (rodapePendente) rodapePendente.style.display = '';
    if (rodapeFeito) rodapeFeito.style.display = 'none';
  }
  if (SESSION && (SESSION.role==='master'||SESSION.role==='coordenador_lojas')) {
    const painel = document.getElementById('panel-regras-confirmacoes');
    if (painel) painel.style.display = '';
    carregarConfirmacoesRegras();
  }
  return confirmado;
}

// Bloqueia a navegação a tudo excepto "Regras" enquanto o colaborador não
// confirmar a leitura da versão actual — chamado no arranque (enterDashboard).
// Devolve true se já está confirmado (nada bloqueado, pode prosseguir para
// mostrarVistaInicial()).
async function verificarRegrasGate() {
  const navList = document.getElementById('topbar-nav-list');
  const confirmado = await regrasActivar();
  if (!confirmado) {
    if (navList) navList.classList.add('regras-gate');
    const navBtn = document.querySelector('.nav-item.regras-nav-item');
    showView('regras', navBtn);
    return false;
  }
  if (navList) navList.classList.remove('regras-gate');
  return true;
}

async function confirmarLeituraRegras() {
  const btn = document.getElementById('btn-confirmar-regras');
  const erro = document.getElementById('regras-confirmar-erro');
  if (erro) erro.style.display = 'none';
  if (btn) { btn.disabled = true; btn.textContent = 'A confirmar…'; }
  let r;
  try {
    r = await assApi({acao:'confirmarLeituraRegras', versao:REGRAS_VERSAO});
  } catch (err) {
    r = { ok:false, erro: 'Falha de ligação ao servidor. Tenta novamente.' };
  }
  if (btn) { btn.disabled = false; btn.textContent = 'Li e tomei conhecimento'; }
  if (!r.ok) {
    const msg = r.erro || 'Erro ao confirmar.';
    if (erro) { erro.textContent = '⚠ ' + msg; erro.style.display = 'block'; }
    else alert(msg);
    return;
  }
  await regrasActivar();
  const navList = document.getElementById('topbar-nav-list');
  if (navList) navList.classList.remove('regras-gate');
  await mostrarVistaInicial();
}

async function carregarConfirmacoesRegras() {
  if (!COLABORADORES_CACHE.length) await carregarColaboradoresCache();
  const r = await assApi({acao:'listarConfirmacoesRegras', versao:REGRAS_VERSAO});
  const container = document.getElementById('lista-confirmacoes-regras');
  if (!container) return;
  if (!r.ok) { container.innerHTML = `<div style="color:var(--danger)">${esc(r.erro)}</div>`; return; }
  const confirmadosSet = new Set(r.confirmacoes.map(c=>c.username));
  const linhas = COLABORADORES_CACHE.map(c => {
    const confirmado = confirmadosSet.has(c.username);
    const info = r.confirmacoes.find(x=>x.username===c.username);
    return `<tr><td style="font-weight:600">${esc(c.nome)}</td><td>${confirmado?`<span style="color:var(--success);font-weight:600">✓ Confirmado — ${esc(info.confirmadoEm)}</span>`:'<span style="color:var(--danger);font-weight:600">✗ Por confirmar</span>'}</td></tr>`;
  }).join('');
  const total = COLABORADORES_CACHE.length, feitos = confirmadosSet.size;
  container.innerHTML = `<div style="margin-bottom:.75rem;font-size:.82rem;color:var(--text-muted)">${feitos} de ${total} colaborador(es) confirmaram a leitura da versão actual.</div><table class="tbl"><thead><tr><th>Colaborador</th><th>Estado</th></tr></thead><tbody>${linhas}</tbody></table>`;
}


// ═══════════════════════════════════════════════════════════════════════════
//  DASHBOARD DE ATIVIDADE — ASSISTENTES DE LOJA (2026-11-21)
// ═══════════════════════════════════════════════════════════════════════════
// Os números vêm do Controlo de Caixa (Faturação GSV), acção
// `dashboardAssistentes` no serviço Cloud Run da caixa — com as mesmas
// credenciais que o portal já tem em memória. Mede atividade em UNIDADES:
// equipamentos (telemóveis + hotspots), acessórios e attach rate.
// ⛔ Nunca mostra comissões — o servidor nem sequer as envia.
// Entrada forçada: depois de registar a entrada no ponto, um assistente que
// não abre o dashboard há 2 dias ou mais é levado para cá; o botão
// "Continuar" está sempre visível (puxar, não empurrar).
// ── Cores da marca em todo o Portal (2026-11-21, pedido do Ricardo) ──────
// O turquesa do logótipo é #12d6e0. Como fundo com texto branco (barra de
// cima, botões, cabeçalhos) usa-se o mesmo tom mais escuro, para o texto
// continuar legível; o turquesa puro fica para realces e barras. Sobrepõe as
// variáveis :root do equipa-redemovel-v3.html sem mexer nesse ficheiro.
(function aplicarCoresMarca() {
  try {
    if (document.getElementById('cores-marca')) return;
    const st = document.createElement('style');
    st.id = 'cores-marca';
    // 2026-12-20 (escala do ecrã): .main-content tem width:100% + padding de
    // 2rem sem box-sizing — em ecrãs com menos de ~1470px de largura útil
    // (portátil, ou zoom/escala do Windows a 125%) ficava 64px mais larga do
    // que a janela e cortava à direita os separadores e os cartões de Gestão.
    st.textContent = ':root{--teal:#0b8e98;--teal-dark:#087680;--teal-light:#12d6e0;--teal-pale:#e2f9fb;--off-white:#f3fbfc;--gray-light:#e4f0f1;}'
      + '.main-content{box-sizing:border-box;}'
      // Barra de cima em ecrãs estreitos: menos folga nos botões e sem o
      // relógio, para o "Sair" não sair do ecrã.
      + '@media(max-width:1280px){.topbar{padding:0 1rem}.topbar-left{gap:1rem}.nav-item{padding:.45rem .55rem;font-size:.8rem}.topbar-clock{display:none}.topbar-right{gap:.75rem}}';
    document.head.appendChild(st);
  } catch (_) {}
})();

const DASH_ROLES = new Set(['master', 'coordenador', 'coordenador_lojas', 'assistente', 'assistente_loja']);
let DASH_DADOS = null;
// Vista inicial do ranking por loja (pedido do Ricardo, 2026-11-21):
// assistente vê a sua loja; coordenador/Master vêem "Por loja".
let DASH_ESTADO = { mes: null, ambito: null, verComo: '', forcado: false };

function dashTemAcesso() { return !!(SESSION && DASH_ROLES.has(String(SESSION.role || '').toLowerCase())); }
function dashPct(v) { return v === null || v === undefined ? '—' : String(v).replace('.', ',') + '%'; }
function dashEuro(v) { return (Number(v) || 0).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' }); }
function dashLojaCurta(l) {
  const s = String(l || '');
  if (/Ovar/i.test(s)) return 'Ovar';
  if (/Arouca/i.test(s)) return 'Arouca';
  if (/Liberdade/i.test(s)) return 'Liberdade';
  if (/8/.test(s) && /Avenida/i.test(s)) return '8ª Avenida';
  if (/Azem/i.test(s)) return 'OAZ';
  return s.replace(/^Redemóvel\s*-\s*/i, '') || '—';
}
function dashDataCurta(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '—'; }

function dashGarantirEstilos() {
  if (document.getElementById('dash-estilos')) return;
  const st = document.createElement('style');
  st.id = 'dash-estilos';
  st.textContent = `
  /* Cor da marca Redemóvel (turquesa do logótipo, #12d6e0), só neste painel.
     --dash-forte: versão mais escura do mesmo tom, para fundos com texto branco. */
  #dash-assist { max-width:1100px; margin:0 auto; --dash-cor:#12d6e0; --dash-forte:var(--teal); --dash-claro:var(--teal-pale); --dash-texto:var(--teal-dark); }
  .dash-topo { display:flex; align-items:flex-end; justify-content:space-between; gap:1rem; flex-wrap:wrap; margin-bottom:1.25rem; }
  .dash-controles { display:flex; gap:.5rem; align-items:center; flex-wrap:wrap; }
  .dash-controles .form-input { width:auto; padding:.45rem .7rem; font-size:.82rem; }
  .dash-continuar { background:var(--dash-forte); color:#fff; border:none; border-radius:10px; padding:.65rem 1.2rem; font-family:'Outfit',sans-serif; font-weight:700; font-size:.9rem; cursor:pointer; }
  .dash-hero { background:var(--dash-forte); color:#fff; border-radius:16px; padding:1.4rem 1.5rem; display:grid; grid-template-columns:auto 1fr; gap:1.5rem; align-items:center; margin-bottom:1rem; }
  .dash-hero-num { font-size:3.4rem; font-weight:800; line-height:1; letter-spacing:-.03em; font-variant-numeric:tabular-nums; }
  .dash-hero-lbl { font-size:.72rem; font-weight:700; text-transform:uppercase; letter-spacing:.08em; opacity:.75; margin-bottom:.35rem; }
  .dash-hero-pos { display:flex; gap:1.25rem; flex-wrap:wrap; }
  .dash-hero-pos div b { font-size:1.6rem; font-weight:800; display:block; line-height:1.1; }
  .dash-hero-pos div span { font-size:.75rem; opacity:.75; }
  .dash-barra { position:relative; height:8px; background:rgba(255,255,255,.2); border-radius:4px; margin-top:.9rem; }
  .dash-barra i { position:absolute; left:0; top:0; bottom:0; background:var(--dash-cor); border-radius:4px; }
  .dash-barra em { position:absolute; top:-4px; width:2px; height:16px; background:#ffd166; }
  .dash-barra-leg { font-size:.7rem; opacity:.75; margin-top:.35rem; }
  .dash-kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:.75rem; margin-bottom:1rem; }
  .dash-kpi { background:var(--white); border:1px solid var(--gray-light); border-radius:12px; padding:.9rem 1rem; }
  .dash-kpi .k { font-size:.68rem; font-weight:700; text-transform:uppercase; letter-spacing:.07em; color:var(--text-muted); }
  .dash-kpi .v { font-size:1.6rem; font-weight:800; color:var(--text); margin-top:.25rem; font-variant-numeric:tabular-nums; }
  .dash-kpi .s { font-size:.72rem; color:var(--text-muted); margin-top:.1rem; }
  .dash-treinador { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:.5rem; }
  .dash-treinador li { background:var(--dash-claro); border-radius:10px; padding:.65rem .85rem; font-size:.88rem; color:var(--text); line-height:1.45; }
  .dash-treinador li[class^="t-"] { display:flex; gap:.6rem; align-items:flex-start; border-left:4px solid var(--dash-cor); }
  .dash-treinador li .ic { font-size:1.05rem; line-height:1.3; flex-shrink:0; }
  .dash-treinador li.t-celebrar { background:#e8f8ef; border-left-color:#1f9d55; }
  .dash-treinador li.t-desafio { background:var(--dash-claro); border-left-color:var(--dash-forte); }
  .dash-treinador li.t-alerta { background:#fff4e0; border-left-color:#d97706; }
  .dash-treinador li.t-ritmo { background:#eef2fb; border-left-color:#4f6fb5; }
  .dash-treinador li.t-dica { background:var(--off-white); border-left-color:var(--gray-mid, #b8c4c6); color:var(--text-muted); font-size:.84rem; }
  /* Duas caixas separadas (2026-11-22, pedido do Ricardo). */
  .dash-hero-duplo { grid-template-columns:1fr 1fr; gap:1rem; padding:0; background:none; align-items:stretch; }
  .dash-metade { display:grid; grid-template-columns:auto 1fr; gap:1.25rem; align-items:center; align-content:center; padding:1.3rem 1.5rem; background:var(--dash-forte); border-radius:16px; }
  .dash-metade .dash-conq { grid-column:1 / -1; margin-top:0; }
  .dash-metade-num .dash-hero-num { font-size:3rem; }
  .dash-conq { display:flex; flex-wrap:wrap; gap:.4rem; margin-top:.8rem; }
  .dash-conq span { background:rgba(255,255,255,.18); border:1px solid rgba(255,255,255,.3); border-radius:999px; padding:.22rem .65rem; font-size:.74rem; font-weight:700; white-space:nowrap; }
  .dash-grid2 { display:grid; grid-template-columns:1fr 1.3fr; gap:1rem; margin-bottom:1rem; }
  /* Renovações RCPP (2026-12-08). */
  .dash-secao-tit { display:flex; flex-wrap:wrap; align-items:baseline; gap:.3rem .6rem; margin:1.6rem 0 .8rem; padding-top:1.2rem; border-top:1px solid var(--gray-light); }
  .dash-secao-tit h3 { margin:0; font-size:1.15rem; font-weight:800; color:var(--text); }
  .dash-secao-tit span { font-size:.78rem; color:var(--text-muted); }
  .dash-kpi.alerta { border-color:#f3c27a; background:#fff8ec; }
  .dash-motivos { list-style:none; margin:.2rem 0 0; padding:0; display:flex; flex-direction:column; gap:.35rem; font-size:.85rem; }
  .dash-motivos li { display:grid; grid-template-columns:9.5rem 1fr 2rem; gap:.5rem; align-items:center; }
  .dash-motivos li i { display:block; height:8px; border-radius:4px; background:#d97706; }
  .dash-motivos li b { text-align:right; font-variant-numeric:tabular-nums; }
  .dash-tabs { display:flex; gap:.35rem; }
  .dash-tabs button { border:1px solid var(--gray-light); background:var(--white); color:var(--text-muted); border-radius:8px; padding:.3rem .7rem; font-family:'Outfit',sans-serif; font-size:.75rem; font-weight:600; cursor:pointer; }
  .dash-tabs button.on { background:var(--dash-forte); border-color:var(--dash-forte); color:#fff; }
  .dash-rank td, .dash-rank th { white-space:nowrap; }
  .dash-rank tr.eu td { background:#fff7d6 !important; font-weight:700; }
  .dash-rank tr.fora td { color:var(--text-muted); }
  .dash-rank .num { text-align:right; font-variant-numeric:tabular-nums; }
  .dash-nota { font-size:.75rem; color:var(--text-muted); margin-top:.6rem; line-height:1.5; }
  #dash-assist .panel-title .dot { background:var(--dash-cor); }
  .dash-sub { font-size:.68rem; color:var(--text-muted); font-weight:400; white-space:nowrap; }
  .dash-attach { display:flex; align-items:center; justify-content:flex-end; gap:.5rem; }
  .dash-attach span { min-width:3.2rem; text-align:right; }
  .dash-mini { width:70px; height:6px; background:var(--gray-light); border-radius:3px; overflow:hidden; }
  .dash-mini i { display:block; height:100%; background:var(--dash-cor); border-radius:3px; }
  .dash-rank tr.eu .dash-mini i { background:#d97706; }
  .dash-rank tr.dash-loja-hdr td { background:var(--dash-claro) !important; color:var(--dash-texto); font-weight:800; font-size:.78rem; text-transform:uppercase; letter-spacing:.05em; }
  .dash-lojas-clic tr[data-loja] { cursor:pointer; }
  .dash-hist-svg text { font-family:'Outfit',sans-serif; }
  .dash-hist-svg .ax { font-size:11px; fill:var(--text-muted); font-variant-numeric:tabular-nums; }
  .dash-hist-svg .ti { font-size:12.5px; font-weight:700; fill:var(--text); }
  .dash-hist-svg .lg { font-size:11.5px; fill:var(--text-muted); }
  .dash-hist-svg .lb { font-size:12px; font-weight:700; fill:var(--text); }
  .dash-hist-svg .lb.mu { font-weight:500; fill:var(--text-muted); }
  .dash-tip { position:absolute; pointer-events:none; background:var(--white); border:1px solid var(--gray-light); border-radius:10px; box-shadow:0 6px 18px rgba(0,0,0,.08); padding:.55rem .7rem; font-size:.78rem; color:var(--text); line-height:1.55; white-space:nowrap; z-index:5; }
  .dash-tip i { display:inline-block; width:9px; height:9px; border-radius:2px; margin-right:.4rem; vertical-align:baseline; }
  .dash-tip i.trac { height:0; border-top:2px dashed #8a9a9c; border-radius:0; width:12px; vertical-align:middle; }
  @media(max-width:800px) {
    .dash-grid2 { grid-template-columns:1fr; }
    .dash-kpis { grid-template-columns:repeat(2,1fr); }
    .dash-hero { grid-template-columns:1fr; gap:.9rem; }
    .dash-hero-duplo { gap:.75rem; }
    .dash-metade { grid-template-columns:1fr; gap:.7rem; }
    .dash-hero-num { font-size:3rem; }
    .dash-rank .col-loja { display:none; }
    .dash-mini { display:none; }
  }`;
  document.head.appendChild(st);
}

function dashContentor() {
  const v = document.getElementById('view-dashboard');
  if (!v) return null;
  let c = document.getElementById('dash-assist');
  if (!c) {
    // Esconde o "Dashboard em desenvolvimento" (1.º filho) mas mantém os
    // elementos ocultos page-date/chart-bars de que o arranque precisa.
    const placeholder = v.firstElementChild;
    if (placeholder && placeholder.id !== 'page-date') placeholder.style.display = 'none';
    c = document.createElement('div');
    c.id = 'dash-assist';
    v.insertBefore(c, v.firstChild);
  }
  return c;
}

async function dashboardActivar(opcoes) {
  if (!dashTemAcesso()) return; // outros perfis continuam a ver o placeholder
  dashGarantirEstilos();
  const c = dashContentor();
  if (!c) return;
  if (opcoes && opcoes.forcado) DASH_ESTADO.forcado = true;
  c.innerHTML = '<div style="text-align:center;padding:3rem;color:var(--text-muted)">A carregar o teu mês…</div>';
  let r;
  try {
    r = await fetchComRetry(CAIXA_API_URL, { acao: 'dashboardAssistentes', username: SESSION.username, password: SESSION.password, mes: DASH_ESTADO.mes || undefined }, 2);
  } catch (e) { r = { ok: false, erro: 'Erro de ligação. Tenta outra vez.' }; }
  if (!r || !r.ok) {
    c.innerHTML = `<div class="panel" style="text-align:center;color:var(--danger)">${esc((r && r.erro) || 'Não foi possível carregar o dashboard.')}</div>${dashBotaoContinuarHtml()}`;
    return;
  }
  DASH_DADOS = r;
  if (!DASH_ESTADO.mes) DASH_ESTADO.mes = r.mes;
  dashRender();
}

function dashBotaoContinuarHtml() {
  return DASH_ESTADO.forcado ? '<div style="text-align:center;margin-top:1rem"><button class="dash-continuar" onclick="dashContinuar()">Continuar para a Assiduidade →</button></div>' : '';
}

function dashContinuar() {
  DASH_ESTADO.forcado = false;
  const btn = document.querySelector(`.nav-item[onclick*="'assiduidade'"]`);
  showView('assiduidade', btn);
}

function dashMudarMes(valor) { DASH_ESTADO.mes = valor || null; dashboardActivar(); }
function dashMudarAmbito(a) { DASH_ESTADO.ambito = a; dashRender(); }
function dashMudarOrdem(o) { DASH_ESTADO.ordem = o; dashRender(); }
function dashMudarVerComo(u) { DASH_ESTADO.verComo = u; DASH_ESTADO.histLoja = ''; dashRender(); }

function dashRender() {
  const r = DASH_DADOS, c = dashContentor();
  if (!r || !c) return;
  const gestor = r.perfil === 'master' || r.perfil === 'coordenador';
  let alvo = r.eu || null;
  if (gestor && DASH_ESTADO.verComo) alvo = (r.detalhe || []).find(a => a.username === DASH_ESTADO.verComo) || null;
  const mesesOpc = dashOpcoesMes(r);

  const topo = `
  <div class="dash-topo">
    <div>
      <div class="page-title">${alvo ? (alvo === r.eu ? 'O meu mês' : esc(alvo.nome)) : 'Atividade das lojas'}</div>
      <div class="page-subtitle">${esc(r.mesNome)} · dados de vendas até ${dashDataCurta(r.ultimoDiaComDados)}${r.diasFalta ? ` · faltam ${r.diasFalta} dia${r.diasFalta === 1 ? '' : 's'}` : ''}</div>
    </div>
    <div class="dash-controles">
      ${gestor ? `<select class="form-input" onchange="dashMudarVerComo(this.value)"><option value="">Grupo (todos)</option>${(r.detalhe || []).slice().sort((x, y) => String(x.nome || '').localeCompare(String(y.nome || ''), 'pt', { sensitivity: 'base' })).map(a => `<option value="${esc(a.username)}"${a.username === DASH_ESTADO.verComo ? ' selected' : ''}>${esc(a.nome)}</option>`).join('')}</select>` : ''}
      <select class="form-input" onchange="dashMudarMes(this.value)">${mesesOpc}</select>
      ${DASH_ESTADO.forcado ? '<button class="dash-continuar" onclick="dashContinuar()">Continuar →</button>' : ''}
    </div>
  </div>`;

  const hero = alvo ? dashHeroPessoa(r, alvo) : dashHeroGrupo(r);
  const kpis = alvo ? dashKpis(r, alvo) : '';
  const treinador = alvo && alvo.treinadorV2 && alvo.treinadorV2.length
    ? dashTreinadorHtml(alvo, alvo === r.eu)
    : alvo && alvo.treinador && alvo.treinador.length
    ? `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>O que fazer a seguir</div></div><ul class="dash-treinador">${alvo.treinador.map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>`
    : (alvo ? `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>Como ler</div></div><div class="dash-nota" style="margin:0">Attach rate = acessórios vendidos ÷ equipamentos vendidos (telemóveis e hotspots), tal como a Vodafone o mede. Pode passar de 100%.</div></div>` : '');

  const ranking = dashRankingHtml(r, alvo);
  const esquerda = treinador || (gestor && !alvo ? dashPorLojaHtml(r) : '');
  const porAssociar = (r.porAssociar && r.porAssociar.length ? dashPorAssociarHtml(r.porAssociar) : '') +
    (r.foraDoPainel && r.foraDoPainel.length ? dashForaDoPainelHtml(r.foraDoPainel) : '');

  c.innerHTML = topo + hero + kpis +
    `<div class="dash-grid2">${esquerda || '<div></div>'}${ranking}</div>` + dashHistHtml(r) + dashRcppHtml(r, alvo) +
    porAssociar + (r.conferencia ? dashConferenciaHtml(r.conferencia) : '') +
    `<div class="dash-nota">Fonte: Faturação GSV do Controlo de Caixa (chega no dia seguinte à venda). Attach = acessórios ÷ equipamentos, em unidades, como a Vodafone o mede (pode passar de 100%). Acessórios = capas, carga e áudio; devoluções descontam. Não inclui cartões, serviços nem TV. Entram no ranking a partir de ${r.minEquipamentosRanking} equipamentos no mês.</div>` +
    dashBotaoContinuarHtml();
  dashHistDesenhar();
}

// ── Renovações RCPP (2026-12-08) ──────────────────────────────────────────
// Secção própria, por baixo do attach/equipamentos: taxa de renovação e
// renovações fechadas (com posição no grupo), carteira em dia (só no mês
// corrente), perdas por motivo, treinador e ranking. Sem comissões.
const DASH_RCPP_LOJAS = { L8A: '8ª Avenida', LOV: 'Ovar', LOA: 'Oliv. Azeméis', LLI: 'Av. Liberdade', LAR: 'Arouca' };
function dashRcppLoja(c) { return DASH_RCPP_LOJAS[c] || c || '—'; }
function dashRcppHtml(r, alvo) {
  const x = r.rcpp;
  if (!x) return '';
  const tit = `<div class="dash-secao-tit"><h3>🔄 Renovações (RCPP)</h3><span>${esc(r.mesNome)} · cada cliente conta no mês em que fecha, se perde ou passa à coordenação</span></div>`;
  if (x.erro) return tit + `<div class="dash-nota">${esc(x.erro)}</div>`;
  let p = null;
  if (alvo) p = alvo === r.eu ? x.eu : ((x.detalhe || {})[alvo.username] || { username: alvo.username, nome: alvo.nome, fechadas: 0, terminados: 0, taxa: null, perdidos: 0, entregues: 0, expirados: 0, motivos: {}, carteira: x.corrente ? { abertos: 0, porContactarJanela: 0, emAtraso: 0, winback: 0 } : null, treinador: [] });
  const g = x.grupo || {};
  const d = p || g;

  const posT = p ? (p.posTaxa ? `<b>${p.posTaxa}.º</b><span>de ${x.totalTaxa} no grupo</span>` : `<b>—</b><span>entra com ${x.minTaxaRanking} clientes</span>`) : `<b>${x.totalTaxa}</b><span>no ranking</span>`;
  const posV = p ? (p.posVolume ? `<b>${p.posVolume}.º</b><span>de ${x.totalVolume} no grupo</span>` : `<b>—</b><span>sem renovações</span>`) : `<b>${x.totalVolume}</b><span>com renovações</span>`;
  const larg = Math.max(0, Math.min(100, Number(d.taxa) || 0));
  const marca = p && g.taxa !== null && g.taxa !== undefined ? `<em style="left:${Math.min(100, g.taxa)}%"></em>` : '';
  const hero = `<div class="dash-hero dash-hero-duplo">
    <div class="dash-metade">
      <div class="dash-metade-num"><div class="dash-hero-lbl">Taxa de renovação${p ? '' : ' do grupo'}</div><div class="dash-hero-num">${dashPct(d.taxa)}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${d.fechadas || 0} renovados em ${d.terminados || 0} clientes</div></div>
      <div class="dash-metade-pos"><div class="dash-hero-pos"><div>${posT}</div></div>
        <div class="dash-barra"><i style="width:${larg}%"></i>${marca}</div>
        <div class="dash-barra-leg">${p ? `Média do grupo: ${dashPct(g.taxa)} (traço amarelo)` : 'Renovados ÷ clientes com desfecho no mês'}</div></div>
    </div>
    <div class="dash-metade">
      <div class="dash-metade-num"><div class="dash-hero-lbl">Renovações fechadas</div><div class="dash-hero-num">${d.fechadas || 0}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${d.fechadas ? `${dashPct(d.pctJanela)} dentro da janela` : 'nenhuma ainda'}</div></div>
      <div class="dash-metade-pos"><div class="dash-hero-pos"><div>${posV}</div></div></div>
    </div>
  </div>`;

  const c = d.carteira;
  const kpi = (k, v, s, alerta) => `<div class="dash-kpi${alerta ? ' alerta' : ''}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const carteira = c ? `<div class="dash-kpis">
    ${kpi('Por contactar', c.porContactarJanela, 'com a janela já aberta', c.porContactarJanela > 0)}
    ${kpi('Em atraso', c.emAtraso, 'abertos desde meses anteriores', c.emAtraso > 0)}
    ${kpi('Win back', c.winback, 'clientes perdidos a recontactar', false)}
    ${kpi('Em carteira', c.abertos, 'projetos abertos', false)}
  </div>` : '';

  const nomesM = x.motivosNomes || {};
  const mot = Object.entries(d.motivos || {}).sort((a, b) => b[1] - a[1]);
  const maxM = Math.max(1, ...mot.map(m => m[1]));
  const naoRen = `<div class="dash-nota" style="margin-top:0">${d.perdidos || 0} perdido${d.perdidos === 1 ? '' : 's'} · ${d.entregues || 0} entregue${d.entregues === 1 ? '' : 's'} à coordenação${d.expirados ? ` · ${d.expirados} expirado${d.expirados === 1 ? '' : 's'}` : ''}</div>`;
  const perdas = `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>Não renovados</div></div>${naoRen}
    ${mot.length ? `<ul class="dash-motivos">${mot.map(([k, v]) => `<li><span>${esc(nomesM[k] || k)}</span><i style="width:${Math.round((v / maxM) * 100)}%"></i><b>${v}</b></li>`).join('')}</ul>` : '<div class="dash-nota">Sem perdas registadas este mês.</div>'}</div>`;

  const trein = p && p.treinador && p.treinador.length
    ? `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>Renovações: o que fazer a seguir</div></div><ul class="dash-treinador">${p.treinador.map(m => `<li class="t-${esc(m.tipo)}"><span class="ic">${esc(m.icone)}</span><span>${esc(m.texto)}</span></li>`).join('')}</ul></div>`
    : '';

  const lista = x.ranking || [];
  const rank = `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>Ranking de renovações</div></div>
    ${lista.length ? `<table class="tbl dash-rank"><thead><tr><th>#</th><th>Nome</th><th class="col-loja">Loja</th><th class="num">Renov.</th><th class="num">Taxa</th><th class="num">Clientes</th></tr></thead><tbody>
    ${lista.map(a => `<tr class="${alvo && a.username === alvo.username ? 'eu' : ''}"><td>${a.posVolume ? a.posVolume + '.º' : '—'}</td><td>${esc(a.nome)}</td><td class="col-loja">${esc(dashRcppLoja(a.loja))}</td><td class="num"><b>${a.fechadas}</b></td><td class="num">${dashPct(a.taxa)}</td><td class="num">${a.terminados}</td></tr>`).join('')}
    </tbody></table>` : '<div class="dash-nota">Ainda sem renovações com desfecho este mês.</div>'}
    <div class="dash-nota">Ordenado por renovações fechadas. A taxa conta para o ranking a partir de ${x.minTaxaRanking} clientes no mês.</div></div>`;

  const esquerda = (trein || '') + perdas;
  return tit + hero + carteira + `<div class="dash-grid2"><div>${esquerda}</div>${rank}</div>` +
    `<div class="dash-nota">Taxa de renovação = clientes renovados ÷ clientes com desfecho no mês (renovado, perdido, entregue à coordenação ou expirado). Entregue à coordenação conta como não renovado. Cada renovação conta para quem fez o negócio.</div>`;
}

function dashOpcoesMes(r) {
  const opc = [];
  let [a, m] = r.hoje.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < 12; i++) {
    const v = `${a}-${String(m).padStart(2, '0')}`;
    if (v < '2026-10') break;
    const nome = new Date(Date.UTC(a, m - 1, 15)).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    opc.push(`<option value="${v}"${v === r.mes ? ' selected' : ''}>${nome}</option>`);
    m--; if (m === 0) { m = 12; a--; }
  }
  return opc.join('');
}

// Treinador personalizado (2026-11-22): mensagens com ícone e cor por tipo
// (celebrar / desafio / alerta / ritmo / dica), geradas no servidor.
function dashTreinadorHtml(a, proprio) {
  const titulo = proprio ? 'O teu treinador' : `Treinador de ${esc(String(a.nome || '').split(' ')[0])}`;
  return `<div class="panel"><div class="panel-header"><div class="panel-title"><div class="dot"></div>${titulo}</div></div>
    <ul class="dash-treinador">${a.treinadorV2.map(m => `<li class="t-${esc(m.tipo)}"><span class="ic">${esc(m.icone)}</span><span>${esc(m.texto)}</span></li>`).join('')}</ul>
    ${proprio ? '' : '<div class="dash-nota">É exatamente o que este assistente vê no seu painel.</div>'}</div>`;
}

// Cabeçalho dividido a meio (2026-11-22, pedido do Ricardo): à esquerda o
// attach (qualidade), à direita a quantidade (equipamentos), cada um com a
// sua posição no grupo e na loja, barra face ao grupo e conquistas.
const DASH_CONQ_VOLUME = new Set(['Mais volume', 'Mais volume na loja', 'Mais acessórios', 'Mais volume que o mês passado', 'Recorde de volume']);
function dashConquistasHtml(lista) {
  if (!lista || !lista.length) return '';
  return `<div class="dash-conq">${lista.map(c => `<span title="${esc(c.texto)}">${esc(c.icone)} ${esc(c.titulo)}</span>`).join('')}</div>`;
}
// Posição por volume (empates ficam no mesmo lugar), entre quem vendeu algo.
function dashPosVolume(pessoas, a) {
  const comVendas = pessoas.filter(x => (x.equipamentos || 0) > 0);
  if (!(a.equipamentos > 0)) return { pos: null, total: comVendas.length };
  return { pos: comVendas.filter(x => x.equipamentos > a.equipamentos).length + 1, total: comVendas.length };
}

function dashHeroPessoa(r, a) {
  const conq = a.conquistas || [];
  const conqAttach = conq.filter(c => !DASH_CONQ_VOLUME.has(c.titulo));
  const conqVolume = conq.filter(c => DASH_CONQ_VOLUME.has(c.titulo));
  const loja = dashLojaCurta(a.loja);

  // Attach
  const grupoRate = r.grupo && r.grupo.attachRate;
  const larg = Math.max(0, Math.min(100, Number(a.attachRate) || 0));
  const marca = grupoRate === null || grupoRate === undefined ? '' : `<em style="left:${Math.min(100, grupoRate)}%"></em>`;
  const posG = a.posicaoGrupo ? `<b>${a.posicaoGrupo}.º</b><span>de ${r.totalNoRanking} no grupo</span>` : `<b>—</b><span>fora do ranking</span>`;
  const posL = a.posicaoLoja ? `<b>${a.posicaoLoja}.º</b><span>de ${a.totalLoja} em ${esc(loja)}</span>` : `<b>—</b><span>${esc(loja)}</span>`;

  // Quantidade
  const todos = r.ranking || [];
  const vg = dashPosVolume(todos, a);
  const vl = dashPosVolume(todos.filter(x => x.loja && x.loja === a.loja), a);
  const comVendas = todos.filter(x => (x.equipamentos || 0) > 0);
  const media = comVendas.length ? Math.round(comVendas.reduce((t, x) => t + x.equipamentos, 0) / comVendas.length) : null;
  const maximo = Math.max(1, ...comVendas.map(x => x.equipamentos));
  const largV = Math.round(((a.equipamentos || 0) / maximo) * 100);
  const marcaV = media ? `<em style="left:${Math.round((media / maximo) * 100)}%"></em>` : '';
  const tel = dashTel(a);
  const detalhe = `${tel} telemóve${tel === 1 ? 'l' : 'is'}${a.hotspots ? ` + ${a.hotspots} hotspot${a.hotspots === 1 ? '' : 's'}` : ''}`;
  const posVG = vg.pos ? `<b>${vg.pos}.º</b><span>de ${vg.total} no grupo</span>` : `<b>—</b><span>sem vendas</span>`;
  const posVL = vl.pos ? `<b>${vl.pos}.º</b><span>de ${vl.total} em ${esc(loja)}</span>` : `<b>—</b><span>${esc(loja)}</span>`;

  return `<div class="dash-hero dash-hero-duplo">
    <div class="dash-metade">
      <div class="dash-metade-num">
        <div class="dash-hero-lbl">Attach rate</div>
        <div class="dash-hero-num">${dashPct(a.attachRate)}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${a.acessorios} acessórios em ${a.equipamentos} equipamentos</div>
      </div>
      <div class="dash-metade-pos">
        <div class="dash-hero-pos"><div>${posG}</div><div>${posL}</div></div>
        <div class="dash-barra"><i style="width:${larg}%"></i>${marca}</div>
        <div class="dash-barra-leg">Média do grupo: ${dashPct(grupoRate)} (traço amarelo)</div>
      </div>
      ${dashConquistasHtml(conqAttach)}
    </div>
    <div class="dash-metade">
      <div class="dash-metade-num">
        <div class="dash-hero-lbl">Equipamentos</div>
        <div class="dash-hero-num">${a.equipamentos || 0}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${detalhe}</div>
      </div>
      <div class="dash-metade-pos">
        <div class="dash-hero-pos"><div>${posVG}</div><div>${posVL}</div></div>
        <div class="dash-barra"><i style="width:${largV}%"></i>${marcaV}</div>
        <div class="dash-barra-leg">Média por assistente: ${media === null ? '—' : media} (traço amarelo) · melhor do grupo: ${maximo}</div>
      </div>
      ${dashConquistasHtml(conqVolume)}
    </div>
  </div>`;
}

function dashHeroGrupo(r) {
  const g = r.grupo || {};
  const comVendas = (r.ranking || []).filter(x => (x.equipamentos || 0) > 0);
  const media = comVendas.length ? Math.round((g.equipamentos || 0) / comVendas.length) : '—';
  return `<div class="dash-hero dash-hero-duplo">
    <div class="dash-metade">
      <div class="dash-metade-num"><div class="dash-hero-lbl">Attach rate do grupo</div><div class="dash-hero-num">${dashPct(g.attachRate)}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${g.acessorios || 0} acessórios em ${g.equipamentos || 0} equipamentos</div></div>
      <div class="dash-metade-pos"><div class="dash-hero-pos"><div><b>${r.totalNoRanking}</b><span>no ranking</span></div></div></div>
    </div>
    <div class="dash-metade">
      <div class="dash-metade-num"><div class="dash-hero-lbl">Equipamentos do grupo</div><div class="dash-hero-num">${g.equipamentos || 0}</div>
        <div class="dash-barra-leg" style="margin-top:.3rem">${g.acessorios || 0} acessórios</div></div>
      <div class="dash-metade-pos"><div class="dash-hero-pos"><div><b>${media}</b><span>por assistente</span></div><div><b>${comVendas.length}</b><span>com vendas</span></div></div></div>
    </div>
  </div>`;
}

function dashKpis(r, a) {
  const p = a.projecao;
  const proj = p ? `<div class="dash-kpi"><div class="k">Ao ritmo atual</div><div class="v">${p.equipamentos} / ${p.acessorios}</div><div class="s">equip. / acess. no fim do mês (projeção, não garantia)</div></div>`
    : `<div class="dash-kpi"><div class="k">Mês fechado</div><div class="v">${dashPct(a.attachRate)}</div><div class="s">resultado final</div></div>`;
  return `<div class="dash-kpis">
    <div class="dash-kpi"><div class="k">Equipamentos</div><div class="v">${a.equipamentos}</div><div class="s">${a.telemoveis} telemóve${a.telemoveis === 1 ? 'l' : 'is'}${a.hotspots ? ` + ${a.hotspots} hotspot${a.hotspots === 1 ? '' : 's'}` : ''}</div></div>
    <div class="dash-kpi"><div class="k">Acessórios</div><div class="v">${a.acessorios}</div><div class="s">capas, carga e áudio</div></div>
    <div class="dash-kpi"><div class="k">Valor em acessórios</div><div class="v" style="font-size:1.35rem">${dashEuro(a.valorAcessorios)}</div><div class="s">com IVA</div></div>
    ${proj}
  </div>`;
}

function dashBarraAttach(v) {
  const larg = Math.max(0, Math.min(100, Number(v) || 0));
  return `<div class="dash-mini"><i style="width:${larg}%"></i></div>`;
}

// Ordenação do ranking (2026-11-21, pedido do Ricardo): por attach rate
// (só quem tem a amostra mínima) ou por nº de telemóveis vendidos — para
// quem vende 3 telemóveis com 3 acessórios não ficar sempre à frente de
// quem vende 15.
// Servidor antigo (antes de 21/11) não envia `telemoveis` no ranking: usa
// os equipamentos, para nunca mostrar "undefined".
function dashTel(a) { return a.telemoveis !== undefined && a.telemoveis !== null ? a.telemoveis : (a.equipamentos || 0); }

function dashOrdenar(pessoas, ordem, minEquip) {
  const dentro = ordem === 'telemoveis'
    ? pessoas.filter(a => (a.equipamentos || 0) > 0).sort((x, y) => ((y.equipamentos || 0) - (x.equipamentos || 0)) || ((y.attachRate || 0) - (x.attachRate || 0)) || x.nome.localeCompare(y.nome, 'pt'))
    : pessoas.filter(a => a.equipamentos >= minEquip).sort((x, y) => ((y.attachRate || 0) - (x.attachRate || 0)) || (y.equipamentos - x.equipamentos) || x.nome.localeCompare(y.nome, 'pt'));
  const ids = new Set(dentro.map(a => a.username));
  return { dentro, fora: pessoas.filter(a => !ids.has(a.username)) };
}

function dashLinhaRanking(a, pos, alvo, mostrarLoja, ordem) {
  const eu = alvo && a.username === alvo.username;
  const fora = pos === null;
  const attach = `<td class="num"><div class="dash-attach">${dashBarraAttach(a.attachRate)}<span>${dashPct(a.attachRate)}</span></div></td>`;
  const meio = ordem === 'telemoveis'
    ? `<td class="num"><b>${a.equipamentos}</b>${a.hotspots ? `<div class="dash-sub">${dashTel(a)} telem. + ${a.hotspots} hotspot${a.hotspots === 1 ? '' : 's'}</div>` : ''}</td>${attach}<td class="num">${a.acessorios}</td>`
    : `${attach}<td class="num">${a.equipamentos}</td><td class="num">${a.acessorios}</td>`;
  return `<tr class="${eu ? 'eu' : ''}${fora ? ' fora' : ''}"><td>${fora ? '—' : pos + '.º'}</td><td>${esc(a.nome)}</td>${mostrarLoja ? `<td class="col-loja">${esc(dashLojaCurta(a.loja))}</td>` : ''}${meio}</tr>`;
}

function dashRankingHtml(r, alvo) {
  const gestor = r.perfil === 'master' || r.perfil === 'coordenador';
  const lojaAlvo = alvo ? alvo.loja : null;
  const lista = (r.ranking || []).slice();
  const ordem = DASH_ESTADO.ordem === 'telemoveis' ? 'telemoveis' : 'attach';
  const minEquip = r.minEquipamentosRanking || 3;
  let ambito = DASH_ESTADO.ambito || (gestor ? 'lojas' : 'loja');
  if (ambito === 'loja' && !lojaAlvo) ambito = gestor ? 'lojas' : 'grupo';
  if (ambito === 'lojas' && !gestor) ambito = 'grupo';

  const tabsDef = [['grupo', 'Grupo']];
  if (lojaAlvo) tabsDef.push(['loja', dashLojaCurta(lojaAlvo)]);
  if (gestor) tabsDef.push(['lojas', 'Por loja']);
  const tabsAmbito = tabsDef.length > 1 ? `<div class="dash-tabs">${tabsDef.map(([k, t]) => `<button class="${ambito === k ? 'on' : ''}" onclick="dashMudarAmbito('${k}')">${esc(t)}</button>`).join('')}</div>` : '';
  const tabsOrdem = `<div class="dash-tabs">${[['attach', 'Attach'], ['telemoveis', 'Telemóveis']].map(([k, t]) => `<button class="${ordem === k ? 'on' : ''}" onclick="dashMudarOrdem('${k}')">${t}</button>`).join('')}</div>`;
  const colsMeio = ordem === 'telemoveis'
    ? '<th class="num">Equip.</th><th class="num">Attach</th><th class="num">Acess.</th>'
    : '<th class="num">Attach</th><th class="num">Equip.</th><th class="num">Acess.</th>';
  const cab = mostrarLoja => `<thead><tr><th>#</th><th>Nome</th>${mostrarLoja ? '<th class="col-loja">Loja</th>' : ''}${colsMeio}</tr></thead>`;
  const linhas = (pessoas, mostrarLoja) => {
    const { dentro, fora } = dashOrdenar(pessoas, ordem, minEquip);
    return dentro.map((a, i) => dashLinhaRanking(a, i + 1, alvo, mostrarLoja, ordem)).join('') +
      fora.map(a => dashLinhaRanking(a, null, alvo, mostrarLoja, ordem)).join('');
  };

  let corpo;
  if (ambito === 'lojas') {
    // Uma secção por loja (por volume), cada uma com os seus assistentes.
    const lojas = dashResumoLojas(lista).map(l => ({ ...l, pessoas: lista.filter(a => (a.loja || '—') === l.loja) }));
    corpo = `<table class="tbl dash-rank">${cab(false)}<tbody>${lojas.map(l => {
      const semVendas = l.loja === '—';
      const nomeLoja = semVendas ? 'Sem vendas este mês' : dashLojaCurta(l.loja);
      const resumo = semVendas ? '' : (ordem === 'telemoveis' ? `${l.equipamentos} equip. · ${dashPct(l.rate)}` : dashPct(l.rate));
      return `<tr class="dash-loja-hdr"><td colspan="2">${esc(nomeLoja)}</td><td colspan="3" class="num">${resumo}</td></tr>` + linhas(l.pessoas, false);
    }).join('')}</tbody></table>`;
  } else {
    const porLoja = ambito === 'loja';
    const sel = porLoja ? lista.filter(a => a.loja === lojaAlvo) : lista;
    corpo = `<table class="tbl dash-rank">${cab(!porLoja)}<tbody>${linhas(sel, !porLoja)}</tbody></table>`;
  }
  const nota = ordem === 'telemoveis'
    ? 'Ordenado pelo número de equipamentos vendidos no mês (telemóveis + hotspots, os mesmos que contam no attach rate).'
    : `Ordenado pelo attach rate. Entra no ranking quem tiver pelo menos ${minEquip} equipamentos no mês.`;
  return `<div class="panel" style="overflow-x:auto">
    <div class="panel-header" style="flex-wrap:wrap;gap:.5rem"><div class="panel-title"><div class="dot"></div>Ranking</div><div style="display:flex;gap:.5rem;flex-wrap:wrap">${tabsOrdem}${tabsAmbito}</div></div>
    ${corpo}
    <div class="dash-nota">${nota}</div>
  </div>`;
}

// Coordenador/Master, vista do grupo: attach rate por loja (soma dos
// assistentes cuja loja principal é essa).
// Totais por loja (loja principal de cada assistente), ordenados por volume.
function dashResumoLojas(lista) {
  const lojas = {};
  lista.forEach(a => {
    const k = a.loja || '—';
    const l = lojas[k] = lojas[k] || { equipamentos: 0, telemoveis: 0, acessorios: 0, vendas: 0, comAcessorio: 0, pessoas: 0 };
    l.equipamentos += a.equipamentos || 0; l.telemoveis += dashTel(a); l.acessorios += a.acessorios || 0;
    l.vendas += a.vendas || 0; l.comAcessorio += a.vendasComAcessorio || 0; l.pessoas++;
  });
  return Object.entries(lojas)
    .map(([loja, l]) => ({ loja, ...l,
      rate: l.equipamentos > 0 ? Math.round((l.acessorios / l.equipamentos) * 1000) / 10 : null,
      rateVendas: l.vendas > 0 ? Math.round((l.comAcessorio / l.vendas) * 1000) / 10 : null }))
    .sort((a, b) => b.equipamentos - a.equipamentos);
}

function dashPorLojaHtml(r) {
  const linhas = dashResumoLojas(r.ranking || []).filter(l => l.loja !== '—');
  if (!linhas.length) return '';
  return `<div class="panel" style="overflow-x:auto">
    <div class="panel-header"><div class="panel-title"><div class="dot"></div>Por loja · por volume</div></div>
    <table class="tbl dash-rank"><thead><tr><th>Loja</th><th class="num">Equip.</th><th class="num">Attach</th><th class="num">Acess.</th><th class="num">Assist.</th></tr></thead>
    <tbody>${linhas.map(l => `<tr><td>${esc(dashLojaCurta(l.loja))}</td><td class="num">${l.equipamentos}</td><td class="num"><div class="dash-attach">${dashBarraAttach(l.rate)}<span>${dashPct(l.rate)}</span></div></td><td class="num">${l.acessorios}</td><td class="num">${l.pessoas}</td></tr>`).join('')}</tbody></table>
    <div class="dash-nota">Ordenadas por número de equipamentos, não por attach: uma loja pequena com poucas vendas não é comparável com uma de cinco assistentes.</div>
  </div>`;
}

// Conferência das contagens (só Master): quantas linhas há no ficheiro e
// porque é que algumas não entram — para bater com outras folhas.
function dashConferenciaHtml(conf) {
  const linha = (nome, c) => c ? `<tr><td>${nome}</td><td class="num">${c.linhas}</td><td class="num">${c.aZero ? '−' + c.aZero : 0}</td><td class="num">${c.devolucoes ? '−' + (2 * c.devolucoes) + ' (' + c.devolucoes + ')' : 0}</td><td class="num">${c.semColaborador ? '−' + c.semColaborador : 0}</td><td class="num">${c.foraDoPainel ? '−' + c.foraDoPainel : 0}</td><td class="num"><b>${c.contadas}</b></td></tr>` : '';
  return `<div class="panel" style="margin-bottom:1rem;overflow-x:auto">
    <div class="panel-header"><div class="panel-title"><div class="dot" style="background:var(--gray-mid)"></div>Conferência das contagens (unidades)</div></div>
    <table class="tbl"><thead><tr><th></th><th class="num">Linhas no ficheiro</th><th class="num">A 0 €</th><th class="num">Devoluções</th><th class="num">Sem colaborador</th><th class="num">Fora do ranking</th><th class="num">Contadas</th></tr></thead>
    <tbody>${linha('Equipamentos', conf.equipamentos)}${linha('Acessórios', conf.acessorios)}</tbody></table>
    <div class="dash-nota">Uma devolução é uma linha no ficheiro, mas desconta uma unidade — por isso vale −2 em relação a uma contagem simples de linhas. "A 0 €" são ofertas (documento a 0 €). Só o Master vê este quadro.</div>
  </div>`;
}

// Vendas que ficaram atribuídas a quem não está no painel (coordenador,
// Master, utilizador inactivo...). Só o Master vê — serve para perceber
// quando um assistente aparece com menos vendas do que devia.
function dashForaDoPainelHtml(lista) {
  return `<div class="panel" style="margin-bottom:1rem;overflow-x:auto">
    <div class="panel-header"><div class="panel-title"><div class="dot" style="background:var(--warning)"></div>Vendas atribuídas a quem não está no ranking</div><span class="panel-badge">${lista.length}</span></div>
    <div class="dash-nota" style="margin:0 0 .6rem 0">Se alguma destas pessoas é na verdade um assistente (ou o nome é de um utilizador antigo), corrige o perfil ou o nome alternativo no Portal / Controlo de Caixa → 👤 Colaboradores.</div>
    <table class="tbl"><thead><tr><th>Nome</th><th>Utilizador</th><th>Perfil</th><th class="num">Equip.</th><th class="num">Acess.</th></tr></thead>
    <tbody>${lista.map(p => `<tr><td>${esc(p.nome)}${p.ativo ? '' : ' <span style="color:var(--danger);font-size:.72rem;font-weight:700">inactivo</span>'}</td><td>${esc(p.username)}</td><td>${esc(p.role || '—')}</td><td class="num">${p.equipamentos}</td><td class="num">${p.acessorios}</td></tr>`).join('')}</tbody></table>
  </div>`;
}

function dashPorAssociarHtml(linhas) {
  return `<div class="panel" style="margin-bottom:1rem;overflow-x:auto">
    <div class="panel-header"><div class="panel-title"><div class="dot" style="background:var(--warning)"></div>Linhas sem colaborador associado</div><span class="panel-badge">${linhas.length}</span></div>
    <div class="dash-nota" style="margin:0 0 .6rem 0">Não contam para ninguém. Associa o código do vendedor em Controlo de Caixa → 👤 Colaboradores. Só o Master vê esta lista.</div>
    <table class="tbl"><thead><tr><th>Dia</th><th>Loja</th><th>Vendedor no ficheiro</th><th>Documento</th><th>Produto</th></tr></thead>
    <tbody>${linhas.slice(0, 50).map(l => `<tr><td>${dashDataCurta(l.dia)}</td><td>${esc(dashLojaCurta(l.loja))}</td><td>${esc(l.colaborador)}</td><td>${esc(l.nDocumento)}</td><td>${esc(l.descricaoSAP)}</td></tr>`).join('')}</tbody></table>
  </div>`;
}

// ── Gráfico dos últimos 12 meses (2026-11-21, pedido do Ricardo) ─────────
// Dois gráficos empilhados com o mesmo eixo dos meses (nunca dois eixos y):
// em cima o attach rate (linha da pessoa/loja vs. tracejado cinzento do
// grupo); em baixo equipamentos e acessórios em unidades (barras lado a
// lado). Cores validadas (daltonismo/contraste): turquesa #0098a6 e âmbar
// #d97706. Tooltip ao passar/tocar em cada mês; "Ver tabela" como
// alternativa acessível. Só unidades e attach — nunca comissões.
const DASH_COR_A = '#0098a6', DASH_COR_B = '#d97706', DASH_COR_REF = '#8a9a9c';
const DASH_MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function dashMesCurto(m, comAno) { const [a, mm] = m.split('-').map(Number); return DASH_MESES_CURTOS[mm - 1] + (comAno ? ' ' + String(a).slice(2) : ''); }
function dashMudarHistLoja(l) { DASH_ESTADO.histLoja = l; dashHistDesenhar(); }
function dashHistTabela() { DASH_ESTADO.histTabela = !DASH_ESTADO.histTabela; dashHistDesenhar(); }

// Série a mostrar: { nome, ref (grupo para comparar ou null), pontos[] }.
function dashHistSerie() {
  const r = DASH_DADOS;
  const h = (r && r.historico) || [];
  const gestor = r.perfil === 'master' || r.perfil === 'coordenador';
  const grupo = m => (m.semDados ? null : m.grupo);
  let nome, val;
  if (gestor && DASH_ESTADO.verComo) {
    const a = (r.detalhe || []).find(x => x.username === DASH_ESTADO.verComo);
    nome = a ? a.nome.split(' ')[0] : 'Assistente';
    val = m => (m.pessoas && m.pessoas[DASH_ESTADO.verComo]) || null;
  } else if (!gestor) {
    nome = 'Tu'; val = m => m.eu || null;
  } else if (DASH_ESTADO.histLoja) {
    nome = dashLojaCurta(DASH_ESTADO.histLoja);
    val = m => (m.lojas && m.lojas[DASH_ESTADO.histLoja]) || null;
  } else {
    return { nome: 'Grupo', ref: false, pontos: h.map(m => ({ mes: m.mes, semDados: !!m.semDados, v: grupo(m), g: null })) };
  }
  return { nome, ref: true, pontos: h.map(m => ({ mes: m.mes, semDados: !!m.semDados, v: m.semDados ? null : val(m), g: grupo(m) })) };
}

function dashHistHtml(r) {
  if (!r.historico || !r.historico.length) return '';
  const gestor = r.perfil === 'master' || r.perfil === 'coordenador';
  let selLoja = '';
  if (gestor && !DASH_ESTADO.verComo) {
    const lojas = new Set();
    r.historico.forEach(m => Object.keys(m.lojas || {}).forEach(l => lojas.add(l)));
    selLoja = `<select class="form-input" style="width:auto;padding:.3rem .6rem;font-size:.78rem" onchange="dashMudarHistLoja(this.value)"><option value="">Grupo</option>${[...lojas].sort().map(l => `<option value="${esc(l)}"${l === DASH_ESTADO.histLoja ? ' selected' : ''}>${esc(dashLojaCurta(l))}</option>`).join('')}</select>`;
  }
  return `<div class="panel" style="margin-bottom:1rem">
    <div class="panel-header" style="flex-wrap:wrap;gap:.5rem"><div class="panel-title"><div class="dot"></div>Últimos 12 meses</div>
      <div style="display:flex;gap:.5rem;align-items:center">${selLoja}<div class="dash-tabs"><button id="dash-hist-btn" onclick="dashHistTabela()">Ver tabela</button></div></div></div>
    <div id="dash-hist" style="position:relative"></div>
  </div>`;
}

function dashNiceMax(v, passo) { return Math.max(passo, Math.ceil((v || 0) / passo) * passo); }

function dashHistDesenhar() {
  const alvo = document.getElementById('dash-hist');
  if (!alvo || !DASH_DADOS) return;
  const s = dashHistSerie();
  const btn = document.getElementById('dash-hist-btn');
  if (btn) { btn.textContent = DASH_ESTADO.histTabela ? 'Ver gráfico' : 'Ver tabela'; btn.className = DASH_ESTADO.histTabela ? 'on' : ''; }
  const comDados = s.pontos.filter(p => !p.semDados);
  const primeiro = comDados.length ? comDados[0].mes : null;
  const notaInicio = s.pontos.some(p => p.semDados) && primeiro
    ? `<div class="dash-nota" style="margin-top:.2rem">Os dados começam em ${dashMesCurto(primeiro, true).replace(' ', ' de 20')} (arranque do Controlo de Caixa); os meses anteriores ficam vazios e vão enchendo com o tempo.</div>` : '';

  if (DASH_ESTADO.histTabela) {
    const linhas = s.pontos.filter(p => !p.semDados).reverse().map(p => {
      const v = p.v || {};
      return `<tr><td>${dashMesCurto(p.mes, true)}</td><td class="num">${dashPct(v.attachRate)}</td>${s.ref ? `<td class="num">${dashPct(p.g && p.g.attachRate)}</td>` : ''}<td class="num">${v.equipamentos ?? 0}</td><td class="num">${v.acessorios ?? 0}</td></tr>`;
    }).join('');
    alvo.innerHTML = `<div style="overflow-x:auto"><table class="tbl dash-rank"><thead><tr><th>Mês</th><th class="num">Attach ${esc(s.nome)}</th>${s.ref ? '<th class="num">Attach grupo</th>' : ''}<th class="num">Equip.</th><th class="num">Acess.</th></tr></thead><tbody>${linhas}</tbody></table></div>` + notaInicio;
    return;
  }

  const W = Math.max(300, alvo.clientWidth || 700);
  const estreito = W < 520;
  const M = { l: 40, r: estreito ? 12 : 92, t: 34 };
  const H1 = 150, GAP = 58, H2 = 120, B = 22;
  const pw = W - M.l - M.r;
  const n = s.pontos.length, bw = pw / n;
  const x = i => M.l + bw * (i + 0.5);
  const rates = [];
  s.pontos.forEach(p => { if (p.v && p.v.attachRate !== null && p.v.attachRate !== undefined) rates.push(p.v.attachRate); if (p.g && p.g.attachRate !== null && p.g.attachRate !== undefined) rates.push(p.g.attachRate); });
  const yMax1 = dashNiceMax(Math.max(100, ...rates), 25);
  const y1 = v => M.t + H1 - (v / yMax1) * H1;
  const top2 = M.t + H1 + GAP;
  const vols = []; s.pontos.forEach(p => { if (p.v) vols.push(p.v.equipamentos || 0, p.v.acessorios || 0); });
  const passo2 = Math.max(...vols, 0) > 50 ? 25 : (Math.max(...vols, 0) > 20 ? 10 : 5);
  const yMax2 = dashNiceMax(Math.max(...vols, 0), passo2);
  const y2 = v => top2 + H2 - (v / yMax2) * H2;
  const Htot = top2 + H2 + B;
  const fmt = v => String(v).replace('.', ',');
  const t = (xx, yy, txt, extra) => `<text x="${xx}" y="${yy}" ${extra || ''}>${txt}</text>`;
  let g = '';

  // Grelhas e eixos (recessivos).
  const passo1 = yMax1 > 150 ? 50 : 25;
  for (let v = 0; v <= yMax1; v += passo1) g += `<line x1="${M.l}" x2="${M.l + pw}" y1="${y1(v)}" y2="${y1(v)}" stroke="#e4ecee" stroke-width="1"/>` + t(M.l - 6, y1(v) + 3.5, fmt(v) + '%', 'text-anchor="end" class="ax"');
  if (yMax1 > 100) g += `<line x1="${M.l}" x2="${M.l + pw}" y1="${y1(100)}" y2="${y1(100)}" stroke="#c9d6d8" stroke-width="1" stroke-dasharray="2 3"/>`;
  for (let v = 0; v <= yMax2; v += passo2) g += `<line x1="${M.l}" x2="${M.l + pw}" y1="${y2(v)}" y2="${y2(v)}" stroke="#e4ecee" stroke-width="1"/>` + t(M.l - 6, y2(v) + 3.5, v, 'text-anchor="end" class="ax"');
  // Meses.
  s.pontos.forEach((p, i) => {
    const mostra = !estreito || i % 2 === (n - 1) % 2;
    if (mostra) g += t(x(i), Htot - 6, dashMesCurto(p.mes, i === 0 || p.mes.endsWith('-01')), `text-anchor="middle" class="ax"${p.semDados ? ' style="opacity:.55"' : ''}`);
  });

  // Barras: equipamentos e acessórios lado a lado, 2px de folga, ponta arredondada.
  const bLarg = Math.min(18, (bw - 10) / 2);
  const barra = (cx, v, cor) => {
    if (!v || v <= 0) return '';
    const hh = Math.max(2, y2(0) - y2(v)), r = Math.min(4, bLarg / 2, hh);
    const x0 = cx, y0 = y2(0) - hh;
    return `<path d="M${x0},${y2(0)} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bLarg - r} Q${x0 + bLarg},${y0} ${x0 + bLarg},${y0 + r} V${y2(0)} Z" fill="${cor}"/>`;
  };
  s.pontos.forEach((p, i) => {
    if (!p.v) return;
    g += barra(x(i) - bLarg - 1, p.v.equipamentos, DASH_COR_A) + barra(x(i) + 1, p.v.acessorios, DASH_COR_B);
  });

  // Linhas do attach (quebram nos meses sem dados).
  const linha = (get, cor, tracejado) => {
    let d = '', pts = '';
    s.pontos.forEach((p, i) => {
      const v = get(p);
      if (v === null || v === undefined) { d += ' '; return; }
      d += (d.endsWith(' ') || !d ? 'M' : 'L') + x(i) + ',' + y1(v);
      pts += `<circle cx="${x(i)}" cy="${y1(v)}" r="${tracejado ? 3 : 4}" fill="${tracejado ? '#fff' : cor}" stroke="${tracejado ? cor : '#fff'}" stroke-width="2"/>`;
    });
    return `<path d="${d.trim()}" fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${tracejado ? ' stroke-dasharray="5 4"' : ''}/>` + pts;
  };
  const getV = p => (p.v ? p.v.attachRate : null), getG = p => (p.g ? p.g.attachRate : null);
  if (s.ref) g += linha(getG, DASH_COR_REF, true);
  g += linha(getV, DASH_COR_A, false);

  // Rótulos directos no último mês com dados (largura grande) — só nome e valor final.
  const ultimoIdx = (get) => { for (let i = n - 1; i >= 0; i--) { const v = get(s.pontos[i]); if (v !== null && v !== undefined) return i; } return -1; };
  if (!estreito) {
    const iv = ultimoIdx(getV), ig = s.ref ? ultimoIdx(getG) : -1;
    let yv = iv >= 0 ? y1(getV(s.pontos[iv])) : null, yg = ig >= 0 ? y1(getG(s.pontos[ig])) : null;
    if (yv !== null && yg !== null && Math.abs(yv - yg) < 14) { if (yv <= yg) { yv -= 7; yg += 7; } else { yv += 7; yg -= 7; } }
    if (yv !== null) g += t(M.l + pw + 8, yv + 4, `${esc(s.nome)} ${fmt(getV(s.pontos[iv]))}%`, 'class="lb"');
    if (yg !== null) g += t(M.l + pw + 8, yg + 4, `Grupo ${fmt(getG(s.pontos[ig]))}%`, 'class="lb mu"');
  }
  // Títulos e legendas dos dois gráficos (dentro do SVG, alinhados à esquerda).
  const cabecalho = (yy, titulo, itens) => {
    let out = t(M.l - 34, yy, esc(titulo), 'class="ti"'), xx = M.l - 34 + titulo.length * 7.4 + 16;
    if (estreito) { yy += 16; xx = M.l - 34; }
    itens.forEach(([nome, cor, trac]) => {
      out += trac ? `<line x1="${xx}" x2="${xx + 16}" y1="${yy - 4}" y2="${yy - 4}" stroke="${cor}" stroke-width="2" stroke-dasharray="5 3"/>`
                  : `<rect x="${xx}" y="${yy - 9}" width="10" height="10" rx="2" fill="${cor}"/>`;
      out += t(xx + (trac ? 21 : 14), yy, esc(nome), 'class="lg"');
      xx += (trac ? 21 : 14) + nome.length * 6.4 + 14;
    });
    return out;
  };
  g += cabecalho(estreito ? 4 : 14, 'Attach rate', [[s.nome, DASH_COR_A]].concat(s.ref ? [['Grupo', DASH_COR_REF, true]] : []));
  g += cabecalho(top2 - (estreito ? 34 : 20), 'Equipamentos e acessórios', [['Equipamentos', DASH_COR_A], ['Acessórios', DASH_COR_B]]);

  // Alvos de hover: uma coluna por mês, a toda a altura.
  let hits = '';
  s.pontos.forEach((p, i) => { hits += `<rect x="${M.l + bw * i}" y="0" width="${bw}" height="${Htot - B}" fill="transparent" data-i="${i}"/>`; });

  alvo.innerHTML = `
    <svg class="dash-hist-svg" width="${W}" height="${Htot}" viewBox="0 0 ${W} ${Htot}" role="img" aria-label="Attach rate, equipamentos e acessórios nos últimos 12 meses" style="display:block;overflow:visible">
      <line id="dash-hist-cruz" x1="0" x2="0" y1="${M.t}" y2="${top2 + H2}" stroke="#9fb3b6" stroke-width="1" style="display:none"/>
      ${g}${hits}
    </svg>
    <div id="dash-hist-tip" class="dash-tip" style="display:none"></div>` + notaInicio;

  const svg = alvo.querySelector('svg'), tip = alvo.querySelector('#dash-hist-tip'), cruz = alvo.querySelector('#dash-hist-cruz');
  const mostrar = i => {
    const p = s.pontos[i];
    cruz.setAttribute('x1', x(i)); cruz.setAttribute('x2', x(i)); cruz.style.display = '';
    const v = p.v || {};
    tip.innerHTML = p.semDados
      ? `<b>${dashMesCurto(p.mes, true)}</b><div>Sem dados (antes do arranque)</div>`
      : `<b>${dashMesCurto(p.mes, true)}</b>
         <div><i style="background:${DASH_COR_A}"></i>${esc(s.nome)}: <b>${dashPct(v.attachRate)}</b></div>
         ${s.ref ? `<div><i class="trac"></i>Grupo: ${dashPct(p.g && p.g.attachRate)}</div>` : ''}
         <div><i style="background:${DASH_COR_A}"></i>${v.equipamentos ?? 0} equipamentos</div>
         <div><i style="background:${DASH_COR_B}"></i>${v.acessorios ?? 0} acessórios</div>`;
    tip.style.display = '';
    const tw = tip.offsetWidth;
    let left = x(i) + 12; if (left + tw > W) left = x(i) - tw - 12;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = (M.t + 30) + 'px';
  };
  const esconder = () => { tip.style.display = 'none'; cruz.style.display = 'none'; };
  svg.querySelectorAll('rect[data-i]').forEach(rc => {
    rc.addEventListener('mouseenter', () => mostrar(Number(rc.dataset.i)));
    rc.addEventListener('click', () => mostrar(Number(rc.dataset.i)));
  });
  svg.addEventListener('mouseleave', esconder);
}

let DASH_HIST_RESIZE = null;
window.addEventListener('resize', () => { clearTimeout(DASH_HIST_RESIZE); DASH_HIST_RESIZE = setTimeout(() => { if (document.getElementById('dash-hist')) dashHistDesenhar(); }, 150); });
window.dashMudarHistLoja = dashMudarHistLoja;
window.dashHistTabela = dashHistTabela;

// Depois de uma entrada no ponto bem-sucedida: abre o dashboard se o
// assistente não o vê há 2 dias ou mais. Nunca bloqueia nem atrasa o registo.
async function dashAposEntrada() {
  if (!dashTemAcesso()) return;
  try {
    const r = await fetchComRetry(CAIXA_API_URL, { acao: 'dashboardVerificarVisita', username: SESSION.username, password: SESSION.password }, 1);
    if (!r || !r.ok || !r.mostrar) return;
    const btn = document.querySelector(`.nav-item[onclick*="'dashboard'"]`);
    DASH_ESTADO.forcado = true;
    showView('dashboard', btn);
  } catch (_) { /* sem dashboard, segue a vida */ }
}

window.dashboardActivar = dashboardActivar;
window.dashContinuar = dashContinuar;
window.dashMudarMes = dashMudarMes;
window.dashMudarAmbito = dashMudarAmbito;
window.dashMudarOrdem = dashMudarOrdem;
window.dashMudarVerComo = dashMudarVerComo;
window.dashAposEntrada = dashAposEntrada;

