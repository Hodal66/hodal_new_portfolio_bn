/**
 * Helpers that keep API responses in the shape the frontend already expects
 * from the MongoDB version: every record has `_id` (and `id`), passwords never leave.
 */
import { inArray } from 'drizzle-orm';
import { db, users, files } from './index';

export type Doc<T> = T & { _id: string };

export const toDoc = <T extends { id: string }>(row: T | null | undefined): Doc<T> | null => {
  if (!row) return null;
  const { password: _password, ...rest } = row as any;
  return { _id: row.id, ...rest } as Doc<T>;
};

export const toDocs = <T extends { id: string }>(rows: T[]): Doc<T>[] => rows.map((r) => toDoc(r)!) as Doc<T>[];

const USER_FIELDS = ['id', 'name', 'email', 'avatar', 'roles', 'phoneNumber'] as const;
type UserField = (typeof USER_FIELDS)[number];

/** Equivalent of Mongoose `.populate(path, 'name email ...')` for user references. */
export const loadUsers = async (ids: (string | null | undefined)[], fields: UserField[] = ['name', 'email', 'avatar', 'roles']) => {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  const map = new Map<string, any>();
  if (!unique.length) return map;
  const rows = await db.select().from(users).where(inArray(users.id, unique));
  for (const u of rows) {
    const picked: any = { _id: u.id, id: u.id };
    for (const f of fields) picked[f] = (u as any)[f];
    map.set(u.id, picked);
  }
  return map;
};

export const loadFiles = async (ids: string[]) => {
  const unique = [...new Set(ids)];
  const map = new Map<string, any>();
  if (!unique.length) return map;
  const rows = await db.select().from(files).where(inArray(files.id, unique));
  rows.forEach((f) => map.set(f.id, toDoc(f)));
  return map;
};
