import { config } from "../config.js";
import { JobRow } from "../db.js";
import { AIProvider, MasterProfile, TriageResult, TriageResultSchema } from "../types.js";
import { generateJson } from "./client.js";

const SENIORITY_LABELS: Record<string, string> = {
  intern: "Estágio / Intern",
  junior: "Júnior",
  mid: "Pleno / Mid-level",
  senior: "Sênior",
  lead_staff: "Lead / Staff / Principal",
};

function buildCompactProfileForTriage(profile: MasterProfile): string {
  const skills = Object.entries(profile.technical_skills)
    .map(([cat, list]) => `${cat}: ${list.join(", ")}`)
    .join(" | ");

  const edu = profile.education.map((e) => `${e.degree} (${e.institution})`).join("; ");
  const roles = profile.experience.map((e) => `${e.role} @ ${e.company}`).join("; ");
  const seniorities = (profile.about_me.target_seniorities || [])
    .map((s) => SENIORITY_LABELS[s] || s)
    .join(", ");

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
    seniorities ? `Senioridades desejadas: ${seniorities}` : "",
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
   - "seniority": nível exigido pela vaga, usando EXATAMENTE um destes valores:
     "intern" (estágio), "junior", "mid" (pleno), "senior", "lead_staff" (staff/principal/tech lead/manager) ou "unspecified" (quando não ficar claro)
   - "summary_pt": resumo objetivo da vaga em português (2 a 3 frases curtas)
   - "matched_skills": lista curta (máx. 6 itens) de requisitos da vaga que o candidato atende
   - "gaps": lista curta (máx. 6 itens) de requisitos ou lacunas que o candidato NÃO possui ou precisa destacar
   - "reasoning_pt": justificativa curta (1 frase) para a nota atribuída
2. Seja rigoroso e realista:
   - Se a vaga exigir **Ph.D. / Doutorado obrigatório** e o candidato não possuir Ph.D. na formação listada, reduza o score para **no máximo 40** e cite 'Exige PhD' em "gaps".
   - Se a vaga exigir trabalho **presencial fora da cidade/país do candidato** ou autorização/residência local em outro país (ex.: US-only, EU-only) sem opção remota do Brasil, reduza o score para **no máximo 25** e cite 'Restrição geográfica' em "gaps".
   - Penalize vagas que exigem tecnologias obrigatórias que o candidato não possui, violações das restrições listadas ou senioridade incompatível com as "Senioridades desejadas" (quando informadas).
3. Nunca invente informações fora do texto fornecido.`;

export async function triageJob(
  job: JobRow,
  profile: MasterProfile,
  provider: AIProvider = "ollama"
): Promise<TriageResult> {
  const profileSummary = buildCompactProfileForTriage(profile);
  const jobText = [
    `Empresa: ${job.company}`,
    `Título: ${job.title}`,
    `Localização: ${job.location} (${job.remote_policy})`,
    `Fonte: ${job.source}`,
    `Descrição:\n${job.description.slice(0, 4500)}`,
  ].join("\n");

  const model = provider === "gemini" ? config.geminiModel : config.ollamaTriageModel;

  const raw = await generateJson({
    provider,
    model,
    systemPrompt: TRIAGE_SYSTEM_PROMPT,
    userPrompt: `=== PERFIL DO CANDIDATO ===\n${profileSummary}\n\n=== VAGA ===\n${jobText}`,
    temperature: 0.1,
    numCtx: 4096,
  });

  return TriageResultSchema.parse(raw);
}
