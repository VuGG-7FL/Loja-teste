# Sistema de Vendas — Lokness Informática

Loja online da Lokness Informática (conserto de celulares no RJ) para vender acessórios de celular e outros produtos.

## O que tem

- Vitrine estilo marketplace inovador, com busca, categorias, ofertas e movimentação diferenciada
- Carrinho e fechamento de pedido com Pix, débito, crédito ou dinheiro
- Retirada ou entrega, com envio do pedido para o WhatsApp da loja
- Painel ADM com login por senha (guardada com hash, nunca em texto puro)
- Cadastro de produtos com foto, preço e estoque
- Conferência de pagamento anti-golpe: nenhuma venda conta como recebida antes da confirmação de que o dinheiro caiu
- Preços e estoque conferidos no servidor, com proteção contra venda duplicada da última unidade

## Estrutura

- `client/` — interface da loja (React + TypeScript)
- `server/` — ações do servidor (pedidos, produtos, configurações, login ADM)
- `drizzle/` — migrações do banco de dados

## Observação

Este projeto foi criado e roda no ambiente de Spaces do Muse; algumas dependências em `package.json` apontam para pacotes locais desse ambiente. O código está publicado aqui para registro e estudo do projeto, que será retomado em janeiro de 2027.
