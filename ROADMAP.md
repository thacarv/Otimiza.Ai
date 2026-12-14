# Otimiza.Ai v2 — Radar "Tinder de Vagas" & Adaptação Automática

> **Status:** Planejamento | **Prioridade:** Alta | **Tipo:** Carreira / Pessoal (Local-first + Gemini opcional)

## 1. O que é & Problema que resolve
Evolução do gerador estático [`Otimiza.Ai`](./README.md) para um **Radar de Vagas estilo "Tinder" + Adaptador Automático de Currículo**, com foco inicial no posicionamento **TechBio / Scientific AI Engineer** (Brasil e Remoto Internacional).

Resolve dois gargalos reais: (1) filtrar ruído de buscas tradicionais para encontrar vagas aderentes em fontes confiáveis e (2) adaptar rapidamente o currículo para cada vaga aprovada sem alucinar fatos e aproveitando o renderizador HTML→PDF já existente no projeto.

---

## 2. Escopo Mínimo (MVP — v2.0)
Foco estrito nos dois pilares centrais: **descoberta/triagem tipo Tinder** e **geração automática do currículo no schema atual do `Otimiza.Ai`**.

- [ ] **Fonte Única da Verdade (`master_profile.json`):** estruturar experiências, formação (Mestrado em Biologia Celular — UFMG), projetos, métricas e stack em blocos atômicos, com dados pessoais sensíveis (`contact`) mantidos separados para injeção local.
- [ ] **Coletor Multi-Fonte (v1 enxuta):**
  - Endpoints JSON públicos de ATS (**Greenhouse**, **Lever**, **Ashby**) para lista curada de empresas-alvo.
  - Agregadores remotos abertos (**Remotive**, **Jobicy**, **Himalayas**, **We Work Remotely RSS**, **Remote OK**).
  - Comunidades tech no Brasil via **GitHub Issues/Feeds** (ex.: `backend-br/vagas`, `pydevbr/vagas`).
  - Entrada manual **"Colar URL / Texto da Vaga"** e leitura opcional de **alertas por e-mail do LinkedIn** (sem scraping direto/arriscado no LinkedIn).
- [ ] **Triagem & Ranqueamento Híbrido (IA):**
  - Pré-filtro determinístico por keywords/país/remoto + avaliação estruturada (`score 0–100`, requisitos atendidos e gaps) rodando localmente no **Ollama** (`qwen2.5:7b` como padrão rápido; `deepseek-r1:14b` opcional).
- [ ] **Interface "Tinder de Vagas":** fila de 1 vaga por vez com resumo, score, gaps e link original:
  - **Passar (←):** arquiva/oculta permanentemente (com motivo opcional para calibrar filtros).
  - **Dar Match (→):** salva snapshot do texto original da vaga e dispara a adaptação automática do currículo.
- [ ] **Adaptação Controlada do Currículo (Ollama + Gemini API):**
  - Reordena *bullet points*, ajusta `objective`/`title` e prioriza skills gerando o JSON exato do [`templateRenderer.js`](./assets/js/templateRenderer.js) (`pt` ou `en`).
  - Suporte híbrido de IA: **Ollama local** ou **Gemini API (BYOK)** para reescrita final de alta qualidade (especialmente em inglês), sem enviar dados pessoais sensíveis para fora.
  - **Trava determinística em Python:** garante que `company`, `period`, `institution`, `degree` e métricas reais nunca sejam alterados/inventados pela IA.

---

## 3. Fora de Escopo na v2.0 (Fases Futuras)
- **Descoberta automática de Hiring Managers (SearXNG):** busca automatizada de decisores no LinkedIn para abordagem direta.
- **Quadro Kanban completo de candidaturas:** etapas detalhadas de entrevista, follow-up e notas (na v2.0 basta a fila Tinder + lista simples de matches gerados).
- **Busca vetorial com `sqlite-vec` / `nomic-embed-text`:** entra só se o volume diário de vagas justificar pré-filtragem semântica antes do LLM.
- **Servidor MCP (`fastmcp`) e scrapers frágeis:** scraping de LinkedIn/Indeed (`jobspy`), BioSpace/CompBioJobs e Gupy ficam para etapas posteriores se houver necessidade real.

---

## 4. Arquitetura Prevista (v2)

A v2 mantém o frontend estático atual do `Otimiza.Ai` intacto (ou servido pelo próprio FastAPI) e adiciona um backend Python local-first em camadas desacopladas:

```mermaid
flowchart LR
    subgraph Collectors["1. Coleta (Fontes Confiáveis)"]
        ATS["Greenhouse / Lever / Ashby JSON APIs"]
        Rem["Remotive / Jobicy / Himalayas / WWR RSS"]
        BR["GitHub Issues BR (backend-br / pydevbr)"]
        Man["URL Manual / E-mail Alertas LinkedIn"]
    end

    subgraph Core["2. Pipeline de Triagem & Dados (Python + SQLite)"]
        Norm["Normalizador + Deduplicação (hash/url)"]
        Pre["Pré-filtro Determinístico (keywords / país / remoto)"]
        Triage["Triagem IA Local (Ollama qwen2.5:7b -> Score + Gaps)"]
        DB[("SQLite (jobs, decisions, snapshots, resumes)")]
    end

    subgraph UI["3. Tinder de Vagas (FastAPI + UI Leve)"]
        Card["Fila 1 vaga por vez (Score, Prós, Gaps, Link)"]
        Left["← Passar (salva motivo / oculta)"]
        Right["→ Match (salva snapshot da vaga)"]
    end

    subgraph ResumeEngine["4. Motor de Currículo Sem Alucinação"]
        Master["master_profile.json (blocos atômicos + contact isolado)"]
        Adapter["Adaptador IA (Ollama deepseek-r1:14b ou Gemini API BYOK)"]
        Guard["Trava Determinística Python (valida datas/cargos/métricas + injeta contact)"]
        Render["Frontend Atual Otimiza.Ai (TemplateRenderer.js -> HTML/PDF)"]
    end

    Collectors --> Norm --> Pre --> Triage --> DB
    DB --> Card
    Card --> Left --> DB
    Card --> Right --> Master --> Adapter --> Guard --> Render
```

