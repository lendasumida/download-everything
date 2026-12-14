<img src="assets/icon.svg" width="64" height="64" alt="">

# Download Everything

**0.5.0 · Windows x64 · Firefox 142 ou mais recente**

O Download Everything encontra arquivos na página aberta no Firefox ou em um endereço colado no aplicativo. A galeria mostra prévias, tamanhos de imagem quando disponíveis e filtros de formato. A fila reúne downloads iniciados pelo navegador e pelo app.

## O que mudou na 0.5.0

- **Vídeos** mostra também o player incorporado quando a página não oferece um arquivo direto. Uma linha de estado explica a reprodução, o acesso parcial ou um sinal de proteção. Só os arquivos disponíveis entram na seleção.
- **Qualidades do vídeo** ficam na mesma linha quando pertencem ao mesmo player. A busca começa pelo vídeo em reprodução. Ao marcar **Selecionar todos**, entra uma versão por vídeo.
- **Detectar ao reproduzir** acompanha a aba enviada pelo Firefox por até 20 segundos. O app pode pedir acesso específico aos sites dos players. A observação termina ao mudar de página, interromper a leitura ou fechar a conexão.
- **Analisar este link** e **Analisar seleção** estão no menu de contexto do Firefox. Para exportações sob demanda, **Abrir no site** aponta o controle original. A confirmação ocorre no site.
- **Links colados** podem receber atualizações por até oito segundos depois do carregamento. A seleção e os filtros continuam aplicados. **Parar leitura** encerra a atualização.
- **Buscar mais** permite escolher até cinco páginas públicas vinculadas e filtrar por tipo e tamanho. Veja o [plano e as verificações](docs/compatibilidade/execucao-0.5.0.md).

Quando o site troca o botão de um anexo, a seleção anterior desse botão é desfeita. Se você recarregar a aula, retirar o acesso durante a observação ou desconectar o Firefox, analise a aba novamente com `Alt + Shift + D`. Downloads já aceitos continuam sob o controle da fila ou do navegador.

## Navegação e aparência

A barra superior reúne **Explorar**, **Downloads**, a conexão do Firefox e **Preferências**. A ilustração do mar aparece ao abrir o app e ao escolher **Novo link**. O tema segue o Windows até você escolher **Claro** (Sal a 42%) ou **Escuro** (Bruma a 42%). O controle **Reduzir movimento** deixa as transições imediatas.

- A lupa ou `Ctrl + F` abre a busca na mesma linha do título. O botão de filtros ao lado reúne conteúdo, formato, tipo e exibição em grade ou lista.
- Marque os itens de interesse. O contador aparece à direita, junto a **Baixar seleção**, sem deslocar os grupos. O **×** ao lado da contagem desmarca tudo.
- Depois que o pedido é aceito, a galeria continua aberta. Clique em **Ver fila** ou em **Downloads** para acompanhar o progresso. A linha para de ondular durante a pausa e mantém a posição recebida.

## Atualização

O pacote local está em `outputs/0.5.0`. A pasta `video` deve ficar ao lado de `Download Everything.exe`. Conclua os downloads locais, feche a janela antiga e abra o novo executável. O histórico e as preferências permanecem no perfil do Windows.

Se instalou a extensão pelo caminho fornecido pelo app, abra `about:debugging#/runtime/this-firefox` e clique em **Recarregar** no Download Everything. Se o indicador continuar em **Atualizar extensão**, remova apenas a extensão temporária antiga e carregue o ZIP indicado pelo app. Em **Preferências**, confira se o app e a extensão mostram a versão 0.5.0.

Quando o Windows mantém o ZIP aberto, o aplicativo prepara outra cópia, usa a [substituição com backup do Windows](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew) e preserva o caminho de instalação sempre que possível. Se o arquivo estiver bloqueado para substituição, o painel de conexão indica um ZIP com a versão no nome. Nesse caso, carregue esse ZIP pelo botão **Carregar extensão temporária**.

## Primeiro uso

