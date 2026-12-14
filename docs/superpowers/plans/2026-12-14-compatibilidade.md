# Plano de implementação da compatibilidade entre sites

> **Para execução por agentes** — Usar `superpowers:executing-plans` na execução direta ou `superpowers:subagent-driven-development` se houver delegação autorizada. As caixas `- [ ]` acompanham cada etapa.

**Objetivo** — Identificar a mídia reproduzida e os arquivos disponíveis, explicar resultados incompletos e evitar que um vídeo ou anexo desapareça por causa da ordem de carregamento.

**Arquitetura** — Dois leitores alimentam o mesmo modelo de resultados. A extensão observa apenas a aba autorizada no Firefox, e o WebView2 examina endereços colados em um perfil isolado. O núcleo Rust valida a origem de cada item, resolve formatos compatíveis e publica atualizações incrementais. A interface mantém separados os players observados e os arquivos acionáveis.

**Tecnologias** — Windows x64, Rust 2024, Tokio, Wry, WebView2, JavaScript, Firefox 142+, Manifest V3, Native Messaging, yt-dlp, FFmpeg e gallery-dl já distribuídos.

**Especificação** — [Diagnóstico, fluxos do IDM e experiência esperada](../../compatibilidade/diagnostico-0.4.0.md) · [Reprodução das falhas da 0.4.0](../../compatibilidade/reproducao-0.4.0.md)

## Restrições gerais

- Entregar em blocos independentes. **A** cobre a Hotmart, a coleta de mídia e os anexos. **B** amplia os links manuais e as ações para arquivos. **C** oferece exploração opcional de páginas públicas. Os limites novos abaixo são propostas para validar com medições.
- A primeira lista e **Materiais da aula** continuam disponíveis enquanto o vídeo é analisado. Preservar os dois PDFs e o MP3, o atalho `Alt + Shift + D`, a fila, a busca e a seleção sem deslocamento.
- Não habilitar leitura de sites em segundo plano por padrão. Sem abas privativas, importação de cookies, dados de licença, conteúdo de requisições ou histórico de links temporários. O diagnóstico compartilhável só inclui contagens, estados, tempos e versões.
- Só oferecer download com fonte compatível ou ação oficial verificada. Não contornar proteção, simular identidade, repetir requisições POST ou acionar botões na descoberta. Preservar a abertura já existente da seção Materiais.
- Manter a validação de índices do Firefox e `selectionId` no Windows. Uma quantidade de vídeos detectados nunca autoriza criar um `Media` com URL inventada. Continuar bloqueando busca pública genérica em páginas da Hotmart e privadas.
- Usar o estilo existente. Sem painel flutuante sobre o site, animações novas ao mover o mouse ou alterações de tema.

## Foco da revisão

1. O usuário chega depois do início do vídeo. A tela deve distinguir reprodução em curso de URL disponível. Ver A1 e A2.
2. A aula muda sem recarregar o documento. Nenhum evento ou botão antigo pode pertencer à aula seguinte. Ver A2 e B2.
3. O player protegido e o vídeo público são independentes. Preservar o segundo e os anexos sem liberar fontes ambíguas. Ver A3.
4. Centenas de imagens ou players secundários chegam primeiro. A fonte principal tem prioridade e qualquer descarte fica visível. Ver A4.
5. O site usa nome sem extensão, arquivo tardio ou exportação sob demanda. Evitar classificar uma página de login como arquivo ou enviar uma ação duas vezes. Ver A5, B1 e B2.

---

## Ordem de entrega e responsabilidades

