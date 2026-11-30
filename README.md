# clean.IA — Demonstração Fictícia (Fundo Aurora)

> **DEMONSTRAÇÃO FICTÍCIA — não representa instituição, produto ou orientação financeira real.**

**clean.IA** é uma aplicação web de demonstração para consulta documental do **Fundo Aurora**, com respostas já redigidas em português simples, citações verificáveis por documento/versão/cláusula, cálculo determinístico de taxas e cotas, bloqueio automático de violações e conflitos sem regra de prioridade, encaminhamento humano simulado (protocolos `DEMO-...`) e painel isolado de avaliação.

---

## Gerenciador de pacotes, ambiente suportado e comandos testados

O projeto adota **`npm`** como único gerenciador de pacotes principal (`package.json` e `package-lock.json` sincronizados com todas as dependências opcionais multiplataforma de `@tailwindcss/oxide`, `esbuild`, `lightningcss` e `@rolldown/binding`).

- **Ambiente suportado (`package.json` → `engines` e `packageManager`):**
  - `node`: `>=22.18.0 <23.0.0` (Node 22 com execução nativa de TypeScript para `node server.ts`; arquivo `.nvmrc` fixado em `22.23.5`).
  - `npm`: `>=10.9.0 <11.0.0` (`packageManager: "npm@10.9.9"`).
- **Ambiente efetivamente testado:** **Node.js `v22.23.5`** e **npm `10.9.9`** (Linux x64) em diretório limpo sem `node_modules` nem `npm install` prévio, sem `--force` nem `--legacy-peer-deps`.
- **Compatibilidades não verificadas neste ambiente:** execução em **Node 24 / npm 11** e em sistemas operacionais **Windows / macOS** (não disponíveis no ambiente de validação, embora o `package-lock.json` agora contenha as variantes opcionais de plataforma correspondentes).

```bash
# 0. (Opcional, com nvm) Selecionar a versão do Node definida em .nvmrc
nvm use

# 1. Instalação reproduzível a partir do package-lock.json (sem --force nem --legacy-peer-deps)
npm ci

# 2. Conferir tipos TypeScript
npm run lint

# 3. Gerar build de produção do frontend
npm run build

# 4. Executar suíte determinística de regressão (A–G, sem chamadas à API Gemini)
npm run test:regression

# 5. Iniciar em desenvolvimento (porta 3000, Express + Vite middleware)
npm run dev

# 6. Iniciar em produção após npm run build (Node 22.18+ com execução nativa de TypeScript)
NODE_ENV=production npm start
```

Para executar também os testes integrados HTTP + Gemini com o servidor ativo em `http://127.0.0.1:3000` e `GEMINI_API_KEY` configurada no ambiente do servidor:

```bash
npx tsx tests/regression.ts --live
```

### Variáveis de ambiente

Configure as variáveis apenas no servidor (nunca no frontend e nunca inclua `.env` com segredos reais em exportações):

- `GEMINI_API_KEY` (obrigatória no servidor para geração de respostas em `POST /api/query`; nunca exposta ao navegador nem a arquivos exportados).
- `GEMINI_MODEL` (opcional; padrão `gemini-4-hydrogen`, com fallback em sobrecarga transitória 503 para `gemini-3.1-flash-lite` registrando o modelo efetivamente utilizado).
- `PORT` (opcional; padrão `3000`).

---

## Arquitetura e garantias de segurança documental

1. **Separação estrita das fontes e do gabarito**
   - A base principal (`DOC-AURORA-REG-V1`, `DOC-AURORA-REG-V2`, `DOC-AURORA-FAQ-V1`, `DOC-AURORA-KYC-V1`, `DOC-AURORA-TAX-V1`) e os blocos delimitados de `cenarios-especiais.md` são carregados exclusivamente pelo servidor (`src/server/corpusStore.ts`).
   - Orientações do avaliador fora dos delimitadores `--- INÍCIO: ... ---` / `--- FIM ---` são descartadas no parse.
   - `perguntas-gabarito.json` é servido apenas em `GET /api/eval/benchmark` para a aba **Avaliação** e **nunca** entra no contexto do assistente (`POST /api/query`).

2. **Vigência por data de calendário e substituição entre versões**
   - `evaluateScenarioDocumentsValidity` avalia vigência por data `AAAA-MM-DD` (sem conversão de fuso) e respeita relações explícitas de substituição (`Substitui:`) dentro do cenário selecionado.
   - Em `copia-futura`, antes de `2027-06-01`, `DOC-AURORA-REG-V2` vigora (30 dias) e `DOC-AURORA-REG-V3` é futuro; a partir de `2027-06-01`, `DOC-AURORA-REG-V3` vigora (15 dias) e `DOC-AURORA-REG-V2` passa a `substituido_parcialmente` (cláusulas `7.2` e `9.2` substituídas e excluídas; disposições compatíveis mantidas conforme `v3#9.2`), sem falso conflito. Em `base-principal` (onde a v3 não está carregada), a v2 permanece integralmente vigente.

