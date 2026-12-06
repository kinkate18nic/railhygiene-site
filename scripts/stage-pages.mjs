// Explicit public-only artifact: never upload the repository root to Pages.
import {readdir, lstat, mkdir, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIRECTORIES = new Set(['assets', 'data', 'open', 'screenshots', 'train', 'trains', '.well-known']);
const EXTENSIONS = new Set(['.html', '.css', '.js', '.json', '.xml', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico', '.gif', '.woff', '.woff2', '.ttf', '.webmanifest', '.pdf', '.mp4']);

export async function stagePages(root, output) {
  root = path.resolve(root); output = path.resolve(output);
  const relative = path.relative(root, output);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)))
    throw Error('Pages artifact must be outside the checkout');
  await mkdir(output, {recursive: false});
  let files = 0;
  const copy = async (source, destination) => {
    const info = await lstat(source);
    if (info.isSymbolicLink()) throw Error('Symlinks are forbidden in the Pages artifact');
    if (info.isDirectory()) {
      await mkdir(destination, {recursive: true});
      for (const entry of await readdir(source)) {
        if (entry.startsWith('.') || /^(private|node_modules)$/i.test(entry))
          throw Error('Private path found inside public content');
        await copy(path.join(source, entry), path.join(destination, entry));
      }
    } else {
      if (!info.isFile() || !EXTENSIONS.has(path.extname(source).toLowerCase()))
        throw Error('Unexpected public file type');
      await copyFile(source, destination); files++;
    }
  };
  for (const entry of await readdir(root, {withFileTypes: true})) {
    if (entry.isDirectory() && DIRECTORIES.has(entry.name)) {
      await copy(path.join(root, entry.name), path.join(output, entry.name));
    } else if (entry.isFile() && !entry.name.startsWith('.') && EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && path.extname(entry.name).toLowerCase() !== '.json') {
      await copy(path.join(root, entry.name), path.join(output, entry.name));
    } else if (entry.name === 'CNAME' || entry.name === '.nojekyll') {
      if (!entry.isFile()) throw Error('Unexpected Pages control file');
      await copyFile(path.join(root, entry.name), path.join(output, entry.name)); files++;
    }
  }
  await lstat(path.join(output, 'index.html'));
  return {files};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf('--output');
  if (index < 0 || !process.argv[index + 1]) throw Error('Explicit output directory required');
  console.log(JSON.stringify(await stagePages(ROOT, process.argv[index + 1])));
}