| Etapa | Resultado independente | Arquivos principais |
|---|---|---|
| A1 | Mostrar o estado de cada player | `firefox/scan.js`, `firefox/background.js`, `src/media.rs`, `src/main.rs`, `ui/app.js` |
| A2 | Observar a reprodução autorizada e preservar o andamento da análise | `firefox/watch.js`, `firefox/background.js`, `firefox/acompanhar.js`, `src/main.rs` |
| A3 | Resolver cada fonte com uma causa de falha compreensível | `src/video.rs`, `src/main.rs`, `src/media.rs`, `ui/app.js` |
| A4 | Reter mídia importante mesmo em páginas grandes | `firefox/background.js`, `firefox/scan.js`, `src/media.rs` |
| A5 | Classificar vídeo, documentos e anexos com regras em comum | `firefox/scan.js`, `firefox/background.js`, `src/media.rs` |
| B1 | Buscar arquivos que chegam depois no modo de link colado | `src/views.rs`, `src/main.rs` |
| B2 | Identificar um arquivo pelo clique ou pela seleção do usuário | `firefox/manifest.json`, `firefox/background.js`, `firefox/materials.js` |
| C1 | Procurar também nas páginas públicas escolhidas | `src/discovery.rs`, `src/main.rs`, `ui/app.js` |

As etapas A1 a A3 compartilham o contrato de player. A4 e A5 podem ser testadas usando os exemplos locais antes da validação da aula. Para cada etapa, rodar primeiro o teste que expõe o problema, depois a correção mínima e a verificação indicada. Registrar uma alteração isolada por etapa na futura implementação. Os nomes de testes, arquivos novos e interfaces abaixo são propostos.

### Task A1 · Exibir a presença do player independentemente do download

**Contrato** — Estender `Scan` em `src/media.rs` com `players: Vec<PlayerObservation>` por padrão vazio. Cada observação usa `id` opaco, `frameId`, `access` (completo, parcial ou desconhecido), `playing`, `temporary` e `protection` (sem sinal, indicado ou incerto). Informações de reprodução podem ser desconhecidas. Um quadro de provedor conhecido é evidência de player possível. Somente um elemento observado ou uma fonte de vídeo estabelecem evidência mais forte.

- [x] Em `tests/scanner.cjs`, criar `playerSemArquivo`. Para um quadro conhecido sem acesso, esperar `players.length === 1`, acesso parcial e zero arquivos de vídeo. Para um quadro genérico, esperar zero players. Para vídeo com `currentSrc` temporário e em reprodução, esperar `playing === true` e nenhum diagnóstico automático de DRM.
- [x] Rodar `node tests/scanner.cjs`. A 0.4.0 não fornece `players`. Em `firefox/scan.js` e `firefox/background.js`, coletar observações separadas, unir a indicação do quadro com o elemento quando houver vínculo seguro e evitar contar duas vezes o mesmo player. Um [endereço temporário](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/blob) pode representar dados de naturezas diferentes.
- [x] Em `src/main.rs`, enviar `players` na galeria. Em `ui/index.html`, `ui/app.js` e `ui/style.css`, reutilizar a seção Vídeos e o espaço dos avisos. Exibir título e estado, sem caixa de seleção quando não houver arquivo. Substituir a linha pelo item resolvido usando a mesma identidade. Não exibir a indicação provisória junto com o vídeo pronto.
- [x] Em `tests/support/probe.js`, ampliar `notices`. Conferir `1 vídeo detectado · 3 arquivos disponíveis`, seleção total de três, filtro Vídeos útil e troca para uma linha com qualidades sem duplicação. Rodar `node tests/scanner.cjs` e `python tests/integration.py notices` com o executável de teste recompilado. Esperar `NOTICES_OK`.

### Task A2 · Detectar a reprodução na aba certa

**Contrato** — Adicionar a mensagem `observePlayback(scanId)` da interface para a extensão. A UI envia `selectionId` ao Rust, que confere a seleção e obtém o `scanId` correspondente. A extensão acumula `playbackUpdate(scanId, revision, players, sources)`. A origem interna é a combinação de aba, documento, quadro e geração da navegação. Cada fonte traz a URL em memória e um vínculo com o player ou a indicação de vínculo incerto.

