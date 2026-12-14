# Melhorias de compatibilidade na versão 0.5.0

[Diagnóstico](diagnostico-0.4.0.md) · [Plano detalhado](../superpowers/plans/2026-12-14-compatibilidade.md)

## Ordem de execução

| Entrega | Mudança observável | Verificação para avançar |
|---|---|---|
| 1. Player | Exibir o que está tocando mesmo sem link de arquivo | Um player e três materiais, somente três anexos selecionáveis |
| 2. Reprodução | Detectar por até 20 segundos na aba autorizada | Funciona antes e depois do play, para na troca de aula, mantém o PDF marcado |
| 3. Fontes | Explicar resultados por player e preservar fontes independentes | Nenhum arquivo protegido ou ambíguo selecionável |
| 4. Prioridade | Preservar mídia e anexos em páginas grandes | O mesmo vídeo aparece se chegar primeiro ou depois de 900 imagens |
| 5. Tipos | Corrigir arquivos e transmissões sem extensão | DOCX e XLSX reconhecidos, HLS e DASH não oferecidos como MP4 |
| 6. Links manuais | Acrescentar arquivos que chegam depois | PDF tardio visível sem recarregar a lista |
| 7. Ações do navegador | Analisar um link ou uma seleção específica | Nenhum clique ou envio de formulário durante a leitura |
| 8. Páginas vinculadas | Consultar até cinco páginas públicas escolhidas pelo usuário | Sem explorar outros domínios, sem duplicatas, com cancelamento |

## Verificação e distribuição

Manter a 0.4.0 disponível. Executar as provas de regressão em perfil descartável do Firefox. Medir cinco aberturas pelo atalho antes e depois. Conferir o WebView2 nos três tamanhos de janela do estudo visual. Revisar a integração entre a extensão, a galeria e o núcleo Rust antes de empacotar o executável sem recursos de teste. Registrar quais serviços foram de fato verificados, distinguindo aulas simuladas de uma aula real autenticada.

## Registro da execução em 14 de dezembro de 2026

Windows x64, WebView2, Firefox 162.0 em um perfil descartável. O [plano técnico](../superpowers/plans/2026-12-14-compatibilidade.md) contém o contrato das oito etapas. A [referência do IDM](diagnostico-0.4.0.md) orientou a observação durante o play, o menu de contexto e a escolha das páginas. A extensão mantém a permissão contínua opcional.

### Comportamento conferido

- **Aula simulada.** Um quadro conhecido sem acesso aparece em Vídeos. Com um player e três anexos, Selecionar todos inclui dois PDFs e um MP3. O teste com Radix abriu Materiais sem iniciar downloads. No teste de transferência, os três arquivos conferiram byte a byte. A troca de aula descartou o evento e os comandos anteriores. A aula autenticada do usuário ficou fora do teste.
- **Reprodução.** A extensão detectou o vídeo já em andamento, a autorização recusada e depois concedida ao quadro de outra origem e o vídeo criado após o atalho. A seleção anterior permaneceu marcada. A observação de 20 s e o acompanhamento contínuo têm controles diferentes. O relatório individual inclui apenas o estado escolhido, além do resumo da análise.
- **Arquivos.** No Firefox, um anexo chegou no início do carregamento, antes da primeira inspeção do documento. O vínculo usa o [identificador do documento na resposta](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/onResponseStarted) e o [identificador retornado pela inspeção](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript). Quando a origem não pode ser confirmada, o registro antecipado é descartado. A exportação CSV só enviou a requisição depois da confirmação no site.
- **Link colado.** PDF tardio, planilha e vídeo sem extensão apareceram. A resposta de login com nome de PDF ficou fora dos documentos. Trocar o endereço interrompeu a leitura anterior.
- **Páginas vinculadas.** A prévia não abriu as páginas. Cada uma das duas filhas escolhidas foi consultada uma vez. Foram encontrados quatro documentos novos, inclusive arquivos com o mesmo nome e parâmetros diferentes. A consulta ignorou o redirecionamento externo e o ciclo. O cancelamento preservou os resultados e a seleção.
- **Interface.** Conferidos os temas Sal e Bruma, a busca à esquerda da lupa, a posição da seleção, a navegação, o progresso pausado e a prévia com 16 tamanhos em janela mínima. A suíte usa 836 × 525, 1190 × 755 e 1920 × 1080.

### Sites e arquivos de teste

