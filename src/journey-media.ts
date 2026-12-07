import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

export const maxJourneyVideoBytes = 40 * 1024 * 1024;
const maxRawReportBytes = 16 * 1024 * 1024;
export const maxJourneyClips = 32;

export interface JourneyClip {
  mediaType: 'video/mp4' | 'video/webm';
  startMs: number;
  sha256: string;
  data: string;
}

type RawVideo = { kind?: string; path?: string; size?: number; sha256?: string; startedAt?: string };
type RawAttempt = { index: number; startedAt: string; steps: { startedAt?: string }[]; artifacts: RawVideo[] };

async function readLocalFile(root: string, parts: string[], limit: number): Promise<Buffer> {
  const file = join(root, ...parts);
  if (!file.startsWith(root + sep) || await realpath(file) !== file) throw new Error('Unsafe recording path.');
  const flags = constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW);
  const handle = await open(file, flags);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error('The local video size limit was exceeded.');
    const chunks: Buffer[] = [];
    for await (const chunk of handle.createReadStream({ autoClose: false, end: info.size })) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (body.length !== info.size) throw new Error('The recording changed while it was read.');
    return body;
  } finally { await handle.close(); }
}

export async function readJourneyMedia(runDir: string, attemptIndex: number, budget: { bytes: number; clips: number }) {
  const clips: JourneyClip[] = [];
  const warnings: string[] = [];
  let stepTimes: (number | undefined)[] = [];
  try {
    const directory = await realpath(runDir);
    const raw = JSON.parse((await readLocalFile(directory, ['raw', 'report.json'], maxRawReportBytes)).toString('utf8'));
    const attempt: RawAttempt | undefined = raw.run?.results?.[0]?.attempts?.at(-1);
    if (!attempt || attempt.index !== attemptIndex) throw new Error('The engine did not save a matching recorded attempt.');
    const started = Date.parse(attempt.startedAt);
    const offset = (value?: string) => {
      const difference = Date.parse(value ?? '') - started;
      return Number.isFinite(difference) ? Math.max(0, difference) : undefined;
    };
    stepTimes = attempt.steps.map(step => offset(step.startedAt));
    for (const artifact of attempt.artifacts) {
      if (artifact.kind !== 'video') continue;
      try {
        if (budget.clips <= 0) throw new Error('The local recording segment limit was exceeded.');
        const parts = artifact.path?.split('/');
        if (!parts?.length || parts.some(part => !part || part.startsWith('.') || /[\\\x00-\x1f?#]/.test(part))) {
          throw new Error('The attempt video is not a local file.');
        }
        const extension = extname(artifact.path!);
        if (extension !== '.mp4' && extension !== '.webm') throw new Error('The engine did not produce MP4 or WebM.');
        const body = await readLocalFile(directory, ['raw', 'results', ...parts], budget.bytes);
        const sha256 = createHash('sha256').update(body).digest('hex');
        if (!body.length || body.length !== artifact.size || sha256 !== artifact.sha256) {
          throw new Error('The attempt video did not match its recorded size and digest.');
        }
        const mediaType = extension === '.mp4' ? 'video/mp4' : 'video/webm';
        clips.push({ mediaType, startMs: offset(artifact.startedAt) ?? 0, sha256, data: body.toString('base64') });
        budget.bytes -= body.length;
        budget.clips--;
      } catch (error) {
        warnings.push((error as NodeJS.ErrnoException).code ? 'The recorded file could not be read.' : (error as Error).message);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') warnings.push('The engine did not save a video for this attempt.');
    else warnings.push((error as Error).message);
  }
  if (!clips.length && !warnings.length) warnings.push('The engine did not save a video for this attempt.');
  return { clips, warnings, stepTimes };
}