- [x] Em `tests/integration.py` e `tests/support/probe.js`, criar o modo `playback`. Testar play anterior ao atalho, player criado depois, quadro autorizado em outra origem, acesso negado, mudança de aula sem recarga e evento atrasado. A 0.4.0 não preserva esses eventos por player.
- [x] Em `firefox/background.js`, examinar os quadros permitidos também no atalho. Tratar [resultados parciais do Firefox](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript) explicitamente. Manter `Acompanhar aba` contínuo como opção independente. Na ação pontual, observar por até **20 s** apenas a aba escolhida e mostrar um comando de parar. Em `firefox/acompanhar.html` e `firefox/acompanhar.js`, obter apenas o acesso adicional necessário por [ação explícita no Firefox](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions/request). Indicar cobertura parcial quando não for possível identificar a origem.
- [x] Em `firefox/watch.js`, ler o estado já disponível ao instalar o observador e registrar `loadedmetadata`, `playing` e o sinal booleano de `encrypted` por elemento. Usar [frameId e documentId quando presentes](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/onResponseStarted), com geração local quando faltar o documento. Uma requisição isolada pode pertencer a vários players no mesmo quadro. Só associar com evidência suficiente.
- [x] Em `src/main.rs` e `ui/app.js`, aceitar apenas revisões crescentes da análise ativa. Marcar um PDF pode continuar pausando o acompanhamento geral, mas a busca pontual já autorizada mantém o prazo daquela aula. Ao trocar de aba, aula ou documento, revogar acesso, fechar ou cancelar, invalidar a leitura e descartar o material temporário. Nunca remover permissões previamente concedidas por outra função.
- [x] Rodar `python tests/integration.py playback` e `python tests/integration.py radix`. Esperar `PLAYBACK_OK` e `RADIX_OK`. Confirmar que o PDF continua marcado após a chegada das qualidades e que o segundo vídeo não recebe nenhum evento da aula anterior.

### Task A3 · Separar proteção, falta de acesso e falhas de formato

**Contrato** — Em `src/video.rs`, vincular `Source` e o resultado de cada consulta ao identificador de origem. Introduzir `enum ResolveOutcome { Ready, ProtectedSignal, AccessDenied, Unsupported, TimedOut, ToolUnavailable, Unknown }`. A ausência de sinal não certifica que o conteúdo esteja livre. Clientes antigos sem atribuição por origem mantêm a decisão conservadora.

- [x] Em `src/video.rs`, criar `independent_sources_survive_protected_sibling` e `ambiguous_source_stays_unavailable`. Testar dois quadros independentes, dois players sem vínculo claro, um PDF, um MP3 e uma resposta antiga da extensão. A página mista atual perde todas as fontes para resolução.
- [x] Em `firefox/background.js` e `src/media.rs`, manter a proveniência até `video::sources`. Hoje o observador repassa as respostas de todos os quadros ao quadro principal. Associar cada resposta ao quadro de origem antes de combinar os resultados. Se houver proteção indicada, excluir a mídia vinculada inclusive das ações diretas. Preservar apenas fontes comprovadamente independentes. O [evento de criptografia](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/encrypted_event) e a [presença de mediaKeys](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/mediaKeys) são sinais locais. Um `blob:`, falha de rede ou HTTP 403 isolados não confirmam DRM.
- [x] Criar o caso `accessRefusalIsLocal` em `tests/scanner.cjs`. Um HTTP 403 para a URL observada do vídeo deve indicar acesso recusado e zero arquivos para aquela fonte. O mesmo código em uma imagem de publicidade não altera o vídeo. Em `firefox/background.js`, para respostas 401 ou 403 relacionadas a uma fonte conhecida, emitir somente o identificador e o estado antes do filtro atual de 200 e 206. Não relançar o pedido.
- [x] Em `src/video.rs`, separar timeout, erro de ferramenta, rejeição de acesso constatada, transmissão ao vivo fora do escopo e retorno incompatível. Usar estados estruturados e descartar detalhes sensíveis. Quando o extrator só informar falha genérica, retornar `Unknown`. Conservar o filtro `has_drm` e nunca resolver uma fonte protegida.
- [x] Em `src/main.rs` e `ui/app.js`, mostrar uma ação contextual por linha. Ordenar versões por resolução decrescente, separar áudio e legendas e preservar a versão escolhida. Rodar `cargo test --locked video::tests` e o modo `notices`. Esperar uma fonte pública independente, os dois anexos e nenhuma ação de baixar para a origem protegida.

### Task A4 · Evitar que recursos secundários ocupem toda a coleta

