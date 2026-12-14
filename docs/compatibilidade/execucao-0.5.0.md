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
