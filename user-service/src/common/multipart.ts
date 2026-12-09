import '@fastify/multipart';
import { FastifyRequest } from 'fastify';
import { badRequest } from './errors';

export interface UploadedFile {
  fieldname: string;
  filename: string;
  buffer: Buffer;
}

export interface MultipartBody {
  fields: Record<string, string>;
  file?: UploadedFile;
}

/**
 * Reads a multipart/form-data body (Fastify) collecting text fields and the
 * single file sent under `fileField`. Size limits come from the multipart
 * plugin registration in main.ts; exceeding it maps to FILE_TOO_LARGE.
 */
export async function readMultipart(
  req: FastifyRequest,
  fileField: string,
): Promise<MultipartBody> {
  if (!req.isMultipart()) {
    throw badRequest('MULTIPART_REQUIRED', 'Se espera un cuerpo multipart/form-data');
  }
  const fields: Record<string, string> = {};
  let file: UploadedFile | undefined;
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer();
        if (part.fieldname === fileField && !file) {
          file = { fieldname: part.fieldname, filename: part.filename, buffer };
        }
      } else {
        fields[part.fieldname] = String(part.value ?? '');
      }
    }
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_PARTS_LIMIT' || code === 'FST_FILES_LIMIT') {
      throw badRequest('FILE_TOO_LARGE', 'El archivo excede el tamaño máximo permitido (5 MB)');
    }
    throw badRequest('INVALID_MULTIPART', 'No se pudo leer el formulario multipart');
  }
  return { fields, file };
}
