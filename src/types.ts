import { z } from "zod";

export const ContactSchema = z.object({
  location: z.string().optional().default(""),
  phone: z.string().optional().default(""),
  whatsapp: z.string().optional().default(""),
  email: z.string().optional().default(""),
  linkedin: z.string().optional().default(""),
  github: z.string().optional().default(""),
});

export const ExperienceItemSchema = z.object({
  id: z.string().min(1),
  company: z.string().min(1),
  role: z.string().min(1),
  period: z.string().min(1),
  description: z.string().default(""),
});

export const ProjectItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  github: z.string().optional().default(""),
  tech: z.array(z.string()).optional().default([]),
  description: z.string().default(""),
});

export const EducationItemSchema = z.object({
  id: z.string().min(1),
  institution: z.string().min(1),
  degree: z.string().min(1),
  period: z.string().min(1),
});

export const SeniorityLevelSchema = z.enum([
  "intern",
  "junior",
  "mid",
  "senior",
  "lead_staff",
  "unspecified",
]);

export type SeniorityLevel = z.infer<typeof SeniorityLevelSchema>;

export const TARGET_SENIORITY_OPTIONS = [
  "intern",
  "junior",
  "mid",
  "senior",
  "lead_staff",
] as const;

export const AboutMeSchema = z
  .object({
    career_story: z.string().default(""),
    key_achievements: z.array(z.string()).default([]),
    domain_expertise: z.string().optional(),
    tools_and_methods: z.string().optional(),
    soft_skills_and_leadership: z.string().default(""),
    target_seniorities: z.array(z.enum(TARGET_SENIORITY_OPTIONS)).default([]),
    target_positioning: z.string().default(""),
    avoid_or_constraints: z.string().default(""),
    // Campos legados aceitos na leitura para compatibilidade retroativa
    scientific_background: z.string().optional(),
    tech_and_tools_context: z.string().optional(),
  })
  .transform((val) => ({
    career_story: val.career_story,
    key_achievements: val.key_achievements,
    domain_expertise: val.domain_expertise?.trim() || val.scientific_background?.trim() || "",
    tools_and_methods: val.tools_and_methods?.trim() || val.tech_and_tools_context?.trim() || "",
    soft_skills_and_leadership: val.soft_skills_and_leadership,
    target_seniorities: val.target_seniorities,
    target_positioning: val.target_positioning,
    avoid_or_constraints: val.avoid_or_constraints,
  }));

export const MasterProfileSchema = z.object({
  name: z.string().min(1),
  title: z.string().min(1),
  contact: ContactSchema,
  objective: z.string().default(""),
  experience: z.array(ExperienceItemSchema).default([]),
  projects: z.array(ProjectItemSchema).default([]),
  education: z.array(EducationItemSchema).default([]),
  technical_skills: z.record(z.string(), z.array(z.string())).default({}),
  languages: z.record(z.string(), z.string()).default({}),
  additional_info: z.string().optional().default(""),
  about_me: AboutMeSchema.default({}),
});

export type MasterProfile = z.infer<typeof MasterProfileSchema>;

/** Formato exato esperado por assets/js/templateRenderer.js (v1) */
export interface ResumeV1Output {
  name: string;
  title: string;
  contact: z.infer<typeof ContactSchema>;
  objective: string;
  experience: Array<{
    company: string;
    role: string;
    period: string;
    description: string;
  }>;
  projects: Array<{
    name: string;
    github?: string;
    tech?: string[];
    description: string;
  }>;
  education: Array<{
    institution: string;
    degree: string;
    period: string;
  }>;
  technical_skills: Record<string, string[]>;
  languages: Record<string, string>;
  additional_info?: string;
  cover_letter?: string;
}

export interface NormalizedJob {
  external_id: string;
  source: string;
  company: string;
  title: string;
  location: string;
  remote_policy: "remote" | "hybrid" | "onsite" | "unknown";
  url: string;
  description: string;
  published_at: string | null;
}

export type JobStatus = "pending" | "triaged" | "passed" | "matched" | "applied";

const SENIORITY_SYNONYMS: Record<string, SeniorityLevel> = {
  estagio: "intern",
  estágio: "intern",
  intern: "intern",
  internship: "intern",
  jr: "junior",
  junior: "junior",
  júnior: "junior",
  pleno: "mid",
  mid: "mid",
  "mid-level": "mid",
  sr: "senior",
  senior: "senior",
  sênior: "senior",
  lead: "lead_staff",
  staff: "lead_staff",
  principal: "lead_staff",
  lead_staff: "lead_staff",
  unspecified: "unspecified",
};

const NormalizedSenioritySchema = z
  .preprocess((val) => {
    if (typeof val !== "string") return "unspecified";
    const key = val.trim().toLowerCase();
    return SENIORITY_SYNONYMS[key] ?? key;
  }, SeniorityLevelSchema)
  .catch("unspecified");

export const TriageResultSchema = z.object({
  score: z.number().min(0).max(100),
  language: z.enum(["pt", "en"]).default("en"),
  seniority: NormalizedSenioritySchema,
  summary_pt: z.string().default(""),
  matched_skills: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  reasoning_pt: z.string().optional().default(""),
});

export type TriageResult = z.infer<typeof TriageResultSchema>;

export const TargetsConfigSchema = z.object({
  ats_boards: z
    .array(
      z.object({
        provider: z.enum(["greenhouse", "lever", "ashby"]),
        token: z.string().min(1),
        company: z.string().min(1),
        enabled: z.boolean().default(true),
      })
    )
    .default([]),
  remote_apis: z
    .object({
      remotive: z
        .object({
          enabled: z.boolean().default(true),
          search: z.string().optional(),
          category: z.string().optional(),
          limit: z.number().int().positive().default(25),
        })
        .optional(),
      himalayas: z
        .object({
          enabled: z.boolean().default(true),
          limit: z.number().int().positive().default(25),
        })
        .optional(),
      jobicy: z
        .object({
          enabled: z.boolean().default(true),
          count: z.number().int().min(1).max(50).default(25),
          tag: z.string().optional(),
        })
        .optional(),
    })
    .default({}),
  github_br: z
    .array(
      z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        enabled: z.boolean().default(true),
        limit: z.number().int().positive().default(20),
      })
    )
    .default([]),
  google_jobs: z
    .object({
      enabled: z.boolean().default(true),
      queries: z
        .array(
          z.object({
            q: z.string().min(1),
            location: z.string().optional(),
            gl: z.string().default("br"),
            hl: z.string().default("pt"),
            enabled: z.boolean().default(true),
          })
        )
        .default([]),
    })
    .default({ enabled: true, queries: [] }),
  prefilter: z
    .object({
      include_keywords: z.array(z.string()).default([]),
      exclude_keywords: z.array(z.string()).default([]),
      require_remote_or_br: z.boolean().default(true),
      block_foreign_only_remote: z.boolean().default(true),
    })
    .default({}),
});

export type TargetsConfig = z.infer<typeof TargetsConfigSchema>;

export type AIProvider = "ollama" | "gemini";
export type ResumeLanguage = "pt" | "en";
