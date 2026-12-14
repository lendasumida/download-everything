# Como encontrar mais arquivos sem encher a galeria de ruído

**Download Everything 0.4.0 · Windows e Firefox · 14 de dezembro de 2026**

[Plano de implementação](../superpowers/plans/2026-12-14-compatibilidade.md) · [Reprodução local dos casos](reproducao-0.4.0.md)

**Minha recomendação é começar pela aula que está tocando.** Se o Firefox vê um player, o app deve dizer o que conseguiu observar. Quando houver uma fonte compatível, deve reunir as qualidades em um único item. Se faltar acesso ou a mídia tiver proteção, o usuário precisa saber qual ação ainda faz sentido. Os anexos da aula continuam acessíveis em qualquer desses cenários.

## Como ficaria na Hotmart

1. Você abre a aula no Firefox e pressiona **Alt + Shift + D**. O app mostra os primeiros arquivos sem esperar pelo vídeo. Os dois PDFs e o MP3 podem chegar depois, como hoje.
2. Se houver um player reconhecido, a seção **Vídeos** aparece mesmo sem um arquivo pronto para baixar. A linha informa se a leitura foi parcial. Se for necessário observar a reprodução, **Detectar ao reproduzir** inicia uma leitura temporária daquela aba, com a permissão do Firefox.
3. Você dá play. Se o vídeo já estiver tocando, o app tenta identificar a reprodução em curso antes de pedir nova interação. Há apenas uma linha por vídeo. Ela muda de estado no mesmo lugar, preservando busca, rolagem, marcações e qualidade escolhida.
4. Se houver um arquivo compatível, a prévia oferece as versões da maior para a menor. Se o site exigir seu próprio botão, a ação leva à aula. A fila acompanha o download iniciado no navegador.

| Evidência disponível | O que aparece | Ação |
|---|---|---|
| Só o endereço da aula foi colado e o conteúdo depende da conta | A aula pode exigir acesso pelo Firefox | Usar aba do Firefox |
| Quadro de um player conhecido, sem acesso ao conteúdo | Player encontrado · leitura parcial | Autorizar no Firefox |
| Player visível, ainda sem mídia | Aguardando reprodução | Detectar ao reproduzir |
| Reprodução observada, sem uma fonte utilizável | Vídeo em reprodução · sem arquivo identificado | Ver diagnóstico |
| Arquivo direto identificado ou qualidades compatíveis resolvidas | Título, tipo e versões encontradas | Baixar ou escolher qualidade |
| Servidor recusou o acesso | Acesso recusado pelo site | Voltar à página |
| O player indicou criptografia | Este vídeo indicou proteção | Opções da Hotmart ou acesso oficial |

A contagem deve dizer, por exemplo, **1 vídeo detectado · 3 arquivos disponíveis** quando há um vídeo sem download e três anexos. **Selecionar todos** inclui somente os itens acionáveis. Uma aula sem evidência de player não deve ganhar uma linha fictícia. Uma miniatura, um anúncio ou um endereço `blob:` isolado não comprovam a presença do vídeo principal.

### O que sabemos sobre a sua aula

A versão anterior já encontrou os três materiais. A ausência do vídeo continua sem causa confirmada. Esta análise usou o código, testes simulados e documentação pública. Não houve leitura da sua sessão nem nova verificação da aula autenticada. As simulações de abas e materiais existentes comprovam o comportamento dos anexos, não o da transmissão real.

