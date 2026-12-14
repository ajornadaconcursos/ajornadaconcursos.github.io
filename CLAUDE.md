# A Jornada: regras para o Claude neste repositório
Versão 1.0: criado em 14/12/2026 a partir do guia "Núcleo" (aprovado pelo presidente quando o ramo for unido ao main).
Ao mudar uma regra, suba a versão nesta linha com o que mudou e a data.

Empresa do Grupo Romano e Passos (Grupo RP). Site público: ajornadaconcursos.pages.dev
Quem decide: o presidente do grupo. Você escreve, testa e propõe. Quem aprova, publica, envia e paga é ele.

## Antes de mexer
- Leia o que já existe antes de escrever. Faça a menor mudança que resolve.
- Trabalhe sempre num ramo novo. Nunca envie direto para o main: o main é o que vai ao ar.
- Português do Brasil, simples. O presidente não é programador.

## Nunca, sem o ok escrito do presidente
- Publicar (unir ao main, rodar wrangler, subir função no Supabase).
- Enviar mensagem, e-mail ou post para fora.
- Gastar dinheiro ou assinar serviço.
- Apagar arquivo: mova para uma pasta lixeira/ e avise.

## Segurança
- Nenhuma chave secreta no código do site. No navegador só pode a chave pública (anon) do Supabase.
- Toda tabela do Supabase com RLS ligado. Preço e valor sempre conferidos no servidor.
- Senhas e chaves ficam em .env (fora do git) ou nos segredos do Supabase/GitHub.

## Antes de pedir para publicar
1. Kit legal: privacidade, termos, desistência em 7 dias, aviso de armazenamento, CNPJ no rodapé. Nenhum "[PREENCHER]" sobrando.
2. Banca de 5 revisores: hacker, testador (celular 390 px e computador 1280 px, zero erro no console), sênior, acessibilidade, usuário confuso.
3. Dê o veredito LIBERADO, PENDÊNCIA ou BLOQUEADO, com o motivo, e uma nota de 0 a 10. Abaixo de 8, corrija antes de levar ao presidente.

## Verdade
- Nunca invente número, preço, depoimento ou resultado. Sem dado, escreva "sem dado".
- Texto jurídico é rascunho: o presidente valida com advogado.
- Decisão importante vai para o Banco de Criação; aprendizado vai para Lições Aprendidas (via Lis).

## Deste repositório
- O app inteiro está em index.html (2,6 MB). Edite por trecho, nunca reescreva. Há dois </body>: o primeiro fica dentro de um texto de JavaScript.
- Publicação: Cloudflare Pages a partir do main (.github/workflows/cloudflare-pages.yml). Unir ao main é publicar para os alunos.
- O material de estudo é de cada aluno. Nunca compartilhe entre usuários. A IA não treina com os dados dos alunos.
- Planos vendidos pela Kiwify e pela Hotmart. A renovação automática precisa estar escrita perto do botão de compra.
