/**
 * Brings photos to where the desktop looks for them: into `pest_photos` or
 * `journal_photos` in the folder of the plan.
 *
 * This app sees only what was picked in it and what it has made itself. So somebody has to
 * show it the folder of the plan once. A photo folder that is there already, made by the
 * desktop or for another account, stays invisible: a second one of the same name must not
 * be made, because the computer would show it as "pest_photos (1)" and find no photo in it.
 */
import { DriveError, type DriveClient } from './drive';

export const PHOTO_FOLDERS = { trouble: 'pest_photos', note: 'journal_photos' } as const;
export type PhotoFolder = (typeof PHOTO_FOLDERS)[keyof typeof PHOTO_FOLDERS];
/** What somebody has to pick: the folder of the plan, or the photo folder in it. */
export type Wanted = 'garden' | PhotoFolder;
/** Ids in Drive. Empty: somebody has said that there is none, so make one. */
export type Folders = Partial<Record<Wanted, string>>;

export type PhotoDrive = Pick<DriveClient, 'findByName' | 'createFolder' | 'uploadPhoto'>;

/** Desktop: core/record_photos.is_project_photo_path. A path from a file is never trusted. */
export function splitPath(path: string): { folder: PhotoFolder; name: string } | null {
  const [folder, name, ...more] = path.split('/');
  const known = Object.values(PHOTO_FOLDERS).find((own) => own === folder);
  if (!known || !name || more.length || name === '.' || name === '..' || name.includes('\\')) return null;
  return { folder: known, name };
}

export interface PhotoJob {
  drive: PhotoDrive;
  /** Paths of the photos that Drive does not have yet. */
  waiting: string[];
  /** Paths of all photos in the plan. */
  inPlan: ReadonlySet<string>;
  /** Folders the plan is in, as far as Google tells. */
  parents: string[];
  folders: Folders;
  load: (path: string) => Promise<ArrayBuffer | null>;
  saveFolders: (folders: Folders) => Promise<unknown>;
  /** The photo is in Drive, or there is nothing to send. */
  done: (path: string) => Promise<unknown>;
}

/** Returns what somebody has to pick before the rest can go. Throws `DriveError`. */
export async function sendPhotos(job: PhotoJob): Promise<Wanted | null> {
  const { drive, waiting, inPlan, parents } = job;
  const folders = { ...job.folders };
  let wanted: Wanted | null = null;
  const learn = async (name: Wanted, id: string | undefined) => {
    if (id === undefined) delete folders[name];
    else folders[name] = id;
    await job.saveFolders({ ...folders });
  };

  const folderFor = async (name: PhotoFolder): Promise<{ id: string } | { pick: Wanted }> => {
    const isNew = folders[name] === '';
    if (folders[name]) return { id: folders[name] };
    const gardens = folders.garden ? [folders.garden] : parents;
    const seen = (await drive.findByName(name)).filter((item) => item.isFolder);
    const own = seen.find((item) => item.parents.some((id) => gardens.includes(id)));
    if (own) {
      await learn(name, own.id);
      return { id: own.id };
    }
    const isTaken = [...inPlan].some((path) => path.startsWith(`${name}/`) && !waiting.includes(path));
    if (isTaken && !isNew) return { pick: name };
    const [garden] = gardens;
    if (!garden) return { pick: 'garden' };
    try {
      const id = await drive.createFolder(name, garden);
      await learn(name, id);
      return { id };
    } catch (error) {
      if (!isClosed(error)) throw error;
      if (folders.garden) await learn('garden', undefined);
      return { pick: 'garden' };
    }
  };

  for (const path of waiting) {
    const target = splitPath(path);
    const bytes = target && (await job.load(path));
    for (let attempt = 1; target && bytes; attempt++) {
      const folder = await folderFor(target.folder);
      if ('pick' in folder) {
        wanted ??= folder.pick;
        break;
      }
      try {
        // The answer to an earlier try may have been lost.
        const isThere = (await drive.findByName(target.name)).length > 0;
        if (!isThere) await drive.uploadPhoto(target.name, folder.id, bytes);
        await job.done(path);
        break;
      } catch (error) {
        // Somebody has deleted the folder, or taken the right to it away.
        if (attempt > 1 || !isClosed(error)) throw error;
        await learn(target.folder, undefined);
      }
    }
    if (!bytes) await job.done(path);
  }
  return wanted;
}

/** Not open to this app or this account; a full storage is something else. */
const isClosed = (error: unknown): boolean =>
  error instanceof DriveError &&
  (error.kind === 'notFound' || (error.kind === 'forbidden' && !/quota/i.test(error.reason)));
