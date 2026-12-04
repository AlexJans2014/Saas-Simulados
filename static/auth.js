let ASS=false,INFO={};
let TOKEN=localStorage.getItem('sim.token'),tsync=null;
const NOVO=()=>({custom:[],hist:[],red:[],draft:{}});
async function api(url,m='GET',b){
  const r=await fetch(url,{method:m,headers:{'Content-Type':'application/json',Authorization:'Bearer '+(TOKEN||'')},body:b?JSON.stringify(b):undefined});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){if(r.status==401&&TOKEN)logout();throw new Error(typeof j.detail=='string'?j.detail:'Confira os campos e tente de novo.')}
  return j;
}
function syncUp(){clearTimeout(tsync);if(TOKEN)tsync=setTimeout(()=>api('/api/estado','PUT',{dados:S}).catch(()=>{}),800)}
function nav(on){document.body.classList.toggle('logado',!!on);if(!on&&typeof setMenu=='function')setMenu(false)}
function logout(){
  TOKEN=null;localStorage.removeItem('sim.token');localStorage.removeItem(KEY);
  clearInterval(tm);clearInterval(rt);Object.assign(S,NOVO());R=null;ASS=false;INFO={};window.EXTRA=[];landing();
}
function landing(){
  nav(false);
  app.innerHTML=`<section style="padding:32px 0 8px"><h1 style="font-size:clamp(26px,7vw,36px);max-width:620px">Treine para o concurso como se fosse a prova.</h1>
  <p style="font-size:18px;max-width:560px">Simulados de 50 questões no estilo Cebraspe para Analista Legislativo e Tribunal de Justiça, com correção na hora, gabaritos e redação.</p>
  <div class=row><button class=pri onclick="authView('cad')">Criar conta grátis</button><button onclick="authView('login')">Entrar</button></div></section>
  <div class=grid>${[['Provas completas','50 questões por prova, separadas entre Cebraspe e Tribunal de Justiça.'],['Correção rápida','Veja o gabarito comentado assim que responder, ou corrija tudo no final.'],['Redação','Cronômetro, contador de linhas e cálculo da nota.'],['Tudo na sua conta','Histórico, gabaritos e redações salvos para acessar de qualquer aparelho.']].map(f=>`<section class=card><b>${f[0]}</b><p class=mut>${f[1]}</p></section>`).join('')}</div>`;
}
function authView(k,tok){
  nav(false);
  const L=(v,t)=>`<a href="#" onclick="authView('${v}');return false">${t}</a>`;
  const F={
    login:['Entrar',[['email','E-mail','email'],['senha','Senha','password']],'Entrar',L('esq','Esqueci minha senha')+' · '+L('cad','Criar conta')],
    cad:['Criar conta',[['nome','Nome','text'],['email','E-mail','email'],['senha','Senha (mínimo 8 caracteres)','password']],'Criar conta','Já tem conta? '+L('login','Entrar')],
    esq:['Esqueci minha senha',[['email','E-mail da conta','email']],'Enviar link de redefinição',L('login','Voltar para Entrar')],
    red:['Criar nova senha',[['senha','Nova senha (mínimo 8 caracteres)','password']],'Salvar nova senha','']
  }[k];
  app.innerHTML=`<div class=card style="max-width:420px;margin:24px auto"><h1>${F[0]}</h1><form id=fm>
  ${F[1].map(c=>`<label>${c[1]}<input name=${c[0]} type=${c[2]} required ${c[0]=='senha'&&(k=='cad'||k=='red')?'minlength=8':''} autocomplete="${c[0]=='senha'?(k=='login'?'current-password':'new-password'):c[0]}"></label>`).join('')}
  <p id=msg class=mut role=alert></p><button class=pri>${F[2]}</button></form><p class=mut>${F[3]}</p></div>`;
  $('#fm').onsubmit=async e=>{
    e.preventDefault();const d=Object.fromEntries(new FormData(e.target)),m=$('#msg');m.textContent='';
    try{
      if(k=='esq'){await api('/api/esqueci','POST',d);m.textContent='Se esse e-mail tiver cadastro, enviamos um link para criar a nova senha. Ele vale por 1 hora.'}
      else if(k=='red'){await api('/api/redefinir','POST',{token:tok,senha:d.senha});history.replaceState(null,'','/');authView('login');$('#msg').textContent='Senha alterada. Entre com a nova senha.'}
      else{const r=await api('/api/'+(k=='cad'?'cadastro':'login'),'POST',d);TOKEN=r.token;localStorage.setItem('sim.token',TOKEN);await carregar()}
    }catch(x){m.textContent=x.message}
  };
}
async function carregar(dest='home'){
  const u=await api('/api/eu'),e=await api('/api/estado');
  if(e.dados&&Object.keys(e.dados).length)Object.assign(S,NOVO(),e.dados);else syncUp();
  $('#un').textContent=u.nome.split(' ')[0];INFO=await api('/api/assinatura');ASS=INFO.ativa;
  if(ASS){const c=await fetch('/api/conteudo',{headers:{Authorization:'Bearer '+TOKEN}});if(c.ok)(0,eval)(await c.text())}
  nav(true);go(dest);
}
async function boot(){
  const q=new URLSearchParams(location.search).get('reset');
  if(q)return authView('red',q);
  if(TOKEN){try{await carregar(new URLSearchParams(location.search).get('pagamento')?'planos':'home')}catch(e){logout()}}else landing();
}