**Contrato** — Acrescentar `limits: { responses, sources, items }` com os totais descartados, preservando `limited`. Aplicar a prioridade na extensão antes do corte de respostas, fontes e itens. Manter os limites atuais de 900 respostas, 20 fontes e 4.000 itens por análise, bem como os limites de tamanho das mensagens.

- [x] Criar `tests/compatibilidade.cjs` com `lateManifestAfterImages`, `mainVideoAfterEmbeds` e `lateDocumentAtItemLimit`. Inverter a ordem de chegada dos exemplos do [registro de reprodução](../../compatibilidade/reproducao-0.4.0.md). Esperar sempre a fonte principal, o anexo e a indicação de descarte. Rodar `node tests/compatibilidade.cjs` para constatar as perdas atuais.
- [x] Em `firefox/background.js`, substituir a recusa por ordem de chegada por uma coleção limitada que permita substituir o item de menor prioridade. Priorizar a fonte associada ao play, listas de mídia e anexos explícitos, depois outras fontes, imagens e recursos técnicos. Preservar a ordem entre itens de mesma prioridade. Fragmentos de transmissão nunca viram dezenas de linhas de vídeo.
- [x] Em `firefox/scan.js`, `firefox/background.js` e `src/media.rs`, reservar capacidade para itens prioritários também ao combinar quadros e limitar os 4.000 resultados. Não encerrar a leitura de elementos prioritários no primeiro esgotamento por imagens. Manter os demais limites de trabalho, indicar leitura parcial e não reatribuir índices de um lote já publicado.
- [x] Repetir `node tests/compatibilidade.cjs`. Verificar `streams.includes(principal) === true`, `limited === true` quando houver descarte e ausência de segmentos soltos nas duas ordens de entrada. Conferir que o agrupamento só funde fontes associadas ao mesmo conteúdo.

### Task A5 · Reconciliar HTML, tipo de resposta e nome de arquivo

**Contrato** — Criar `firefox/file-types.js` com `classifyResponse({url, mime, disposition})`, retornando `{kind, ext, filename, stream}` ou `null`. Usar a mesma tabela no observador e no leitor de páginas. Registrar o arquivo em `firefox/manifest.json` e `build.rs`, incluí-lo nas injeções do Firefox e no script isolado do leitor manual em `src/views.rs`. Ajustar o carregamento nas simulações de `tests/scanner.cjs`.

- [x] Ampliar `tests/compatibilidade.cjs` com `extensionlessFiles` e `manifestOverridesDomHint`. Para a mesma URL em `video.src` e depois como HLS ou DASH, esperar uma fonte de processamento e zero vídeos diretos dessa URL. Para DOCX, XLSX, PPTX, PDF, ZIP, VTT e MP3 sem sufixo, esperar o tipo correspondente. Uma resposta HTML de login não deve ser oferecida como PDF.
- [x] Em `firefox/scan.js` e `firefox/background.js`, verificar evidência mais forte antes de retornar por URL repetida. O tipo de uma lista de reprodução corrige o palpite do HTML. Usar [Content-Disposition](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Disposition) para nomes e [tipos MIME reconhecidos](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/MIME_types/Common_types) para classificação, tratando conflitos como inconclusivos. Só observar metadados relevantes. Para um anexo explícito sem tipo nem nome, usar **Outros** com nome seguro se houver link direto legítimo.
- [x] Em `src/main.rs`, validar o identificador e a revisão da fonte antes de aceitar atualizações do extrator ou um clique em baixar. No modo `playback`, simular que a resposta de um player antigo chega depois da troca de aula. A ação antiga deve expirar e a nova seleção deve continuar intacta.
- [x] Em `src/media.rs`, conferir a compatibilidade da classificação e a higiene de nomes no Windows. Preservar parâmetros de identidade da URL. Dois arquivos homônimos em origens diferentes permanecem distintos. Reunir versões de uma imagem apenas por vínculo explícito ou comparação confirmada.
- [x] Rodar `node tests/scanner.cjs`, `node tests/compatibilidade.cjs` e `cargo test --locked`. Exigir todos os casos aprovados, nenhuma lista salva como MP4 e nenhuma perda das resoluções já reconhecidas. Validar `python tests/integration.py media` no perfil de teste com os componentes de mídia.