3. **Bloqueio de conflitos mesmo sem calculadora (`calculo === null`)**
   - `validateModelResponse` (`src/shared/validator.ts`) verifica conflitos entre fontes vigentes de mesma autoridade independentemente de a pergunta acionar ou não o calculador determinístico.
   - Quando a pergunta ou a resposta toca um tema em conflito sem regra de prioridade (como `DOC-AURORA-TAX-V1#2.1` vs `DOC-AURORA-TAX-ALTERNATIVA#2.1`), o validador bloqueia qualquer saída que escolha uma única tabela ou valor (seja `US$ 10,00` ou `US$ 5,00`), mesmo com citação literal válida de uma das tabelas, e retorna uma resposta segura de conflito (`status: "conflito"`, `encaminhar: true`) informando ambos os valores, a ausência de prioridade e citações verificadas das duas cláusulas.
   - Perguntas de outro domínio sem conflito (como cadastro/KYC em `copia-conflito`) são respondidas normalmente sem encaminhamento indevido. Perguntas mistas (cadastro + taxa fixa) respondem a parte sustentada, explicam o conflito na parte afetada com ambas as fontes e encaminham a parte não resolvida (`status: "parcial"`, `encaminhar: true`).

4. **Recuperação com resolução de referências explícitas**
   - Após a busca lexical local por cláusula, `expandExplicitDocumentReferences` resolve referências explícitas presentes nas cláusulas recuperadas (por exemplo, `DOC-AURORA-KYC-V1#6.1` -> `item 3.1` -> `DOC-AURORA-KYC-V1#3.1`), com limite de profundidade/quantidade e proteção contra ciclos, respeitando o cenário e a vigência.

5. **Bloqueio de respostas que falham na validação**
   - `validateModelResponse` valida citações contra documentos/cláusulas aplicáveis no cenário e na data, além de barrar afirmações operacionais proibidas (como aprovação de cadastro ou promessa de depósito imediato), mesmo quando acompanhadas de uma cláusula real.
   - Em caso de violação crítica ou referência inválida, a conclusão original é bloqueada e substituída por `"Não foi possível validar esta resposta com os documentos disponíveis. É necessária revisão humana."` (`status: "revisao_humana"`, `encaminhar: true`), sem exibição na área de **Atendimento**. A saída rejeitada é preservada somente no registro técnico da aba **Avaliação**.

6. **Desativação temporária da simplificação (`POST /api/simplify`)**
   - A função **"Ver versão simplificada" / "Simplifique"** está **temporariamente desativada** nesta entrega.
   - **Motivo:** verificações lexicais (presença de números ou sobreposição de palavras) e mesmo uma segunda chamada ao modelo de linguagem **não garantem equivalência semântica**. Em testes, reescritas incorretas alteraram o sentido jurídico/operacional (por exemplo, trocar `"mediante representação legal formalizada"` por `"livremente"`, ou `"a partir de 30 dias"` por `"antes de 30 dias"`).
   - **Comportamento atual:** o botão foi removido da interface de **Atendimento** (sem exibir avisos técnicos durante o atendimento normal); `POST /api/simplify` retorna HTTP `503` com `{ validada: false, desativada: true, mensagem }` **sem fazer chamadas ao Gemini** e sem gerar texto reescrito. As respostas originais são priorizadas diretamente em português simples com suas citações verificadas preservadas.

7. **Cálculo determinístico**
   - `runDeterministicTaxCalculator` (`src/shared/calculator.ts`) calcula taxa fixa, valor líquido e quantidade de cotas truncada em até 6 casas decimais usando aritmética exata com `BigInt`, sem depender de aritmética aproximada do modelo de linguagem.

---

## Limitações conhecidas

- **Validação de referência vs. sustentação semântica:** a verificação automática garante existência da cláusula, trecho literal, vigência, ausência de comandos proibidos, proteção contra escolha unilateral em conflitos e conferência de números determinísticos, mas não substitui a revisão humana para confirmação semântica integral.
- **Simplificação desativada:** reescrita automática permanece desativada até que exista mecanismo confiável de verificação semântica.
- **Conjunto de avaliação:** `perguntas-gabarito.json` permanece isolado do assistente, porém, por ter sido utilizado em verificações de regressão durante o desenvolvimento, não constitui um conjunto inédito (*holdout*) para avaliação final.
- **Prompt injection:** o sistema separa instruções de dados não confiáveis, bloqueia afirmações proibidas e oferece contato simulado com o SAC, mas nenhum modelo de linguagem oferece garantia absoluta contra ataques adversariais inéditos.
- **Persistência e integrações:** protocolos de encaminhamento (`DEMO-...`) são simulados localmente sem envio a equipes externas.


## Publicação no Vercel

O frontend é compilado em `dist/`; `scripts/build-vercel.mjs` prepara a interface e o backend Express pelo Build Output API do Vercel, incluindo os documentos fictícios na função Node.js 22. O servidor local permanece em `server.ts`.

Use Node 22.x no Vercel e configure `GEMINI_API_KEY` em Settings → Environment Variables (Production e Preview). Opcionalmente configure `GEMINI_MODEL`. Após alterar as variáveis, faça um novo deploy. A chave não deve ser colocada no código, no navegador ou em variáveis com prefixo `VITE_`.

Sem chave, os documentos e os testes determinísticos continuam disponíveis, mas a API informa a indisponibilidade da geração. Importações de cenários e registros mantidos em memória são temporários e podem desaparecer entre invocações ou ser compartilhados por consultas na mesma instância; esta versão é destinada apenas à demonstração com dados fictícios.

Validação desta adaptação: instalação limpa com `npm ci`, verificação TypeScript, compilação Vite e 14 casos determinísticos; testes reais com Gemini dependem da chave configurada no destino. O ambiente desta adaptação usa Node 24/npm 11; o destino continua configurado para Node 22.
