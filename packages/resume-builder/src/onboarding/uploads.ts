import { basename, extname } from 'node:path';
// pdf-parse's bare entry runs a test harness on import; the inner entry is the implementation (it ships no types).
// @ts-expect-error no types for the inner entry
import pdfParseImpl from 'pdf-parse/lib/pdf-parse.js';
import { OnboardingError, type Upload } from './types.js';

const pdfParse = pdfParseImpl as (data: Buffer) => Promise<{ text: string }>;

const TEXT_TYPES = ['.tex', '.txt', '.md'];
export const SUPPORTED_TYPES = ['.pdf', ...TEXT_TYPES];

/** Text a source gives the LLM, labeled with where it came from. */
export interface SourceText {
  label: string;
  text: string;
}

/** The text of an uploaded resume: a PDF's text layer, or the file as written. Other types are refused. */
export async function readUpload(upload: Upload): Promise<SourceText> {
  const label = basename(upload.name);
  const type = extname(label).toLowerCase();
  if (!SUPPORTED_TYPES.includes(type)) throw new OnboardingError(`"${label}" is not supported: upload a ${SUPPORTED_TYPES.join(', ')} resume`);
  const data = Buffer.from(upload.data);
  let text: string;
  try {
    text = type === '.pdf' ? (await pdfParse(data)).text : data.toString('utf8');
  } catch {
    throw new OnboardingError(`"${label}" could not be read as a ${type.slice(1)} file`);
  }
  if (!text.trim()) throw new OnboardingError(`"${label}" has no text to read (a scanned PDF needs a text version)`);
  return { label, text };
}
