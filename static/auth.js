let ASS=false,INFO={},EH_ADM=false,MODO='mp';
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
  $('#un').textContent=u.nome.split(' ')[0];INFO=await api('/api/assinatura');ASS=INFO.ativa;EH_ADM=!!u.admin;const ab=document.getElementById('admBtn');if(ab)ab.hidden=!EH_ADM;try{MODO=(await api('/api/pagamento-modo')).modo}catch(e){MODO='mp'}
  if(ASS){const c=await fetch('/api/conteudo',{headers:{Authorization:'Bearer '+TOKEN}});if(c.ok)(0,eval)(await c.text())}
  nav(true);go(dest);
}
async function boot(){
  const q=new URLSearchParams(location.search).get('reset');
  if(q)return authView('red',q);
  if(TOKEN){const P=new URLSearchParams(location.search),pl=P.get('plano');
    try{await carregar(P.get('pagamento')||pl?'planos':'home')}catch(e){logout();return}
    if(pl){history.replaceState(null,'','/app.html');if(!ASS)assinar(pl)}
  }else landing();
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
/* ---------- Pagamento dentro do site (Mercado Pago Payment Brick) ---------- */
let payCtl=null,payPoll=null,payAtivou=false;
function loadMP(){return new Promise((ok,no)=>{if(window.MercadoPago)return ok();const s=document.createElement('script');s.src='https://sdk.mercadopago.com/js/v2';s.onload=ok;s.onerror=()=>no(new Error('Não foi possível carregar o formulário de pagamento. Verifique sua conexão.'));document.head.appendChild(s)})}
function payCss(){if(document.getElementById('payCss'))return;const s=document.createElement('style');s.id='payCss';
  s.textContent='#payDlg{border:0;border-radius:16px;padding:0;width:min(520px,96vw);max-height:94dvh;overflow:auto;background:var(--card,#fff);color:var(--ink,#0f2044);box-shadow:0 20px 60px rgba(0,0,0,.45)}#payDlg::backdrop{background:rgba(10,20,41,.7)}#payDlg .ph{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:18px 20px 8px}#payDlg h2{margin:0;font-size:22px}#payDlg .px{background:none;border:0;font-size:28px;line-height:1;padding:0 4px;min-height:0;color:var(--mut,#5b6785);cursor:pointer}#payDlg .pb{padding:4px 20px 22px}#payDlg .pm{margin:10px 0 0;font-size:14px;min-height:20px;color:var(--bad,#dc2626)}#payDlg .pr2{text-align:center}#payDlg .pr2 img{width:210px;max-width:70%;background:#fff;padding:8px;border-radius:12px;border:1px solid var(--line,#dde3f0)}#payDlg .pcode{width:100%;font:12px/1.4 monospace;margin:10px 0;resize:none;min-height:70px}#payDlg .pl{padding:30px 0;text-align:center;color:var(--mut,#5b6785)}';
  document.head.appendChild(s)}
function payFechar(){const d=document.getElementById('payDlg');if(d&&d.open)d.close()}
async function assinar(id,b){
  if(b)b.disabled=true;
  try{
    let modo=null;try{modo=await api('/api/pagamento-modo')}catch(e){}
    if(modo&&modo.modo=='pix'){const L0=await api('/api/planos'),p0=L0.find(x=>x.id==id);if(!p0)throw new Error('Plano não encontrado.');await abrirPix(p0);return}
    let cfg=null;try{cfg=await api('/api/mp-config')}catch(e){}
    if(!cfg||!cfg.public_key){const r=await api('/api/checkout','POST',{plano:id});location.href=r.url;return}  // plano B: página do Mercado Pago
    const L=await api('/api/planos'),p=L.find(x=>x.id==id);
    if(!p)throw new Error('Plano não encontrado.');
    await loadMP();await abrirPagamento(p,cfg.public_key);
  }catch(e){alert(e.message)}finally{if(b)b.disabled=false}
}
async function abrirPix(p){
  payCss();const old=document.getElementById('payDlg');if(old)old.remove();payAtivou=false;
  const x=await api('/api/pix/criar','POST',{plano:p.id});
  const d=document.createElement('dialog');d.id='payDlg';d.setAttribute('aria-labelledby','payT');
  d.innerHTML=`<div class=ph><div><h2 id=payT>Pagar com Pix</h2><p class=mut style="margin:4px 0 0">${esc(p.nome)} · <b>${BRL(x.valor)}</b></p></div><button class=px aria-label="Fechar" onclick="payFechar()">×</button></div>
  <div class=pb id=payBody><div class=pr2>${x.qr?`<img alt="QR Code do Pix" src="${x.qr}">`:''}
  <p class=mut>Abra o app do seu banco, escolha <b>Pix</b> e escaneie o QR Code, ou use o código copia e cola. Pague exatamente <b>${BRL(x.valor)}</b> para <b>${esc(x.titular)}</b>.</p>
  <textarea class=pcode readonly id=payCode>${esc(x.payload)}</textarea>
  <div class=row style="justify-content:center"><button id=payCp>Copiar código</button></div>
  <label style="text-align:left">Nome de quem fez o Pix (como aparece no seu banco)<input id=pixNome autocomplete=name></label>
  <div class=row style="justify-content:center"><button class=pri id=pixOk>Já paguei</button></div>
  <p class=pm id=payMsg role=alert></p></div></div>`;
  document.body.appendChild(d);d.showModal();
  d.addEventListener('close',()=>{clearInterval(payPoll);d.remove();if(payAtivou)carregar('planos').catch(()=>{})});
  d.querySelector('#payCp').onclick=async e=>{try{await navigator.clipboard.writeText(x.payload)}catch(z){d.querySelector('#payCode').select();document.execCommand('copy')}e.target.textContent='Código copiado!'};
  d.querySelector('#pixOk').onclick=async e=>{const b=e.target,m=d.querySelector('#payMsg');b.disabled=true;m.textContent='';
    try{await api('/api/pix/avisar','POST',{id:x.id,pagador:d.querySelector('#pixNome').value});payResultado(d,{status:'pending'})}
    catch(err){m.textContent=err.message;b.disabled=false}};
}
async function abrirPagamento(p,key){
  payCss();const old=document.getElementById('payDlg');if(old)old.remove();payAtivou=false;
  const d=document.createElement('dialog');d.id='payDlg';d.setAttribute('aria-labelledby','payT');
  d.innerHTML=`<div class=ph><div><h2 id=payT>Finalizar assinatura</h2><p class=mut style="margin:4px 0 0">${esc(p.nome)} · <b>${BRL(p.preco)}</b> · ${p.dias?p.dias+' dias de acesso':'acesso vitalício'}</p></div><button class=px aria-label="Fechar" onclick="payFechar()">×</button></div>
  <div class=pb id=payBody><div class=pl id=payLoad>Carregando formas de pagamento…</div><div id=payBrick></div><p class=pm id=payMsg role=alert></p></div>`;
  document.body.appendChild(d);d.showModal();
  d.addEventListener('close',()=>{clearInterval(payPoll);try{payCtl&&payCtl.unmount()}catch(e){}payCtl=null;d.remove();if(payAtivou)carregar('planos').catch(()=>{})});
  const dark=document.documentElement.dataset.theme=='dark'||(!document.documentElement.dataset.theme&&matchMedia('(prefers-color-scheme:dark)').matches);
  const mp=new MercadoPago(key,{locale:'pt-BR'});
  try{
    payCtl=await mp.bricks().create('payment','payBrick',{
      initialization:{amount:p.preco},
      customization:{paymentMethods:{creditCard:'all',debitCard:'all',bankTransfer:'all',ticket:'all'},visual:{style:{theme:dark?'dark':'default'}}},
      callbacks:{
        onReady:()=>{const l=document.getElementById('payLoad');if(l)l.remove()},
        onSubmit:({selectedPaymentMethod,formData})=>new Promise(async(ok,no)=>{
          const m=document.getElementById('payMsg');if(m)m.textContent='';
          try{const r=await api('/api/pagar','POST',{plano:p.id,metodo:selectedPaymentMethod,dados:formData});
            if(r.status=='rejected'){if(m)m.textContent=r.mensagem||'Pagamento recusado. Confira os dados ou tente outro cartão.';return no()}
            ok();payResultado(d,r)
          }catch(e){if(m)m.textContent=e.message;no()}}),
        onError:e=>{console.error(e);const m=document.getElementById('payMsg');if(m)m.textContent='Confira os dados do pagamento e tente de novo.'}
      }});
  }catch(e){const l=document.getElementById('payLoad');if(l)l.textContent='Não foi possível abrir o pagamento. Feche e tente de novo.'}
}
function payResultado(d,r){
  try{payCtl&&payCtl.unmount()}catch(e){}payCtl=null;
  const b=d.querySelector('#payBody'),wait='<p class=mut id=payWait>Aguardando a confirmação… esta janela atualiza sozinha.</p>';
  if(r.pix&&r.pix.qr_code){
    b.innerHTML=`<div class=pr2><p><b>Pague com Pix</b></p>${r.pix.qr_code_base64?`<img alt="QR Code do Pix" src="data:image/png;base64,${r.pix.qr_code_base64}">`:''}
    <p class=mut>Abra o app do seu banco, escolha Pix e escaneie o QR Code, ou use o código copia e cola:</p>
    <textarea class=pcode readonly id=payCode>${esc(r.pix.qr_code)}</textarea>
    <div class=row style="justify-content:center"><button class=pri id=payCp>Copiar código</button></div>${wait}</div>`;
    d.querySelector('#payCp').onclick=async e=>{try{await navigator.clipboard.writeText(r.pix.qr_code)}catch(x){d.querySelector('#payCode').select();document.execCommand('copy')}e.target.textContent='Código copiado!'};
  }else if(r.boleto_url){
    b.innerHTML=`<div class=pr2><p><b>Boleto gerado</b></p><p class=mut>O acesso é liberado quando o pagamento for compensado, o que pode levar até 3 dias úteis.</p>
    <div class=row style="justify-content:center"><a class=pri href="${esc(r.boleto_url)}" target=_blank rel=noopener style="text-decoration:none;color:#fff;padding:10px 18px;border-radius:9px;background:var(--acc,#16a34a);font-weight:600">Abrir boleto</a></div>${wait}</div>`;
  }else if(r.status=='approved'){
    b.innerHTML=`<div class=pr2><p style="font-size:42px;margin:6px 0">✓</p><p><b>Pagamento aprovado!</b></p>${wait}</div>`;
  }else{
    b.innerHTML=`<div class=pr2><p><b>Pagamento em análise</b></p><p class=mut>Assim que o pagamento for conferido, seu acesso é liberado. Você pode fechar esta janela: quando for liberado, o acesso aparece na sua conta.</p>${wait}</div>`;
  }
  clearInterval(payPoll);let n=0;
  payPoll=setInterval(async()=>{
    try{const i=await api('/api/assinatura');
      if(i.ativa){clearInterval(payPoll);INFO=i;ASS=true;payAtivou=true;
        b.innerHTML=`<div class=pr2><p style="font-size:42px;margin:6px 0">🎉</p><p><b>Assinatura liberada!</b></p><p class=mut>Todas as provas já estão disponíveis na sua conta.</p><div class=row style="justify-content:center"><button class=pri onclick="payFechar()">Começar a estudar</button></div></div>`}
    }catch(e){}
    if(++n>150)clearInterval(payPoll)},4000);
}
async function atualizar(){try{await carregar('planos')}catch(e){}}