/* ---------- Assinatura ---------- */
const BRL=v=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function bloqueia(v){
  if(ASS||v=='planos'||v=='hist'||v=='gab')return false;
  if(v=='home'||v=='gabs'){homeFree();return true}
  paywall();return true;
}
function homeFree(){
  app.innerHTML=`<h1>Simulados</h1><section class=card style="border-color:var(--acc)"><b>Plano gratuito</b>
  <p>Você tem 2 simulados de amostra. Assine para liberar as provas completas de 50 questões, os 10 simulados extras, a redação e a importação de provas.</p>
  <div class=row><button class=pri onclick="go('planos')">Ver planos</button></div></section>
  <label class=chk><input type=checkbox id=imm> Correção rápida: mostra o gabarito assim que você responde</label>
  <section class=card>${BASE.map(p=>blocoBtns(p,1)).join('')}</section>`;
}
function paywall(){
  app.innerHTML=`<h1>Recurso para assinantes</h1><section class=card><p>Esta área faz parte dos planos pagos.</p><div class=row><button class=pri onclick="go('planos')">Ver planos</button></div></section>`;
}
async function planos(){
  let L;try{L=await api('/api/planos')}catch(e){return}
  const st=ASS?(INFO.fim?`Assinatura ativa até ${new Date(INFO.fim+'Z').toLocaleDateString('pt-BR')}.`:'Assinatura vitalícia ativa.'):'Você está no plano gratuito.';
  const ret=new URLSearchParams(location.search).get('pagamento');
  app.innerHTML=`<h1>Assinatura</h1><p><b>${st}</b></p>
  ${ret&&!ASS?'<section class=card><p>Aguardando a confirmação do pagamento. O Pix costuma confirmar em segundos; o boleto pode levar até 3 dias úteis.</p><div class=row><button onclick="atualizar()">Atualizar status</button></div></section>':''}
  <div class=grid>${L.map(p=>`<section class=card><h2>${p.nome}</h2><p class=big>${BRL(p.preco)}</p>
  <p class=mut>${p.dias?`Pagamento único · ${p.dias} dias de acesso${p.dias>30?' · '+BRL(p.preco/(p.dias/30))+' por mês':''}`:'Pagamento único · acesso para sempre'}</p>
  <button class=pri onclick="assinar('${p.id}',this)">${p.dias?'Comprar acesso':'Comprar vitalício'}</button></section>`).join('')}</div>
  <p class=mut>O pagamento por Pix, cartão ou boleto é feito no ambiente seguro do Mercado Pago, e os dados do cartão não passam pelo nosso site. Os planos com prazo não renovam sozinhos: ao terminar, você escolhe se quer comprar de novo, e o novo prazo soma ao que restava.</p>`;
}
async function assinar(id,b){b.disabled=true;try{const r=await api('/api/checkout','POST',{plano:id});location.href=r.url}catch(e){b.disabled=false;alert(e.message)}}
async function atualizar(){try{await carregar('planos')}catch(e){}}