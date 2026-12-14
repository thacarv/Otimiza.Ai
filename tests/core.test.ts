import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractJsonFromLlmText } from "../src/ai/client.js";
import { stripHtml } from "../src/collectors/htmlStrip.js";
import { buildManualJob, isPrivateOrReservedIp } from "../src/collectors/manual.js";
import { passesPrefilter } from "../src/collectors/prefilter.js";
import { JobDatabase } from "../src/db.js";
import { stripContactForAI } from "../src/resume/adapter.js";
import { enforceImmutableFacts } from "../src/resume/validator.js";
import { createApp } from "../src/server.js";
import { MasterProfile, MasterProfileSchema, TriageResultSchema } from "../src/types.js";

const SAMPLE_MASTER: MasterProfile = {
  name: "Thiago Teste",
  title: "Scientific AI Engineer",
  contact: {
    location: "Belo Horizonte, MG",
    phone: "+55 31 99999-0000",
    whatsapp: "+55 31 99999-0000",
    email: "thiago@privado.com",
    linkedin: "linkedin.com/in/thiago",
    github: "github.com/thiago",
  },
  objective: "Engenheiro de IA para TechBio.",
  experience: [
    {
      id: "exp_1",
      company: "Empresa Real Ltda",
      role: "AI Engineer",
      period: "2023 - Presente",
      description: "Construção de agentes de IA em produção.",
    },
  ],
  projects: [
    {
      id: "proj_1",
      name: "Fluorescence Analyzer",
      github: "https://github.com/thiago/fluorescence",
      tech: ["Python", "OpenCV"],
      description: "Análise de microscopia.",
    },
  ],
  education: [
    {
      id: "edu_1",
      institution: "UFMG",
      degree: "Mestrado em Biologia Celular",
      period: "2021 - 2023",
    },
  ],
  technical_skills: {
    linguagens: ["TypeScript", "Python"],
  },
  languages: {
    Português: "Nativo",
    Inglês: "Avançado",
  },
  additional_info: "Remoto",
  about_me: {
    career_story: "Transição para engenharia de software e IA.",
    key_achievements: ["Reduziu latência em 40%"],
    domain_expertise: "SaaS, dados e automação",
    tools_and_methods: "Node, TS, Python, SQLite",
    soft_skills_and_leadership: "Comunicação técnica e liderança de entregas",
    target_seniorities: ["mid", "senior"],
    target_positioning: "AI Engineer",
    avoid_or_constraints: "Sem SAP",
  },
};

describe("extractJsonFromLlmText", () => {
  it("remove bloco <think> do DeepSeek-R1 e cercas markdown", () => {
    const raw = `<think>Vou analisar os dados...\n{"fake": true}</think>\n\`\`\`json\n{"score": 88, "language": "en"}\n\`\`\``;
    const parsed = extractJsonFromLlmText(raw) as { score: number; language: string };
    assert.equal(parsed.score, 88);
    assert.equal(parsed.language, "en");
  });

  it("trata </think> sem tag de abertura <think>", () => {
    const raw = `Raciocínio inicial com {"chave": "falsa"} no meio\n</think>\n{"score": 77, "language": "pt"}`;
    const parsed = extractJsonFromLlmText(raw) as { score: number; language: string };
    assert.equal(parsed.score, 77);
    assert.equal(parsed.language, "pt");
  });
});

describe("stripHtml (Greenhouse HTML-encoded)", () => {
  it("decodifica entidades HTML e numéricas antes de remover tags", () => {
    const greenhouseRaw =
      "&lt;div&gt;&lt;p&gt;We&#8217;re hiring a &lt;strong&gt;BioAI&lt;/strong&gt; Engineer.&lt;/p&gt;&lt;/div&gt;";
    const clean = stripHtml(greenhouseRaw);
    assert.equal(clean.includes("<div"), false);
    assert.equal(clean.includes("We’re hiring a BioAI Engineer."), true);
  });
});

