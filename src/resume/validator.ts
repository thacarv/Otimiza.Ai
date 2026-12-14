import { z } from "zod";
import { MasterProfile, ResumeV1Output } from "../types.js";

export const AdaptedResumeLlmSchema = z.object({
  title: z.string().optional(),
  objective: z.string().optional(),
  experience: z
    .array(
      z.object({
        id: z.string(),
        role: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .optional(),
  projects: z
    .array(
      z.object({
        id: z.string(),
        tech: z.array(z.string()).optional(),
        description: z.string().optional(),
      })
    )
    .optional(),
  technical_skills: z.record(z.string(), z.array(z.string())).optional(),
  additional_info: z.string().optional(),
  cover_letter: z.string().optional(),
});

export type AdaptedResumeLlm = z.infer<typeof AdaptedResumeLlmSchema>;

export interface ValidationAudit {
  dropped_experience_ids: string[];
  dropped_project_ids: string[];
  used_fallback_experience: boolean;
  used_fallback_projects: boolean;
}

/**
 * Trava determinística:
 * - Garante que company, period, institution, degree, github e name NUNCA sejam inventados ou alterados.
 * - Descarta qualquer experiência ou projeto cujo `id` não exista no master_profile.json.
 * - Injeta `contact` localmente ao final (nunca enviado para APIs externas).
 */
export function enforceImmutableFacts(
  adaptedRaw: unknown,
  master: MasterProfile
): { resume: ResumeV1Output; audit: ValidationAudit } {
  const adapted = AdaptedResumeLlmSchema.parse(adaptedRaw);

  const expById = new Map(master.experience.map((e) => [e.id, e]));
  const projById = new Map(master.projects.map((p) => [p.id, p]));

  const audit: ValidationAudit = {
    dropped_experience_ids: [],
    dropped_project_ids: [],
    used_fallback_experience: false,
    used_fallback_projects: false,
  };

  const seenExp = new Set<string>();
  const safeExperience: ResumeV1Output["experience"] = [];
  for (const item of adapted.experience || []) {
    const src = expById.get(item.id);
    if (!src || seenExp.has(item.id)) {
      if (!src) audit.dropped_experience_ids.push(item.id);
      continue;
    }
    seenExp.add(item.id);
    safeExperience.push({
      company: src.company,
      period: src.period,
      role: item.role?.trim() || src.role,
      description: item.description?.trim() || src.description,
    });
  }

  if (safeExperience.length === 0 && master.experience.length > 0) {
    audit.used_fallback_experience = true;
    for (const src of master.experience) {
      safeExperience.push({
        company: src.company,
        period: src.period,
        role: src.role,
        description: src.description,
      });
    }
  }

  const seenProj = new Set<string>();
  const safeProjects: ResumeV1Output["projects"] = [];
  for (const item of adapted.projects || []) {
    const src = projById.get(item.id);
    if (!src || seenProj.has(item.id)) {
      if (!src) audit.dropped_project_ids.push(item.id);
      continue;
    }
    seenProj.add(item.id);
    safeProjects.push({
      name: src.name,
      github: src.github || undefined,
      tech: item.tech && item.tech.length > 0 ? item.tech : src.tech,
      description: item.description?.trim() || src.description,
    });
  }

  if (safeProjects.length === 0 && master.projects.length > 0) {
    audit.used_fallback_projects = true;
    for (const src of master.projects) {
      safeProjects.push({
        name: src.name,
        github: src.github || undefined,
        tech: src.tech,
        description: src.description,
      });
    }
  }

  const safeEducation: ResumeV1Output["education"] = master.education.map((edu) => ({
    institution: edu.institution,
    degree: edu.degree,
    period: edu.period,
  }));

  const filteredSkills: Record<string, string[]> = {};
  if (adapted.technical_skills) {
    for (const [cat, list] of Object.entries(adapted.technical_skills)) {
      const cleaned = list.map((s) => s.trim()).filter(Boolean);
      if (cleaned.length > 0) {
        filteredSkills[cat] = cleaned;
      }
    }
  }
  const safeSkills =
    Object.keys(filteredSkills).length > 0 ? filteredSkills : master.technical_skills;

  const resume: ResumeV1Output = {
    name: master.name,
    title: adapted.title?.trim() || master.title,
    contact: { ...master.contact },
    objective: adapted.objective?.trim() || master.objective,
    experience: safeExperience,
    projects: safeProjects,
    education: safeEducation,
    technical_skills: safeSkills,
    languages: { ...master.languages },
    additional_info: adapted.additional_info?.trim() || master.additional_info || "",
    cover_letter: adapted.cover_letter?.trim() || "",
  };

  return { resume, audit };
}