### Camadas e Responsabilidades
1. **Camada de Coleta (`collectors/`):** cada fonte implementa um conector simples que devolve um contrato único (`NormalizedJob`: `external_id`, `source`, `company`, `title`, `location`, `remote_policy`, `url`, `description`, `published_at`).
2. **Camada de Armazenamento (`db/` — SQLite):** guarda todas as vagas deduplicadas com status (`pending`, `passed`, `matched`, `applied`), o **snapshot integral da descrição** no momento do match e os JSONs gerados por vaga.
3. **Camada de IA (`ai/` — Roteamento Híbrido):**
   - **Triagem em lote (Ollama `qwen2.5:7b`):** recebe `title + description` + resumo do perfil e devolve JSON estrito (`score`, `matched_skills`, `gaps`, `summary_pt`). Custo zero para processar dezenas/centenas de vagas.
   - **Adaptação do currículo (`deepseek-r1:14b` ou `Gemini API BYOK`):** recebe apenas os blocos profissionais do `master_profile.json` (**sem** `contact`/PII quando usar Gemini) + descrição da vaga, e devolve seleções/reescritas de `title`, `objective`, `experience[].description`, `projects`, `technical_skills` e opcionalmente `cover_letter` (que o [`TemplateRenderer`](./assets/js/templateRenderer.js) já renderiza em página separada).
4. **Trava Determinística (`resume/validator.py`):** compara a saída da IA contra o `master_profile.json` e garante em código que `company`, `period`, `institution`, `degree` e métricas reais não foram inventados ou alterados, injetando `contact` localmente ao final antes de entregar o JSON no formato de [`resume_config.js`](./assets/js/resume_config.js).
5. **Camada Web (`web/` + Frontend v1):**
   - Aba/rota **Tinder de Vagas** servida pelo FastAPI para decidir rápido (`←` / `→` / colar URL avulsa).
   - Integração direta com [`index.html`](./index.html) / [`resumeApp.js`](./assets/js/resumeApp.js) para abrir o currículo adaptado já pré-carregado nos 5 temas atuais e imprimir/salvar em PDF (com exportação headless via Playwright opcional depois).

### Estrutura de Pastas Prevista
```text
Otimiza.Ai/
├── index.html                  # Frontend v1 preservado (gerador HTML->PDF)
├── assets/                     # JS/CSS/Temas atuais (TemplateRenderer, ResumeApp)
├── ROADMAP.md                  # Este planejamento
├── data/
│   ├── master_profile.json     # Fonte única da verdade (gitignored se tiver PII)
│   ├── targets.json            # Lista de empresas ATS (Greenhouse/Lever/Ashby) e filtros
│   └── otimiza.db              # SQLite (vagas, decisões, snapshots, currículos)
└── backend/
    ├── app.py                  # FastAPI (API + UI Tinder + bridge para index.html)
    ├── collectors/             # Conectores (ats_boards, remote_apis, github_br, manual_url)
    ├── ai/                     # Clients Ollama (qwen2.5:7b / deepseek-r1:14b) e Gemini BYOK
    ├── resume/                 # Adaptador, trava determinística e exportador JSON v1
    └── db.py                   # Schema e queries SQLite
```

### Stack Técnica
- **Backend & Coletor:** Python (FastAPI, `httpx`, SQLite).
- **Motor de IA:** Ollama local (`qwen2.5:7b` para triagem; `deepseek-r1:14b` com parser que remove `<think>`) + **Gemini API (BYOK)** opcional para adaptação final.
- **Renderização:** Frontend estático v1 do `Otimiza.Ai` (`TemplateRenderer.js` + `themes.css`).

---

## 5. Próximo Passo Concreto
Definir o schema do `master_profile.json` compatível com [`resume_config.js`](./assets/js/resume_config.js) e montar um script-piloto em Python que coleta vagas de 3–5 empresas via Greenhouse/Lever/Ashby + Remotive/Himalayas e pontua com `qwen2.5:7b` no Ollama.

---

## 6. Notas, Riscos & Referências
- **Privacidade com Gemini API:** nunca incluir telefone, endereço ou links pessoais no prompt enviado à API externa; injetar o bloco `contact` localmente após a validação determinística do JSON.
- **Armadilha de over-engineering:** evitar construir Kanban, SearXNG e banco vetorial antes de validar o fluxo básico (ver vagas no formato Tinder → gerar currículo adaptado → aplicar).
- **Projeto-ponte complementar:** o **Analisador de Microscopia de Fluorescência** (listado no Backlog do roadmap principal) servirá como ativo de portfólio para as vagas TechBio encontradas por este radar.