1. Abra **Download Everything.exe** na pasta em que pretende mantê-lo. O aplicativo usa o Microsoft Edge WebView2 Runtime para a interface e a leitura de links. O navegador padrão pode continuar sendo o Firefox.
2. Para analisar um link sem conectar o Firefox, cole o endereço em **Explorar** e clique em **Analisar**. Um link direto também aparece na galeria para você confirmar o download.
3. Para integrar o Firefox, clique em **Conectar Firefox** no aplicativo. Copie o endereço `about:debugging#/runtime/this-firefox` e abra-o na barra de endereços do Firefox.
4. Escolha **Carregar extensão temporária**. No campo de nome do arquivo, cole o caminho do ZIP que aparece no aplicativo e clique em **Abrir**. Mantenha o ZIP compactado.
5. Verifique o indicador **Firefox conectado**. Em uma página comum, pressione **Alt + Shift + D** ou clique no ícone da extensão no menu de extensões do Firefox. Se o acesso à aba já estiver autorizado, também é possível clicar em **Usar aba do Firefox** na tela inicial do app.

Esta edição de teste usa [instalação temporária](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/). Repita os passos 3 e 4 depois de reiniciar o Firefox. A instalação permanente em uma edição comum do navegador exige [assinatura da Mozilla](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/). A assinatura também é possível para distribuição privada.

## Vídeos e materiais da Hotmart

1. Na aula do Firefox, pressione **Alt + Shift + D**. A extensão procura a aba **Materiais** e abre a seção quando possível. A galeria já pode ser usada enquanto os anexos carregam. As novas linhas preservam a seleção. Com **Acompanhar aba**, a extensão procura a seção uma vez por aula e respeita a troca de volta para Descrição. O atalho permite uma nova busca. O resumo indica **Materiais abertos pela extensão** quando a abertura trouxe arquivos.
2. Confira o grupo **Materiais da aula** no topo de Explorar. Os arquivos também entram nos filtros de tipo, como Documentos e Áudios. O tamanho exibido nessa etapa é o informado pela aula.
3. Use a seta de um arquivo ou o botão de baixar o grupo e confirme a quantidade. Mantenha o painel de materiais aberto na aba original. Para um botão sem endereço direto, a extensão verifica se o nome, o tamanho e o botão continuam disponíveis antes de pedir o download pelo próprio site. A fila mostra as transferências iniciadas pelo Firefox.
4. Se a seção demorar a abrir ou a lista vier incompleta, deixe a mesma aula ativa e use **Tentar novamente**. A extensão confere se a aula é a mesma. Se a página exigir interação, abra **Materiais** e repita o atalho. Algumas páginas exigem um clique direto em **Download** no próprio site. O gerenciador acompanha esses downloads também.

Para conferir o vídeo, deixe a aula em primeiro plano no Firefox e pressione **Alt + Shift + D**. No app, escolha **Detectar ao reproduzir** e autorize o site do player no Firefox se desejar. Se a aula já estava tocando, a extensão lê o estado disponível. Se estiver pausada, dê play durante a observação. O acompanhamento contínuo tem um controle próprio.

