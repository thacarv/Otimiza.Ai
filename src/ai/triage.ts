import { config } from "../config.js";
import { JobRow } from "../db.js";
import { MasterProfile, TriageResult, TriageResultSchema } from "../types.js";
import { generateJson } from "./client.js";

function buildCompactProfileForTriage(profile: MasterProfile): string {
  const skills = Object.entries(profile.technical_skills)
    .map(([cat, list]) => `${cat}: ${list.join(", ")}`)
    .join(" | ");

  const edu = profile.education.map((e) => `${e.degree} (${e.institution})`).join("; ");
  const roles = profile.experience.map((e) => `${e.role} @ ${e.company}`).join("; ");

  return [
    `Título: ${profile.title}`,
    `Objetivo: ${profile.objective}`,
    `Formação: ${edu}`,
    `Experiências: ${roles}`,
    `Skills: ${skills}`,
    `Idiomas: ${Object.entries(profile.languages).map(([k, v]) => `${k}: ${v}`).join(", ")}`,
    profile.about_me.domain_expertise
      ? `Áreas de domínio: ${profile.about_me.domain_expertise}`
      : "",
    profile.about_me.tools_and_methods
      ? `Ferramentas e métodos: ${profile.about_me.tools_and_methods}`
      : "",
    profile.about_me.target_positioning
      ? `Posicionamento desejado: ${profile.about_me.target_positioning}`
      : "",
    profile.about_me.avoid_or_constraints
      ? `Restrições / Evitar: ${profile.about_me.avoid_or_constraints}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const TRIAGE_SYSTEM_PROMPT = `Você é um recrutador sênior especializado em avaliação de aderência profissional entre candidatos e vagas de qualquer área (tecnologia, engenharia, produto, dados, pesquisa, negócios e afins).
Avalie a aderência entre o perfil resumido do candidato e a vaga informada.

Regras:
1. Retorne APENAS um objeto JSON válido com as chaves exatas:
   - "score": número inteiro de 0 a 100
   - "language": "pt" se a vaga estiver em português, ou "en" se estiver em inglês/outro idioma internacional
   - "summary_pt": resumo objetivo da vaga em português (2 a 3 frases curtas)
   - "matched_skills": lista curta (máx. 6 itens) de requisitos da vaga que o candidato atende
   - "gaps": lista curta (máx. 6 itens) de requisitos ou lacunas que o candidato NÃO possui ou precisa destacar
   - "reasoning_pt": justificativa curta (1 frase) para a nota atribuída
2. Seja rigoroso e realista: penalize vagas que exigem tecnologias que o candidato não possui ou violações das restrições listadas.
3. Nunca invente informações fora do texto fornecido.`;

export async function triageJob(job: JobRow, profile: MasterProfile): Promise<TriageResult> {
  const profileSummary = buildCompactProfileForTriage(profile);
  const jobText = [
    `Empresa: ${job.company}`,
    `Título: ${job.title}`,
    `Localização: ${job.location} (${job.remote_policy})`,
    `Fonte: ${job.source}`,
    `Descrição:\n${job.description.slice(0, 6000)}`,
  ].join("\n");

  const raw = await generateJson({
    provider: "ollama",
    model: config.ollamaTriageModel,
    systemPrompt: TRIAGE_SYSTEM_PROMPT,
    userPrompt: `=== PERFIL DO CANDIDATO ===\n${profileSummary}\n\n=== VAGA ===\n${jobText}`,
    temperature: 0.1,
  });

  return TriageResultSchema.parse(raw);
}
