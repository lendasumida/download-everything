"use strict";
const button = document.getElementById("enable");
const info = document.getElementById("status");
button.onclick = async () => {
  button.disabled = true;
  try {
    const ok = await browser.permissions.request({ origins: ["http://*/*", "https://*/*"] });
    if (!ok) {
      info.textContent = "Leitura automática desativada. O atalho continua disponível.";
      return;
    }
    await browser.runtime.sendMessage({type:"follow"});
    button.textContent = "Reativar nesta sessão";
    info.textContent = "Pronto! Volte à aba do site. Para parar, clique em Acompanhando aba no aplicativo.";
  } catch {
    info.textContent = "Abra o Download Everything no Windows e tente novamente.";
  } finally { button.disabled = false; }
};
