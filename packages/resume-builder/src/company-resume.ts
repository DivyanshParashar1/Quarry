import { buildResume, type BuildOptions } from './build.js';
import { ResumeBuildError } from './errors.js';
import { headingName } from './heading.js';
import { featureDigest } from './review.js';

/**
 * One approved resume for a company (`buildResume`), plus what a mail to that company may say about
 * the candidate: the name on the resume and the features of exactly the entries on its page.
 */
export async function buildCompanyResume(companyInfo: string, o: BuildOptions) {
  const candidateName = headingName(o.content.heading);
  if (!candidateName) throw new ResumeBuildError('the resume heading has no name to sign mails with', []);
  const report = await buildResume(companyInfo, o);
  return { pdfPath: report.pdfPath, candidateName, facts: featureDigest(report.spec, o.content, o.rules.logistics) };
}