describe("Trava determinística e privacidade", () => {
  it("mantém retrocompatibilidade com campos legados em about_me", () => {
    const parsed = MasterProfileSchema.parse({
      name: "Pessoa Teste",
      title: "Analista",
      contact: {},
      about_me: {
        domain_expertise: "",
        tools_and_methods: "",
        scientific_background: "Biologia Molecular",
        tech_and_tools_context: "Python e R",
      },
    });
    assert.equal(parsed.about_me.domain_expertise, "Biologia Molecular");
    assert.equal(parsed.about_me.tools_and_methods, "Python e R");
  });

  it("normaliza senioridade variada ou inválida no TriageResultSchema", () => {
    assert.equal(
      TriageResultSchema.parse({ score: 80, seniority: "Senior" }).seniority,
      "senior"
    );
    assert.equal(
      TriageResultSchema.parse({ score: 80, seniority: "Pleno" }).seniority,
      "mid"
    );
    assert.equal(
      TriageResultSchema.parse({ score: 80, seniority: null }).seniority,
      "unspecified"
    );
  });

  it("stripContactForAI remove contact, name e projects[].github", () => {
    const safe = stripContactForAI(SAMPLE_MASTER);
    assert.equal("contact" in safe, false);
    assert.equal("name" in safe, false);
    assert.equal("github" in (safe.projects[0] || {}), false);
    assert.equal(safe.about_me.career_story, SAMPLE_MASTER.about_me.career_story);
  });

  it("descarta IDs inventados, ignora skills vazias e preserva fatos imutáveis", () => {
    const aiOutput = {
      title: "Senior TechBio AI Engineer",
      objective: "Custom objective for Recursion.",
      experience: [
        {
          id: "exp_1",
          company: "Google (ALUCINADO)",
          period: "2010 - 2026 (ALUCINADO)",
          role: "AI & Automation Engineer",
          description: "Descrição adaptada com fatos reais.",
        },
        {
          id: "exp_inventada",
          role: "CTO",
          description: "Empresa que nunca existiu",
        },
      ],
      projects: [
        {
          id: "proj_1",
          name: "Nome Alterado",
          github: "https://evil.example.com",
          tech: ["Python", "PyTorch"],
          description: "Pipeline de microscopia adaptado.",
        },
      ],
      technical_skills: {
        empty_cat: [],
      },
      cover_letter: "Dear team...",
    };

    const { resume, audit } = enforceImmutableFacts(aiOutput, SAMPLE_MASTER);

    assert.deepEqual(audit.dropped_experience_ids, ["exp_inventada"]);
    assert.equal(resume.experience.length, 1);
    assert.equal(resume.experience[0]?.company, "Empresa Real Ltda");
    assert.equal(resume.experience[0]?.period, "2023 - Presente");
    assert.equal(resume.experience[0]?.description, "Descrição adaptada com fatos reais.");
    assert.equal(resume.projects[0]?.name, "Fluorescence Analyzer");
    assert.equal(resume.projects[0]?.github, "https://github.com/thiago/fluorescence");
    assert.equal(resume.education[0]?.institution, "UFMG");
    assert.equal(resume.contact.email, "thiago@privado.com");
    assert.deepEqual(resume.technical_skills, SAMPLE_MASTER.technical_skills);
  });
});

describe("Pré-filtro determinístico (word boundaries)", () => {
  it("não casa 'ai' dentro de 'email/daily' nem bloqueia 'ASAP' com 'sap'", () => {
    const falseInclude = passesPrefilter(
      {
        external_id: "1",
        source: "test",
        company: "Corp",
        title: "Account Manager",
        location: "Remote",
        remote_policy: "remote",
        url: "https://example.com/1",
        description: "Send daily email updates ASAP.",
        published_at: null,
      },
      {
        include_keywords: ["ai"],
        exclude_keywords: ["sap"],
        require_remote_or_br: false,
        block_foreign_only_remote: true,
      }
    );
    assert.equal(falseInclude, false);

    const validWithAsap = passesPrefilter(
      {
        external_id: "2",
        source: "test",
        company: "BioAI",
        title: "Scientific AI Engineer",
        location: "Remote",
        remote_policy: "remote",
        url: "https://example.com/2",
        description: "Looking for an AI Engineer to start ASAP.",
        published_at: null,
      },
      {
        include_keywords: ["ai"],
        exclude_keywords: ["sap"],
        require_remote_or_br: true,
        block_foreign_only_remote: true,
      }
    );
    assert.equal(validWithAsap, true);
  });

  it("bloqueia vagas remotas restritas aos EUA e permite Brasil/Worldwide", () => {
    const prefilterCfg = {
      include_keywords: ["ai"],
      exclude_keywords: [],
      require_remote_or_br: true,
      block_foreign_only_remote: true,
    };

    const usOnly = passesPrefilter(
      {
        external_id: "3",
        source: "jobicy",
        company: "US Corp",
        title: "AI Engineer (Remote: US Only)",
        location: "USA",
        remote_policy: "remote",
        url: "https://example.com/3",
        description: "Must be authorized to work in the United States.",
        published_at: null,
      },
      prefilterCfg
    );
    assert.equal(usOnly, false);

    const brJob = passesPrefilter(
      {
        external_id: "4",
        source: "greenhouse:quintoandar",
        company: "QuintoAndar",
        title: "AI Engineer",
        location: "São Paulo, Brasil",
        remote_policy: "hybrid",
        url: "https://example.com/4",
        description: "Vaga de AI Engineer no Brasil.",
        published_at: null,
      },
      prefilterCfg
    );
    assert.equal(brJob, true);
  });
});

