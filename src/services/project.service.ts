import httpStatus from 'http-status';
import { and, asc, desc, eq, ne, sql, SQL } from 'drizzle-orm';
import { db, projects, Project } from '../db';
import { toDoc, toDocs } from '../db/serialize';
import { isId } from '../db/ids';
import ApiError from '../utils/ApiError';

export type { Project };

const slugify = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

const TEXT_FIELDS = [
  'title', 'subtitle', 'category', 'year', 'duration', 'status', 'role', 'team', 'description',
  'overview', 'challenge', 'solution', 'image', 'gradient',
  'titleFr', 'titleSw', 'titleRw', 'subtitleFr', 'subtitleSw', 'subtitleRw',
  'categoryFr', 'categorySw', 'categoryRw', 'descriptionFr', 'descriptionSw', 'descriptionRw',
  'overviewFr', 'overviewSw', 'overviewRw', 'challengeFr', 'challengeSw', 'challengeRw',
  'solutionFr', 'solutionSw', 'solutionRw',
] as const;
const TRIMMED = new Set(['title', 'subtitle', 'category', 'year', 'duration', 'status', 'role', 'team', 'description']);

/** Map a request body onto project columns (unknown keys are ignored). */
const toColumns = (body: any): Partial<typeof projects.$inferInsert> => {
  const out: any = {};
  for (const key of TEXT_FIELDS) {
    if (body[key] !== undefined) {
      out[key] = body[key] === null ? null : String(body[key]);
      if (TRIMMED.has(key) && typeof out[key] === 'string') out[key] = out[key].trim();
    }
  }
  if (body.slug !== undefined) out.slug = String(body.slug).trim().toLowerCase();
  for (const key of ['tech', 'tags', 'lessons'] as const) {
    if (body[key] !== undefined) out[key] = Array.isArray(body[key]) ? body[key].map(String) : [];
  }
  for (const key of ['images', 'architecture', 'features'] as const) {
    if (body[key] !== undefined) {
      out[key] = Array.isArray(body[key])
        ? body[key].map((v: any) => (v && typeof v.toObject === 'function' ? v.toObject() : v))
        : [];
    }
  }
  if (body.metrics !== undefined) out.metrics = body.metrics instanceof Map ? Object.fromEntries(body.metrics) : body.metrics;
  if (body.links !== undefined) {
    const links: any = {};
    for (const [k, v] of Object.entries(body.links || {})) if (typeof v === 'string') links[k] = v.trim();
    out.links = links;
  }
  if (body.featured !== undefined) out.featured = body.featured === true || body.featured === 'true';
  if (body.order !== undefined) out.order = Number(body.order) || 0;
  return out;
};

export const isProjectNameTaken = async (title: string, excludeProjectId?: string): Promise<boolean> => {
  const where = excludeProjectId
    ? and(eq(projects.title, title.trim()), ne(projects.id, excludeProjectId))
    : eq(projects.title, title.trim());
  const [row] = await db.select({ id: projects.id }).from(projects).where(where).limit(1);
  return !!row;
};

/**
 * Create a project
 */
export const createProject = async (projectBody: any) => {
  if (!projectBody?.title || !projectBody?.description) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Title and description are required');
  }
  if (await isProjectNameTaken(projectBody.title)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Project title already taken');
  }
  const values = toColumns(projectBody) as typeof projects.$inferInsert;
  if (!values.slug) values.slug = slugify(values.title);
  const [project] = await db.insert(projects).values(values).returning();
  return toDoc(project)!;
};

/**
 * Query for projects with pagination and filtering
 */
export const queryProjects = async (
  filter: { featured?: boolean; category?: string },
  options: { limit?: number; skip?: number }
) => {
  const { limit = 50, skip = 0 } = options;
  const conditions: SQL[] = [];
  if (filter.featured !== undefined) conditions.push(eq(projects.featured, filter.featured));
  if (filter.category) conditions.push(eq(projects.category, filter.category));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    db.select().from(projects).where(where).orderBy(asc(projects.order), desc(projects.createdAt)).limit(limit).offset(skip),
    db.select({ total: sql<number>`count(*)::int` }).from(projects).where(where),
  ]);
  return { projects: toDocs(rows), total, limit, skip };
};

/**
 * Get project by id
 */
export const getProjectById = async (id: string) => {
  if (!isId(id)) return null;
  const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  return toDoc(row);
};

/**
 * Get project by slug
 */
export const getProjectBySlug = async (slug: string) => {
  const [row] = await db.select().from(projects).where(eq(projects.slug, slug.toLowerCase())).limit(1);
  return toDoc(row);
};

/**
 * Update project by id
 */
export const updateProjectById = async (projectId: string, updateBody: any) => {
  const project = await getProjectById(projectId);
  if (!project) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Project not found');
  }
  // Check if title is taken but by another project (if updating title)
  if (updateBody.title && (await isProjectNameTaken(updateBody.title, projectId))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Project title already taken');
  }
  const values = toColumns(updateBody);
  if (!Object.keys(values).length) return project;
  const [row] = await db.update(projects).set(values).where(eq(projects.id, projectId)).returning();
  return toDoc(row)!;
};

/**
 * Delete project by id
 */
export const deleteProjectById = async (projectId: string) => {
  const project = await getProjectById(projectId);
  if (!project) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Project not found');
  }
  await db.delete(projects).where(eq(projects.id, projectId));
  return project;
};

/** Slugs and update dates for the sitemap. */
export const listProjectSlugs = async () =>
  db.select({ slug: projects.slug, updatedAt: projects.updatedAt }).from(projects).orderBy(desc(projects.updatedAt));