**Marco A** — Publicar a primeira melhoria apenas depois de verificar o caminho completo. Na aula autorizada, testar com Descrição aberta, com play antes e depois do atalho e com a troca de aula. Registrar se apareceu o player, se houve fonte compatível e se os três anexos se mantiveram. Se o vídeo indicar proteção, o resultado correto é a explicação e a ação oficial. Se a aula não estiver acessível no teste, manter o caso marcado como não verificado.

### Task B1 · Melhorar a busca por link colado

**Contrato** — Em `src/views.rs` e `src/main.rs`, publicar `ReaderUpdate { epoch, revision, items, streams, finished }` dentro do perfil privado existente. Em `src/discovery.rs`, reaproveitar a mesclagem por identidade, sem reiniciar a galeria nem confundir `epoch` do leitor com o da análise de vídeos.

- [x] Em `tests/integration.py` e `tests/support/probe.js`, criar `manual_late` com um PDF após 3 s, vídeo associado a endereço sem extensão, uma foto atualizada, repetição do mesmo link e uma mudança de página antes da resposta. A leitura única atual perde o PDF.
- [x] Usar [WebResourceResponseReceived](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webresourcerequested) no leitor, com lista restrita de metadados. Publicar a primeira leitura sem esperar pelas demais. Fazer atualizações por mudança relevante, com orçamento inicial de 8 s após a navegação, sem manter a janela aberta além do necessário. Conservar o limite de navegação e o cancelamento atuais.
- [x] No modo manual, tratar páginas com login pela ação **Usar aba do Firefox**. Nunca copiar a sessão. Em `src/discovery.rs` e `src/main.rs`, permitir nova tentativa pública em **Buscar mais** quando uma candidata falhar e a página for elegível, evitando repetir uma consulta já concluída. Respeitar a exclusão de páginas privadas e protegidas.
- [x] Rodar `python tests/integration.py manual_late` e `python tests/integration.py manual`. Esperar `MANUAL_LATE_OK` e `MANUAL_OK`, um PDF tardio, uma família de imagem, nenhuma mistura de páginas e nenhum download automático.

### Task B2 · Dar uma alternativa para botões e arquivos gerados pelo site

**Contrato** — Em `firefox/manifest.json` e `firefox/background.js`, acrescentar a permissão [menus](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus) somente na entrega deste recurso. Oferecer **Analisar este link** e **Analisar seleção**. Vincular ações oficiais ao contexto original pelo contrato `scanId + frameId + actionId` de `firefox/materials.js`. Não generalizar o clique automático de um site para qualquer outro.

- [x] Em `tests/integration.py` e `tests/support/probe.js`, criar `actions` com link simples, seleção parcial, botão ambíguo, formulário, exportação por POST, troca de aula e arquivo gerado pelo navegador. Exigir zero cliques de download na análise e uma única transferência depois da ação real.
- [x] Em `firefox/background.js` e `firefox/scan.js`, restringir a busca ao link ou aos links dentro da seleção. Em `firefox/watch.js`, incluir âncoras inseridas depois, mudanças de `href`, `download` e atributos de arquivo já aceitos pelo leitor. Reavaliar apenas o contexto alterado e ignorar navegação comum.
- [x] Manter na página as ações que geram um arquivo ou dependem de formulário. Não repetir [POST](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods/POST). Mostrar **Abrir no site** quando houver uma ação identificada sem link reutilizável. Usar [downloads.onCreated](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/onCreated) para acompanhar a transferência real e impedir duplicação na fila.
- [x] Rodar `python tests/integration.py actions`, `python tests/integration.py materials` e `python tests/integration.py firefox`. Esperar `ACTIONS_OK`, `MATERIAIS_OK` e `FIREFOX_OK`. Repetir com a aba original fechada e confirmar que nenhuma outra recebeu o clique.

### Task C1 · Explorar páginas públicas vinculadas, quando solicitado

**Contrato** — Em `ui/index.html` e `ui/app.js`, ampliar **Buscar mais** com escopo, tipos, tamanho e cancelamento. Criar `src/site_search.rs` e registrar o módulo em `src/main.rs`. Entrada `SearchScope { page_limit, depth, selected_urls, kinds }`. Saída incremental pelo canal existente de busca ampliada. A lista de URLs parte apenas dos links apresentados para escolha.