describe("Proteção SSRF em buildManualJob", () => {
  it("identifica IPs privados/loopback/metadata e rejeita localhost", async () => {
    assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
    assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
    assert.equal(isPrivateOrReservedIp("192.168.1.10"), true);
    assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);

    await assert.rejects(
      () => buildManualJob({ url: "http://127.0.0.1:11434/api/tags" }),
      /privados|locais|permitidas/i
    );
  });
});

describe("SQLite JobDatabase e rotas Hono", () => {
  it("deduplica URL, protege CSRF/Origin, valida limit e mantém transação", async () => {
    const db = new JobDatabase(":memory:");
    const r1 = db.upsertJob({
      external_id: "a1",
      source: "remotive",
      company: "TechBio Inc",
      title: "AI Engineer",
      location: "Remote",
      remote_policy: "remote",
      url: "https://jobs.example.com/123?utm_source=linkedin",
      description: "Build AI systems for biology.",
      published_at: null,
    });
    const r2 = db.upsertJob({
      external_id: "a2",
      source: "remotive",
      company: "TechBio Inc",
      title: "AI Engineer",
      location: "Remote",
      remote_policy: "remote",
      url: "https://jobs.example.com/123?utm_source=twitter",
      description: "Duplicate job",
      published_at: null,
    });

    assert.equal(r1.inserted, true);
    assert.equal(r2.inserted, false);
    assert.equal(r1.id, r2.id);

    db.saveTriageResult(r1.id, {
      score: 91,
      language: "en",
      seniority: "senior",
      summary_pt: "Ótima vaga TechBio.",
      matched_skills: ["Python", "LLMs"],
      gaps: ["Kubernetes"],
      reasoning_pt: "Alta aderência.",
    });

    const app = createApp(db);

    const liveRes = await app.request("/api/live");
    assert.equal(liveRes.status, 200);
    const liveJson = (await liveRes.json()) as { ok: boolean };
    assert.equal(liveJson.ok, true);

    // Filtro de senioridade no /api/jobs/next
    const seniorRes = await app.request("/api/jobs/next?seniority=senior");
    assert.equal(seniorRes.status, 200);
    const seniorJson = (await seniorRes.json()) as {
      job: { id: number; triage_seniority: string } | null;
    };
    assert.equal(seniorJson.job?.id, r1.id);
    assert.equal(seniorJson.job?.triage_seniority, "senior");

    const juniorRes = await app.request("/api/jobs/next?seniority=junior");
    assert.equal(juniorRes.status, 200);
    const juniorJson = (await juniorRes.json()) as { job: unknown };
    assert.equal(juniorJson.job, null);

    const invalidSenRes = await app.request("/api/jobs/next?seniority=wizard");
    assert.equal(invalidSenRes.status, 400);

    // Exige Content-Type: application/json
    const badCt = await app.request("/api/triage", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ limit: 5 }),
    });
    assert.equal(badCt.status, 415);

    // Rejeita limit inválido (NaN) com 400
    const badLimit = await app.request("/api/triage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: "abc" }),
    });
    assert.equal(badLimit.status, 400);

    // Fluxo normal next -> pass -> empty
    const nextRes = await app.request("/api/jobs/next");
    assert.equal(nextRes.status, 200);
    const nextJson = (await nextRes.json()) as { job: { id: number; triage_score: number } };
    assert.equal(nextJson.job.id, r1.id);
    assert.equal(nextJson.job.triage_score, 91);

    const passRes = await app.request(`/api/jobs/${r1.id}/pass`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "teste" }),
    });
    assert.equal(passRes.status, 200);

    const emptyRes = await app.request("/api/jobs/next");
    const emptyJson = (await emptyRes.json()) as { job: unknown };
    assert.equal(emptyJson.job, null);

    // clear-queue remove pendentes/triadas mas preserva passed/matched
    db.upsertJob({
      external_id: "a3",
      source: "remotive",
      company: "Another",
      title: "Backend Engineer",
      location: "Worldwide",
      remote_policy: "remote",
      url: "https://jobs.example.com/999",
      description: "Pending job",
      published_at: null,
    });
    const clearRes = await app.request("/api/jobs/clear-queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(clearRes.status, 200);
    const clearJson = (await clearRes.json()) as {
      removed: number;
      stats: { pending: number; passed: number };
    };
    assert.equal(clearJson.removed, 1);
    assert.equal(clearJson.stats.pending, 0);
    assert.equal(clearJson.stats.passed, 1);

    const triageStatusRes = await app.request("/api/triage/status");
    assert.equal(triageStatusRes.status, 200);
    const triageStatusJson = (await triageStatusRes.json()) as {
      ok: boolean;
      state: { running: boolean };
    };
    assert.equal(triageStatusJson.state.running, false);

    const badStartRes = await app.request("/api/triage/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: 9999 }),
    });
    assert.equal(badStartRes.status, 400);

    db.close();
  });
});
