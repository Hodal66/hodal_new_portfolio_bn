import { z } from 'zod';

/**
 * Zod validation schemas for Project management.
 */

// Links are stored as an object: { github, live, demo, docs, company }
const projectLinksSchema = z.record(z.string(), z.string());

export const createProjectSchema = z.object({
  body: z.object({
    title: z.string().min(3, 'Title must be at least 3 characters').max(100),
    slug: z.string().optional(),
    description: z.string().min(10, 'Description must be at least 10 characters'),
    category: z.string().min(2),
    technologies: z.array(z.string()).optional(),
    links: projectLinksSchema.optional(),
    isFeatured: z.boolean().optional(),
    status: z.string().optional(),
  }).passthrough(), // keep the other project fields (subtitle, tech, images, featured, order...)
});

export const updateProjectSchema = z.object({
  body: createProjectSchema.shape.body.partial().passthrough(),
  params: z.object({
    projectId: z.string().min(1),
  }),
});

export const getProjectSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
});
