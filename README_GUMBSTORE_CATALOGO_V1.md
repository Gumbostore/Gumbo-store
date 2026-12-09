# GUMBSTORE — atualização do catálogo (lote 1)

Este pacote contém somente os arquivos alterados para iniciar a conversão da antiga loja para catálogo digital.

## Arquivos incluídos
- `index.html` — marca GUMBSTORE, cabeçalho sem menu hambúrguer, FAQ simplificado, canal oficial, checkout sem coleta de dados pessoais e botão de avaliação pública.
- `app.js` — novo fluxo de Pix com aviso de conferência manual, cópia da lista do pedido e submissão de avaliações públicas.
- `cart.js` — identificação do pedido como GUMBSTORE.
- `styles.css` — ajustes visuais e faixa horizontal de categorias/raridades.
- `admin.html` — atalhos antigos de pagamentos, atendimento, entrega e anúncios ocultos; pedidos apresentados como histórico sem botões operacionais de confirmação/entrega.
- `supabase_gumbstore_catalog_checkout_reviews.sql` — migração para baixa de estoque ao clicar em “Já fiz o Pix” e avaliação pública.

## Aplicação
1. Faça backup do projeto atual e do banco Supabase.
2. Substitua no projeto publicado apenas os arquivos do pacote, mantendo os demais assets e arquivos existentes.
3. No Supabase SQL Editor, execute `supabase_gumbstore_catalog_checkout_reviews.sql` uma única vez.
4. Não execute novamente `supabase_v32_7_stock_schema.sql`: essa migração antiga contém inicialização que pode zerar o estoque.
5. Teste primeiro com produtos de teste e quantidades pequenas.

## Regra de pagamento e estoque
- Criar pedido: reserva as unidades, conforme os gatilhos V32.7 já instalados.
- Cliente clicar em “Já fiz o Pix”: converte a reserva em baixa física do estoque e muda o pedido para `awaiting_verification`.
- O registro em `payments` continua pendente. O clique do cliente **não** confirma o recebimento do Pix.
- A RPC é transacional e idempotente para não descontar duas vezes o mesmo pedido.
- O cliente copia a lista e envia lista + comprovante no TikTok oficial: https://www.tiktok.com/@gumbostoreofc

## Avaliações
- Visitantes podem enviar nota, comentário e @ TikTok sem pedido entregue.
- A avaliação entra como `pending` e só aparece publicamente após aprovação no painel.

## Verificações feitas
- `node --check app.js`.
- Verificação de sintaxe do JavaScript inline de `admin.html`.
- Integridade do ZIP após empacotamento.

## Limitações desta entrega
- O pacote ainda precisa ser testado no navegador e contra o projeto Supabase real; isso não pode ser confirmado apenas pela análise local.
- As antigas RPCs e tabelas de anúncios/entrega/pagamento não foram apagadas do banco. A interface foi escondida/desacoplada sem excluir históricos nem executar `DROP FUNCTION` destrutivo.
- O painel continua usando a estrutura administrativa antiga por baixo; esta etapa remove os acessos visíveis aos módulos que deixaram de fazer parte do fluxo, mas não é uma refatoração completa do JavaScript administrativo.

## Itens que ainda exigem uma segunda etapa
- Separar e conectar visualmente os controles de desconto FTF e MM2 no painel; esta etapa preserva os descontos existentes, mas não recria esses controles.
- Remover fisicamente o código legado de anúncios, entrega e pagamentos depois de auditar todas as dependências do painel e do banco. Nesta etapa os atalhos ficam ocultos para evitar chamadas antigas, sem apagar tabelas, registros ou RPCs.
- Fazer o teste integrado no navegador e no Supabase real, inclusive concorrência de dois pedidos pelo último item.