O aplicativo separa a ausência de um link de vídeo de um sinal de mídia protegida do player. **Diagnóstico da análise** apresenta estados e contagens sem expor URLs, títulos da aula ou dados de conta. Um endereço temporário pode aparecer mesmo em mídia sem proteção. Um aviso de acesso parcial indica que a leitura do quadro foi limitada. O modo de detecção não garante que a aula possa ser salva como arquivo. Para aulas hospedadas no Hotmart Player, alunos podem usar o [acesso offline no celular](https://suportehotmart.zendesk.com/hc/pt-br/articles/10203471099917-Como-acesso-e-utilizo-o-aplicativo-da-Hotmart). Produtores e editores podem usar a [Biblioteca de Vídeos](https://play.hotmart.com/library). O botão **Opções da Hotmart** apresenta as instruções dentro do app.

## Buscar mais e filtrar

O leitor examina a página aberta. Ele reconhece links diretos, arquivos pelo tipo MIME, nomes sugeridos em links, fontes de áudio e vídeo, imagens responsivas, fundos, metadados JSON-LD e anexos de feeds. Para páginas e players conhecidos, inicia a análise de mídia automaticamente. Há regras para endereços de YouTube, Vimeo, Dailymotion, Twitch, SoundCloud, TikTok, Bandcamp, TED, Loom, Streamable, Wistia, Bilibili, Instagram, Facebook, Reddit, X, Mixcloud, Rumble, Brightcove e Vidyard. Reconhecer um endereço não garante que o site disponibilize o arquivo.

- **Buscar mais** mostra as páginas vinculadas elegíveis. Marque de uma a cinco. A busca usa apenas uma camada de links da mesma origem, sem cookies do Firefox e sem seguir redirecionamentos. Arquivos hospedados em outros domínios podem aparecer quando referenciados nas páginas escolhidas. Sites que geram o conteúdo com JavaScript podem exigir a análise da aba no Firefox. O controle de tamanho usa os dados fornecidos pela página. Mantenha **Incluir arquivos com tamanho desconhecido** marcado para ver os demais. **Cancelar busca** conserva as descobertas anteriores.
- **Só esta página** consulta a galeria pública com [gallery-dl](https://codeberg.org/mikf/gallery-dl) e, quando ainda não há um player identificado, tenta a página com o [extrator genérico do yt-dlp](https://github.com/yt-dlp/yt-dlp/wiki/FAQ). A busca usa o endereço da análise atual, pausa o acompanhamento e pode ser cancelada. Não importa cookies e não inicia downloads de arquivos automaticamente. A galeria adicional é limitada a 80 imagens por consulta. O app não tenta baixar playlists inteiras. Quando não há páginas vinculadas elegíveis, **Buscar mais** usa diretamente essa busca na página atual.
- **Busca ampliada** mostra as descobertas novas ou atualizadas. Para voltar à lista completa, escolha **Todos os itens**. Use **Só conteúdo** para ocultar elementos técnicos, ícones e miniaturas, ou **Recursos e ícones** para isolá-los. O campo de busca aceita nomes, formatos, medidas e o domínio de origem. Em **Materiais da aula**, a seleção em lote abrange os anexos exibidos.
- O [painel de vídeo do IDM](https://www.internetdownloadmanager.com/register/new_faq/video5.html) inspirou a observação durante a reprodução. A escolha das páginas segue a separação entre [alcance da busca](https://www.internetdownloadmanager.com/support/idm-grabber/wheretosearch.html) e [filtros de arquivo](https://www.internetdownloadmanager.com/support/idm-grabber/filters.html) do Grabber.
- Os filtros e a seleção em lote têm como referências [LinkGrabber do JDownloader](https://support.jdownloader.org/en/knowledgebase/article/linkgrabber-filters-and-views) e [DownThemAll!](https://addons.mozilla.org/en-US/firefox/addon/downthemall/). A identificação de players e de mídia carregada pelo navegador segue o fluxo de ferramentas como [Video DownloadHelper](https://downloadhelper.net/). As regras do app são próprias.

## O que usar em cada página

| Situação | Primeiro passo | Como conferir o resultado |
| --- | --- | --- |
| Aula com acesso pela conta | Na aba do Firefox, use **Alt + Shift + D**. | Abra **Materiais da aula**. Se a lista demorar, continue usando os outros grupos. |
| Página pública com vídeo ou áudio | Cole o link e clique em **Analisar**. | Confira os grupos **Vídeos** e **Áudios**. Se o player estiver incorporado em outro site, use **Buscar mais** na página pública. |
| Galeria pública de fotos | Clique em **Buscar mais** e, se houver a lista de páginas, em **Só esta página**. | O filtro **Busca ampliada** destaca as novas fotos e resoluções. |
| Miniatura encontrada em uma busca | Abra a prévia e use **Buscar tamanhos na origem** quando disponível. | No seletor, compare as medidas e escolha a versão desejada antes de baixar. |
| Arquivo que aparece após interação | Ative **Acompanhar aba** e volte ao Firefox. | Expanda o item ou inicie a reprodução. Para um download comum, confira a fila em **Downloads**. |
| Página com muitos ícones e scripts | Selecione **Só conteúdo**. | Use o filtro de formato ou o campo de busca. **Todos os itens** restaura a lista. |

Nos testes da versão 0.5.0, o app identificou 16 opções de vídeo em MP4 e WebM no [vídeo público da Blender Foundation](https://www.youtube.com/watch?v=aqz-KE-bpKQ), baixou a versão MP4 de 144p com áudio e encontrou dez tamanhos de uma foto da [Container Design](https://containerdesign.com.br/como-escolher-o-container-certo/). A demonstração [incorporada do Vimeo](https://github.com/vimeo/player.js) retornou quatro opções de vídeo. A busca ampliada recuperou uma [foto da NASA no Flickr](https://www.flickr.com/photos/nasacommons/9460188482). Os resultados dependem dos arquivos que cada site disponibiliza no momento da análise.

## Galeria e downloads

- **Acompanhar aba** é opcional. Com o Firefox conectado, clique em **Acompanhar aba** na tela inicial ou na barra acima dos grupos. Na página que se abrir, clique em **Ativar nesta sessão** e autorize a leitura dos sites. Volte à aba desejada. A galeria acompanha a navegação sem trazer a janela para a frente a cada troca. O acompanhamento termina ao desligar o botão, iniciar a análise de um link, usar Buscar mais, abrir uma prévia, marcar arquivos ou fechar o aplicativo.
- **Grupos** reúnem vídeos, áudios, imagens, banners e fundos, documentos, compactados, legendas e outros arquivos. Miniaturas, ícones, fontes, estilos, scripts, dados e a página HTML têm seções próprias. Clique no cabeçalho para abrir ou fechar. Para marcar uma seção, use a caixa da linha do grupo. Se houver só um grupo, use **Selecionar todos**. As contagens consideram famílias de arquivos.
- **Tamanhos e qualidades** ficam no cartão e na prévia. A maior versão identificada vem primeiro. A lista reúne os tamanhos declarados pelo site, incluindo `srcset`, `picture`, links para a imagem original e dados da busca de imagens. Se houver uma página de origem identificada, use **Buscar tamanhos na origem**. A leitura compara endereços e, se necessário, amostras da foto com até oito candidatas da página. Cópias ambíguas permanecem separadas.
- **Seleção** permite combinar categorias. Selecionar todos vale para o filtro atual, incluindo grupos fechados. O lote usa uma versão de cada arquivo e informa se há itens fora do filtro ou recursos técnicos. Clique na miniatura para ver a imagem na prévia lateral, se houver espaço. Clique na imagem da prévia para ampliá-la. Vídeos e áudios diretos compatíveis também podem ser reproduzidos.
- **Vídeos** podem ser identificados na aba ou por endereço. O app usa [yt-dlp](https://github.com/yt-dlp/yt-dlp), Node.js e [FFmpeg](https://ffmpeg.org/) para consultar qualidades de áudio e vídeo, processar HLS e DASH e combinar vídeo com áudio. Arquivos processados, imagens adicionais da origem e mídia incorporada vão para as pastas do aplicativo. Na Hotmart, ative o acompanhamento antes de tocar a aula e confira os anexos e os vídeos disponíveis. O [player da Hotmart](https://hotmart.com/pt-br/player) pode exigir proteção de conteúdo. Nenhuma sessão ou chave é transferida para o processador.
- **Downloads por link** são gravados em `Downloads\Download Everything`, separados por tipo. Altere a pasta em **Preferências**. A fila executa até três transferências locais simultâneas. Se o servidor aceitar intervalos e fornecer um identificador da versão do arquivo, a retomada aproveita a parte já baixada. Caso contrário, a transferência pode reiniciar. Nomes repetidos recebem um sufixo.
- **Downloads do Firefox** aparecem quando o navegador inicia uma transferência normal, mesmo se a janela do gerenciador estiver fechada. O Firefox continua responsável pelos dados, pasta, sessão, alertas e confirmações. O app solicita pausa, retomada e cancelamento pela [API de downloads](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads). O suporte à retomada depende do Firefox e do servidor.
- **Fechamento** minimiza a janela enquanto a fila local estiver ativa ou pausada. Conclua ou cancele os downloads locais antes de sair. O histórico mantém até 150 downloads concluídos. Limpar o histórico do app preserva os arquivos e o histórico do navegador.
- **Atalhos do app** incluem `Ctrl + L` para abrir o campo de endereço, `Ctrl + F` para buscar na galeria ou na fila e `Esc` para fechar a busca, dispensar uma prévia ou cancelar uma análise.

## Alcance e privacidade

O detector começa pela página escolhida. A busca em páginas vinculadas é opcional e consulta uma página por vez. Ele lê imagens responsivas, capas, links de arquivo, fontes, planos de fundo, SVG independente, metadados estruturados, legendas e players. No modo automático, acompanha a aba, os quadros com permissão e o [tipo das respostas de rede](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/onResponseStarted). A extensão usa URL, tipo e nome sugerido, sem gravar os cabeçalhos. Uma mudança da aba limpa a lista temporária de respostas. Há limites de 4.000 entradas antes do agrupamento, 20 endereços de players, 85 mil elementos, 18 mil inspeções gerais de estilo e limites de tamanho por mensagem. O app processa tipos selecionados de mídia e fontes em base64 com até 1,2 milhão de caracteres por endereço.

O leitor de links usa um perfil privado separado do Firefox. Para páginas com login, prefira a extensão. Arquivos diretos podem usar a sessão do Firefox. Prévias e consultas de qualidade fazem conexões próprias e podem falhar quando o site exige login, restringe a origem, altera o formato dos dados ou expira o link. Páginas internas, abas privativas, fluxos ao vivo e DRM não são suportados. Um endereço temporário `blob:` requer uma fonte de mídia identificável. A galeria não percorre todos os links de navegação do domínio.

O conector usa [Native Messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) e um canal local do Windows. A extensão envia ao app endereço, título, links candidatos e dados de mídia da página analisada e os metadados dos downloads monitorados. O app não exporta cookies do Firefox. As prévias fazem requisições aos sites de origem. O programa não tem servidor de telemetria.

O primeiro uso prepara o conector na chave `HKCU\Software\Mozilla\NativeMessagingHosts\br.download_everything.firefox`. O ZIP, as preferências, o histórico e os dados do WebView2 ficam em `%LOCALAPPDATA%\DownloadEverything`. O histórico guarda nome, tamanho, horário, origem e, nos downloads locais, o caminho final. Os links da galeria não entram no histórico. Para desconectar, desative a integração em **Preferências** e remova a extensão do Firefox. Ao mover o executável, feche a cópia anterior e abra a nova para atualizar o caminho.

## Desenvolvimento

O núcleo, a fila e o conector usam Rust 2024, Tokio, Reqwest, Tao, Wry e WebView2. A interface local usa HTML, CSS e JavaScript com ícones [Lucide](ui/Lucide-LICENSE.txt). A extensão é uma WebExtension Manifest V3. O detector em `firefox/scan.js` atende os dois modos. O módulo `firefox/materials.js` reconhece botões de materiais na Hotmart somente pelo Firefox. A referência ao botão permanece na aba. O build incorpora os arquivos da interface e o ZIP da extensão ao executável.

Em `firefox/lesson.js`, o leitor reconhece a relação entre o botão e o painel de Materiais em `#lesson-tabs`. A ativação por Enter segue o [componente Tabs do Radix](https://github.com/radix-ui/primitives/blob/main/packages/react/tabs/src/tabs.tsx#L176-L204). A extensão envia os novos anexos com o identificador da análise original. O app descarta atualizações de uma página anterior. O teste `radix` monta o componente React em uma página local, verifica a troca de seção e mede a primeira lista ao abrir o gerenciador fechado. As dependências desse teste ficam fora do pacote instalado.

Use Rust estável com o alvo MSVC x64, Visual Studio Build Tools e SDK do Windows. No PowerShell, execute os comandos abaixo a partir da raiz do projeto.

```powershell
cargo fmt --all -- --check
cargo test --locked
cargo clippy --locked --all-targets --all-features -- -D warnings
$env:RUSTFLAGS = '-C target-feature=+crt-static'
cargo build --locked --release --target x86_64-pc-windows-msvc
```

Após o build, coloque a pasta `video` do pacote ao lado do executável para habilitar as qualidades de vídeo. Os componentes e versões ficam em `outputs/0.5.0/video/Componentes.txt`. A pasta contém gallery-dl.exe 1.32.22, yt-dlp.exe 2026.12.12, node.exe 26.13.1 e a versão compartilhada LGPL do FFmpeg N-129980-g60a52807d7 com ffmpeg.exe, ffprobe.exe e as DLLs da pasta bin. Preserve os avisos e as licenças. O empacotador `python tests/package.py` verifica o executável de distribuição, o ZIP incorporado e os arquivos auxiliares já preparados na pasta de saída.

O teste `python tests/integration.py design`, incluído em `all`, usa o WebView2 do Windows. Mede a posição da lista ao marcar e desmarcar arquivos, verifica a interrupção da divisória cinza sob a onda e confere a busca, os filtros, a prévia e o movimento reduzido. A rotina `manual` compara o avanço visual com os bytes recebidos e verifica a pausa e a retomada.

O executável de distribuição fica em `target\x86_64-pc-windows-msvc\release\download-everything.exe`. As opções `--extract-extension`, `--register` e `--unregister` extraem o ZIP, ativam e desativam a integração do usuário, respectivamente.

Para reproduzir a validação em um perfil descartável do Firefox, use o build de teste, que tem uma chave de registro própria e grava dados somente em sua pasta de teste. Os testes de avisos e anexos usam aulas simuladas, inclusive botões que só geram o arquivo no clique. A página local é criada por `tests/integration.py`. O teste automatiza a autorização opcional somente no perfil criado pelo WebDriver.

```powershell
cargo build --locked --features probe
npm.cmd install --prefix .tools/radix-test --ignore-scripts --no-audit --no-fund --save-exact react@19.3.1 react-dom@19.3.1 "@radix-ui/react-tabs@1.2.4" esbuild@0.28.2
python -m pip install --target .tools\py selenium
& .\.tools\py\selenium\webdriver\common\windows\selenium-manager.exe --browser firefox --driver geckodriver --cache-path .tools/selenium-cache --avoid-stats --avoid-browser-download
node tests/scanner.cjs
node tests/compatibilidade.cjs --bench
python tests\upgrade.py
python tests\integration.py all
npx.cmd --yes web-ext@10.10.0 lint -s firefox
```

Para repetir os cenários com a compilação otimizada, use a mesma preparação do Firefox e do teste Radix. Mantenha a cópia de teste na pasta isolada. O último comando recompila a versão de distribuição sem os recursos de teste.

```powershell
$env:RUSTFLAGS = '-C target-feature=+crt-static'
cargo build --locked --release --target x86_64-pc-windows-msvc --features probe
if ($LASTEXITCODE) { throw 'Falha na compilação de teste.' }
New-Item -ItemType Directory -Force -Path 'target/isolated release/video' | Out-Null
Copy-Item -LiteralPath 'target/x86_64-pc-windows-msvc/release/download-everything.exe' -Destination 'target/isolated release/Download Everything.exe'
Copy-Item -Path 'outputs/0.5.0/video/*' -Destination 'target/isolated release/video'
python tests/integration.py --release all
cargo build --locked --release --target x86_64-pc-windows-msvc
```

Para a conferência opcional com acesso à internet, copie a pasta `video` para `target/debug/video` e execute `python tests/integration.py media`. Esse teste gera HLS e DASH locais, compara uma miniatura com a página pública da Container Design, enumera as qualidades de um vídeo aberto da Blender Foundation e baixa a versão MP4 de 144p. O ffprobe verifica imagem e som. Use `all` antes de `media`, pois o teste manual limpa os downloads de teste. O modo `vimeo` verifica as qualidades do exemplo oficial de player incorporado, sem baixar o vídeo. O modo `gallery` verifica a busca ampliada, o cancelamento e uma foto pública da NASA no Flickr. Execute os modos de rede separadamente, depois de all. Os testes automatizados de Hotmart usam páginas locais com abertura sob demanda, botões de download, troca de aula e uma indicação simulada de proteção.
