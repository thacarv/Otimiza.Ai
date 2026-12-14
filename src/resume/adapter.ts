import { generateJson } from "../ai/client.js";
import { config } from "../config.js";
import { JobRow } from "../db.js";
import { AIProvider, MasterProfile, ResumeLanguage, ResumeV1Output } from "../types.js";
import { enforceImmutableFacts, ValidationAudit } from "./validator.js";

/** Remove PII (`contact`, `name` e URLs pessoais de `projects[].github`) antes de enviar o perfil para qualquer LLM */
export function stripContactForAI(profile: MasterProfile): Omit<MasterProfile, "contact" | "name" | "projects"> & {
  projects: Array<Omit<MasterProfile["projects"][number], "github">>;
} {
  const { contact: _removedContact, name: _removedName, projects, ...safeRest } = profile;
  const safeProjects = projects.map(({ github: _removedGithub, ...rest }) => rest);
  return {
    ...safeRest,
    projects: safeProjects,
  };
}

export interface AdaptResumeResult {
  resume: ResumeV1Output;
  audit: ValidationAudit;
  provider: AIProvider;
  model: string;
  language: ResumeLanguage;
}

export async function adaptResumeForJob(params: {
  job: JobRow;
  profile: MasterProfile;
  language: ResumeLanguage;
  provider: AIProvider;
}): Promise<AdaptResumeResult> {
  const { job, profile, language, provider } = params;
  const model = provider === "gemini" ? config.geminiModel : config.ollamaAdaptModel;

  const safeProfile = stripContactForAI(profile);
  // Envia apenas os blocos relevantes para adaptação (education e languages são travados localmente)
  const {
    education: _edu,
    languages: _lang,
    about_me: {
      target_seniorities: _sen,
      target_positioning: _pos,
      avoid_or_constraints: _avoid,
      ...aboutForResume
    },
    ...coreForResume
  } = safeProfile;
  const compactPayload = {
    ...coreForResume,
    about_me: aboutForResume,
  };
  const langLabel = language === "en" ? "Inglês (USA/Internacional)" : "Português (Brasil)";

  const systemPrompt = `Você é um especialista sênior em recrutamento tech e otimização de currículos para ATS.
Sua tarefa é adaptar o currículo do candidato para a vaga específica usando EXCLUSIVAMENTE os fatos presentes no perfil base e na seção "about_me".

REGRAS INEGOCIÁVEIS:
1. Idioma de saída: escreva TODOS os textos adaptados (title, objective, descriptions, technical_skills, additional_info e cover_letter) em ${langLabel}.
2. NUNCA invente empresas, datas, cargos irreais, formação acadêmica, métricas falsas ou tecnologias que não constam no perfil ou em "about_me".
3. Preserve EXATAMENTE os campos "id" de cada experiência e projeto selecionados do perfil base. Não crie IDs novos.
4. Você pode reordenar experiências/projetos por relevância para a vaga, ajustar o texto de "description" para destacar aspectos reais mais aderentes à vaga (usando fatos de "about_me"), priorizar skills em "technical_skills" e escrever uma "cover_letter" objetiva (3 parágrafos curtos).
5. Retorne APENAS um objeto JSON válido com a estrutura:
{
  "title": "string",
  "objective": "string",
  "experience": [{ "id": "exp_1", "role": "string", "description": "string" }],
  "projects": [{ "id": "proj_1", "tech": ["..."], "description": "string" }],
  "technical_skills": { "categoria": ["skill1", "skill2"] },
  "additional_info": "string",
  "cover_letter": "string"
}`;

  const userPrompt = [
    "=== PERFIL BASE E DOSSIÊ (SEM DADOS PESSOAIS) ===",
    JSON.stringify(compactPayload),
    "",
    "=== VAGA ALVO ===",
    `Empresa: ${job.company}`,
    `Título: ${job.title}`,
    `Localização: ${job.location} (${job.remote_policy})`,
    `Descrição:\n${job.description.slice(0, 5500)}`,
  ].join("\n");

  const raw = await generateJson({
    provider,
    model,
    systemPrompt,
    userPrompt,
    temperature: 0.25,
  });

  const { resume, audit } = enforceImmutableFacts(raw, profile);

  return {
    resume,
    audit,
    provider,
    model,
    language,
  };
}
