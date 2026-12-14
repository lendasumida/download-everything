"use strict";
const button=document.getElementById("enable");
const info=document.getElementById("status");
const playback=new URLSearchParams(location.search).has("playback");
let requested=["http://*/*","https://*/*"];
let added=[];
if (playback) {
  button.disabled=true;
  document.title="Detectar ao reproduzir · Download Everything";
  document.querySelector("h1").textContent="Verificar os players desta aba";
  const [lead,sites,details]=document.querySelectorAll("p");
  lead.textContent="Durante 20 segundos, a extensão acompanha somente a página que você escolheu. O acesso adicional permite conferir a reprodução e identificar arquivos no player incorporado.";
  sites.textContent="Preparando a autorização…";
  details.textContent="O Firefox concede acesso ao site. O app usa esse acesso só na aba selecionada e solicita a remoção ao encerrar a análise.";
  button.textContent="Autorizar por 20 segundos";
  document.querySelector("small").textContent="Feche esta aba para cancelar. Seus arquivos já encontrados continuam no app.";
  browser.runtime.sendMessage({type:"playbackOrigins"}).then(origins=>{
    if (!origins?.length) throw new Error();
    requested=origins;
    sites.textContent="Sites do player · "+origins.map(o=>new URL(o).hostname).join(", ");
    button.disabled=false;
  }).catch(()=>{sites.textContent="Esta solicitação expirou. Volte ao aplicativo.";});
} else {
  button.disabled=true;
  Promise.all(requested.map(async origin=> {
    if (!await browser.permissions.contains({origins:[origin]})) added.push(origin);
  })).finally(()=>{button.disabled=false;});
}
button.onclick=async()=>{
  button.disabled=true;
  try {
    const ok=await browser.permissions.request({origins:requested});
    if (playback) {
      const granted=await browser.runtime.sendMessage({type:"playbackDecision",ok});
      if (ok && !granted) await browser.permissions.remove({origins:requested});
      return;
    }
    if (!ok) {
      info.textContent = "Leitura automática desativada. O atalho continua disponível.";
      return;
    }
    await browser.runtime.sendMessage({type:"follow",added});
    button.textContent = "Reativar nesta sessão";
    info.textContent = "Pronto! Volte à aba do site. Para parar, clique em Acompanhando aba no aplicativo.";
  } catch {
    info.textContent = "Abra o Download Everything no Windows e tente novamente.";
  } finally { button.disabled = false; }
};
