import { eq } from 'drizzle-orm';
import { db, files } from '../db';
import { toDoc } from '../db/serialize';
import { uploadToCloudinary } from '../utils/cloudinary';

/**
 * Handle file upload and store in DB
 */
export const processFileUpload = async (
  file: any,
  userId: string,
  category: 'image' | 'document' | 'video' | 'audio' | 'other' = 'other'
) => {
  const result: any = await uploadToCloudinary(file.buffer, 'messaging', file.originalname);

  const [fileDoc] = await db
    .insert(files)
    .values({
      user: userId,
      name: file.originalname,
      originalName: file.originalname,
      url: result.secure_url,
      publicId: result.public_id,
      size: result.bytes,
      format: result.format,
      category,
      folder: 'messaging',
    })
    .returning();

  return toDoc(fileDoc)!;
};

/**
 * Get file by ID
 */
export const getFileById = async (id: string) => {
  const [row] = await db.select().from(files).where(eq(files.id, id)).limit(1);
  return toDoc(row);
};
