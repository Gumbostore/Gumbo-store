# GUMBO STORE V32.7 — polimento visual e divisão por jogo

## O que mudou
- Estado vazio da vitrine e do painel: “Nenhum item encontrado”, com identidade azul.
- Seletores FTF/MM2 do catálogo com identidade azul.
- Filtros de eventos FTF permanecem ocultos no catálogo MM2.
- Painel de produtos com filtros Todos / Flee the Facility / Murder Mystery 2.
- Promoções globais independentes por jogo (percentual, ativação e evento FTF; percentual e ativação MM2).
- Notificações no topo, com alto contraste amarelo/azul-claro e borda iluminada.
- Botões de retorno/loja com acabamento azul moderno.
- Cache local dos anúncios sincronizado ao carregar/editar anúncios no painel, para preservar a exibição após atualizar a vitrine.

## Ordem obrigatória de publicação
1. No Supabase SQL Editor, execute `supabase_v32_7_promocoes_por_jogo.sql` uma única vez. Ele adiciona as colunas por jogo, migra a promoção antiga para FTF e atualiza o cálculo do checkout e as configurações públicas.
2. Publique os arquivos deste ZIP no GitHub, substituindo os arquivos atuais e mantendo os demais arquivos e imagens.
3. Abra a loja e o painel com atualização forçada do navegador.

A promoção individual de cada produto continua tendo prioridade sobre a promoção global daquele jogo.