- [YouTube, vídeo da Blender Foundation](https://www.youtube.com/watch?v=aqz-KE-bpKQ) apresentou 16 opções de vídeo, de 144p a 2160p em MP4 e WebM. FFprobe confirmou vídeo e áudio na opção MP4 de 144p e nas amostras HLS e DASH locais de 240p.
- [Demonstração oficial incorporada do Vimeo](https://github.com/vimeo/player.js) apresentou quatro opções de vídeo. O teste encerrou a consulta sem solicitar transferência.
- [Container Design](https://containerdesign.com.br/como-escolher-o-container-certo/) apresentou dez tamanhos de foto, com o original de 2000 × 1500 primeiro. [NASA no Flickr](https://www.flickr.com/photos/nasacommons/9460188482) entregou uma foto de 1024 × 1024, conferida no arquivo salvo.
- A disponibilidade depende do site, da conta e da data. Um player pode aparecer sem nenhum arquivo disponível. Para aulas hospedadas no Hotmart Player, veja o [modo offline oficial](https://suportehotmart.zendesk.com/hc/pt-br/articles/10203471099917-Como-acesso-e-utilizo-o-aplicativo-da-Hotmart).

### Casos adicionais da revisão

| Situação reproduzida | Comportamento esperado e verificado |
|---|---|
| Um MP4 aparece e outra fonte do mesmo player informa proteção ou acesso negado | As opções desse player saem da seleção. As consultas restantes dele são canceladas. Um vídeo com origem independente e os materiais permanecem disponíveis. |
| Um quadro redireciona e o endereço inicial permanece na página | Se houver restrição, um endereço parcial sem vínculo confirmado fica fora da consulta. |
| O Firefox perde acesso durante a leitura ou se desconecta | A galeria vinculada à aba expira. A recusa de uma permissão ainda opcional preserva os materiais já autorizados. |
| O navegador recarrega a mesma URL ou substitui um quadro | O novo documento recebe outra identidade. Uma resposta atrasada do anterior não restabelece o download. |
| Dois PDFs têm nome e tamanho iguais | A seleção segue o botão original ao reordenar. A substituição desse botão desfaz a marcação correspondente. |
| A página continua mudando | A primeira leitura mantém o prazo. Com uma leitura em andamento, as mudanças aguardam juntas a próxima. |
| O vídeo em reprodução chega depois de 20 incorporações | A reprodução tem prioridade tanto na retenção quanto na ordem das consultas. |
| O servidor identifica uma transmissão sem extensão | O leitor substitui a hipótese de MP4 pela transmissão confirmada, inclusive ao atingir o limite de fontes. |
| Há arquivo direto e qualidades de transmissão do mesmo player | O grupo Vídeos apresenta uma escolha de versão e a seleção em lote leva uma só. |
| O servidor envia HTML com nome de PDF | O leitor recusa a resposta direta e a fila local interrompe a transferência antes de gravar o PDF. O caso de controle usa um PDF verdadeiro sem extensão na URL. |
| O nome sugerido contradiz o formato | Os leitores rejeitam incompatibilidades como PDF com nome DOCX. A tabela compartilhada mantém equivalências como JPG e JPEG. |

### Desempenho e limites

As cinco aberturas a frio da 0.4.0 tiveram mediana de 0,81 s até a galeria e 2,62 s até os anexos. Na 0.5.0, foram 0,82 s e 2,66 s. O teste segura os anexos por 2,4 s e consulta o estado em intervalos de 0,1 s. As diferenças ficaram abaixo de um intervalo de medição. Os resultados locais não demonstram alteração de velocidade perceptível em outros sites ou equipamentos. O ensaio em Node com 18 mil imagens, um PDF e um vídeo preservou os dois itens prioritários em nove leituras. A mediana local foi 54,39 ms, sem rede nem renderização.

O leitor manual acompanha mudanças por até 8 s após o carregamento. A galeria limita o inventário a 4 mil itens antes do agrupamento, com até 900 respostas, 32 players e 20 fontes. A exploração opcional considera até 120 links candidatos, no máximo cinco páginas marcadas, uma camada, uma leitura de cada vez, 8 s por página e 2 MiB de HTML por resposta. O leitor usa [resolução de endereços do cliente HTTP](https://docs.rs/reqwest/latest/reqwest/struct.ClientBuilder.html#method.resolve_to_addrs) para manter os endereços validados e rejeita redirecionamentos. A exploração adicional processa HTML estático. A aba do Firefox continua sendo o caminho indicado para conteúdo interativo.

### Atualização no Firefox

O aplicativo mantém a pasta da versão anterior para recuperação nesta instalação. A atualização do conector conserva o caminho do ZIP se o Windows permitir a substituição. O teste com o ZIP mapeado inclui duas atualizações seguidas e uma cópia anterior em uso. Quando o próprio ZIP está com bloqueio exclusivo, o aplicativo fornece o caminho alternativo indicado em **Atualizar extensão**.

### Reprodução dos testes

A validação inclui 44 testes de Rust, formatação, Clippy com avisos tratados como erros, os dois conjuntos de testes da extensão em Node e a validação do Firefox com web-ext. O ensaio de atualização usa `python tests/upgrade.py` com o executável de teste na pasta de depuração.

Siga [Desenvolvimento](../../README.md#desenvolvimento). A suíte local percorre 13 cenários com `python tests/integration.py --release all` e os testes de serviços externos usam os modos `media`, `vimeo` e `gallery`. A compilação de teste com `probe` fica separada do executável distribuído. A verificação do pacote usa `python tests/package.py`. Depois de registrar o executável, `python tests/installed.py` confere o destino do Firefox e os componentes locais.