A [Hotmart descreve os recursos do player](https://hotmart.com/pt-br/player), entre eles DRM e restrições a downloads. Isso não determina quais recursos a sua aula usa. Para alunos, o [aplicativo da Hotmart](https://suportehotmart.zendesk.com/hc/pt-br/articles/10203471099917-Como-acesso-e-utilizo-o-aplicativo-da-Hotmart) oferece reprodução offline de aulas hospedadas no player da plataforma. A [Biblioteca de Vídeos](https://suportehotmart.zendesk.com/hc/pt-br/articles/360038450972-Como-funciona-a-Biblioteca-de-V%C3%ADdeos-do-Hotmart-Player) documenta a opção de baixar a mídia para produtores e editores.

## O que vale trazer do Internet Download Manager

A comparação cobre os fluxos publicados pela Tonec. Não examinei o código interno do IDM nem instalei o programa.

| Como o IDM funciona segundo o fabricante | O que aproveitar aqui |
|---|---|
| A [integração com o navegador](https://www.internetdownloadmanager.com/support/using_idm/starting.html) reconhece cliques conforme regras de tipo e oferece ações para links e seleções. | Manter a fila do Firefox para transferências que dependam da página. Acrescentar um comando de contexto para analisar um link ou a seleção quando a busca automática falhar. |
| O [painel de vídeo](https://www.internetdownloadmanager.com/register/new_faq/video5.html) reage à reprodução e apresenta formatos e qualidades disponíveis. | Usar o play como sinal prioritário. Atualizar a seção Vídeos no aplicativo, sem cobrir o player do site. |
| O IDM documenta [vídeos incompatíveis](https://www.internetdownloadmanager.com/register/new_faq/video2.html) e uma [opção para sinalizar conteúdo protegido](https://www.internetdownloadmanager.com/register/new_faq/video11.html). | Distinguir acesso parcial, fonte em análise, formato incompatível e indício de proteção. Mostrar a causa apenas quando houver evidência. |
| O Grabber separa [quais páginas explorar](https://www.internetdownloadmanager.com/support/idm-grabber/wheretosearch.html) de [quais arquivos apresentar](https://www.internetdownloadmanager.com/support/idm-grabber/filters.html). | Manter **Nesta página** como padrão. Oferecer **Páginas vinculadas** sob demanda, com limite, prévia, filtros e cancelamento. Tratar uma CDN que entrega um arquivo de modo diferente de um link de navegação. |
| O [histórico de atualizações](https://www.internetdownloadmanager.com/news.html) mostra correções recorrentes de reconhecimento de vídeo e integração. | Cada incompatibilidade confirmada vira um caso de teste. Revisar as regras de sites e os extratores em cada versão. |

O IDM também descreve [segmentação dinâmica da transferência](https://www.internetdownloadmanager.com/). Dividir um arquivo já encontrado ajuda a transferi-lo, mas não resolve uma aula ausente da galeria. Essa otimização fica fora da primeira entrega.

## O que já funciona e onde a 0.4.0 perde resultados

O projeto já lê HTML, dados estruturados, imagens responsivas, estilos, mídia e anexos. O acompanhamento também observa respostas HTTP. O Rust processa fontes compatíveis com yt-dlp e FFmpeg, e a busca ampliada de imagens usa gallery-dl. A verificação local encontrou o conector e o ZIP da 0.4.0. O teste não informa qual versão está atualmente na memória do Firefox.

**Falhas que reproduzi em memória com o código da extensão**

| Caso controlado | Resultado atual | Correção proposta |
|---|---|---|
| Player da Hotmart em um quadro sem acesso ao interior | O site é reconhecido. A lista não conserva a existência do player. | Guardar o player e o nível de acesso separadamente. |
| Vídeo com endereço temporário | Há uma contagem de endereços temporários, sem identidade do player. | Associar eventos ao elemento e procurar uma fonte compatível. |
| 900 imagens antes da lista HLS informada pelo servidor | A lista desaparece sem aviso de limite. Se chega primeiro, é preservada. | Dar preferência a mídia, legendas e anexos. Informar quando houver descarte. |
| 20 incorporações antes da fonte principal | A lista da aula fica de fora, também sem aviso. | Ordenar as candidatas antes de aplicar o limite. |
| Mesma URL sem extensão no HTML e depois na rede como HLS ou DASH | O primeiro registro vence. O app trata uma lista de reprodução como vídeo direto. | Reclassificar pelo tipo confirmado, remover a cópia incorreta e consultar qualidades. |
| PDF, DOCX e XLSX sem nome e sem extensão, reconhecíveis pelo tipo da resposta | PDF passa. DOCX e XLSX somem nessa etapa. Um nome explícito já recupera o DOCX. | Usar a mesma tabela de tipos na leitura do HTML e da rede. |
| Um quadro com sinal de proteção e outro com lista HLS | A extensão agrega os dois e sinaliza proteção na página inteira. O código Rust interrompe a resolução. | Separar as origens comprovadamente independentes. Manter em espera itens de associação incerta. |

HLS e DASH descrevem transmissões com múltiplos trechos e, em certos casos, várias qualidades. O app deve apresentar o vídeo inteiro. Encontrar uma dessas listas ainda não comprova que a transferência será aceita. O [padrão HLS](https://datatracker.ietf.org/doc/html/rfc8216#section-4.3.4) explica como uma lista principal reúne variantes.

**Outras limitações verificadas no código**

- [Análise da aba](../../firefox/background.js#L305) e [leitura dos quadros](../../firefox/scan.js#L451). Sem acompanhamento, a injeção se limita ao quadro principal. O leitor ainda percorre quadros de mesma origem acessíveis e identifica alguns players pelo endereço. O Firefox pode devolver [resultados parciais](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript). Para observar a rede, [as permissões precisam cobrir a página e o recurso](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest).
- [Acompanhamento](../../firefox/watch.js#L14) e [seleção](../../ui/app.js#L824). Eventos como reprodução e criptografia pedem nova leitura sem guardar qual elemento os emitiu. Selecionar um arquivo hoje encerra o acompanhamento para estabilizar a galeria. Isso pode custar a descoberta de um vídeo tardio.
- [Leitura por link](../../src/main.rs#L755). O WebView2 usa um perfil separado. O app agenda uma leitura 1,45 s após a navegação bem-sucedida. Um anexo inserido depois pode escapar. O WebView2 oferece [eventos de resposta](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webresourcerequested) que permitem complementar a leitura.
- [Busca ampliada](../../src/discovery.rs#L24) e [resolução de vídeos](../../src/video.rs#L178). A busca genérica exclui a Hotmart. A busca normal ainda pode receber fontes diretas, players reconhecidos e transmissões compatíveis. O yt-dlp distribuído com o pacote não listou um extrator chamado Hotmart. O [próprio projeto](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) explica por que a lista de extratores não garante compatibilidade. A prioridade é corrigir a detecção, mantendo os limites de privacidade da busca pública.
- [Resultado do processamento](../../src/video.rs#L507). Hoje falhas, tempo esgotado e ausência de formatos podem virar a mesma lista vazia. É necessário identificar a etapa que falhou antes de sugerir uma ação.

## Como decidir se melhorou

Usar uma coleção fixa de páginas de teste e registrar, por cenário, a presença do player, os arquivos realmente oferecidos, as versões, os falsos positivos e o resultado de transferências autorizadas. Um player sinalizado sem download conta para detecção e não para arquivos baixáveis. O relatório da Hotmart real permanece **pendente** até uma verificação autorizada naquela aula.

O primeiro marco é obter uma resposta útil na aula sem atrasar os três materiais. O segundo é medir a melhoria em páginas grandes, arquivos sem extensão e links públicos. O terceiro é ampliar o alcance para páginas vinculadas, sem iniciar downloads automaticamente. Os testes e a ordem de execução estão no [plano técnico](../superpowers/plans/2026-12-14-compatibilidade.md).