- [x] Em `tests/integration.py` e `tests/support/probe.js`, criar `site_search` com página inicial, duas filhas, ciclo, link externo, redirecionamento fora do escopo, recurso de CDN, arquivo sem tamanho e link autenticado. Antes da opção explícita, nenhuma página filha deve ser visitada.
- [x] Em `src/site_search.rs` e `src/discovery.rs`, começar por **uma camada de links e até cinco páginas adicionais**, apenas públicas, da mesma origem e selecionadas na prévia. Uma leitura de cada vez. Conferir destinos e redirecionamentos, excluir endereços locais ou privados, páginas de conta, formulários, ações de alteração e URLs sensíveis. Não encaminhar credenciais. Usar páginas locais somente em testes isolados.
- [x] Manter arquivos de CDN referenciados nas páginas permitidas sem explorar o restante da CDN. Exibir origem, alternativa **Tamanho desconhecido** e motivos de exclusão. Cancelar sem perder os itens anteriores. Não remover parâmetros que distingam arquivos. Respeitar os orçamentos da etapa A4.
- [x] Rodar `cargo test --locked site_search` e `python tests/integration.py site_search`. Esperar `SITE_SEARCH_OK`, duas filhas visitadas uma vez, nenhum ciclo ou destino proibido e nenhum salvamento sem seleção. Rodar o modo `gallery` para conferir a busca já existente.

## Como validar e liberar cada bloco

1. **Base anterior.** Guardar uma cópia do pacote atual e comparar os mesmos cenários antes e depois. O [registro de reprodução](../../compatibilidade/reproducao-0.4.0.md) descreve a etapa de identificação. Validar a transferência em separado.
2. **Regressão local.** Acrescentar os novos modos à seleção de `tests/integration.py` e incluir em `all` os que funcionarem sem internet. Usar o perfil descartável e a chave de teste do projeto. Recompilar com `cargo build --locked --features probe` antes de testar qualquer alteração do app ou da extensão. Rodar os comandos de [desenvolvimento](../../../README.md#desenvolvimento) e `node tests/compatibilidade.cjs` após a criação do arquivo.
3. **Critérios mensuráveis.** Todos os arquivos previstos nas páginas controladas, zero fragmentos oferecidos como vídeos, zero duplicações por URL e formato, zero itens protegidos ou incertos selecionáveis e zero cliques de download na leitura. Verificar que a primeira lista não espera pela consulta de qualidades. Comparar a mediana de cinco aberturas a frio no mesmo PC com a 0.4.0. Investigar aumento superior a 20% antes de liberar.
4. **Compatibilidade real.** Conferir YouTube público, Vimeo incorporado autorizado, Container Design, Flickr e páginas com anexos. Nos modos `media` e `gallery`, conferir as versões encontradas, dimensões e arquivos recebidos. Para vídeo de teste autorizado, usar ffprobe para verificar áudio e vídeo. Os resultados de páginas externas variam. Registrar data, ambiente e falha, sem fixar uma quantidade universal de qualidades.
5. **Privacidade e experiência.** Testar a permissão negada, remoção do acesso, app desconectado, encerramento da observação e descarte dos dados. Conferir os temas e a posição de grupos, seleção e busca em 836 × 525, 1190 × 755 e 1920 × 1080. O diagnóstico copiável não contém URL, nome de aula, identificador, cabeçalhos nem dados da conta.
6. **Distribuição futura.** Atualizar em conjunto `Cargo.toml`, `Cargo.lock` e `firefox/manifest.json`. Verificar o ZIP da extensão, as ferramentas e as licenças com `tests/package.py` em build de produção sem `probe`. Conferir o conector com `tests/installed.py` e a versão carregada em Preferências. Preservar o pacote anterior e o histórico.

**Execução da 0.5.0.** Consulte o [registro de validação](../../compatibilidade/execucao-0.5.0.md) para os testes realizados, resultados e limites. A aula real autenticada ainda precisa de confirmação pelo usuário.
