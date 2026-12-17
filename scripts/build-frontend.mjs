import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile, writeFile, cp, rm, mkdir, mkdtemp, rename} from 'node:fs/promises';
import {verifyFrontendBranding} from './frontend-branding.mjs';
import {loadFrontendEnvironment, publicFrontendEnvironment} from './frontend-environment.mjs';
import {build} from 'esbuild';
import {frontendStyles} from './frontend-styles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
const environment = await loadFrontendEnvironment(root, 'production');
const publicEnv = publicFrontendEnvironment(environment, 'production', true);

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.tsx'], outdir: output, bundle: true, minify: true,
  format: 'esm', splitting: true, target: 'es2020', metafile: true, write: false,
  entryNames: 'assets/[name]-[hash]', chunkNames: 'assets/[name]-[hash]', assetNames: 'assets/[name]-[hash]',
  define: {'import.meta.env': JSON.stringify(publicEnv), 'process.env.NODE_ENV': '"production"'},
  plugins: [frontendStyles(root)],
});

const [entry, metadata] = Object.entries(result.metafile.outputs).find(([, item]) => item.entryPoint === 'src/main.tsx');
const assetUrl = file => '/' + path.relative(output, path.resolve(root, file)).split(path.sep).join('/');
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const title = publicEnv.VITE_PRODUCT_NAME?.trim() || 'WorkOS';
const icon = publicEnv.VITE_PRODUCT_LOGO_URL?.trim() || '/workos-mark.svg';
const html = (await readFile(path.join(root, 'index.html'), 'utf8'))
  .replace('<title>WorkOS</title>', () => '<title>' + escape(title) + '</title>')
  .replace('href="/workos-mark.svg"', () => 'href="' + escape(icon) + '"')
  .replace('</head>', '<link rel="stylesheet" href="' + assetUrl(metadata.cssBundle) + '" />\n  </head>')
  .replace('src="/src/main.tsx"', 'src="' + assetUrl(entry) + '"');

// CSS includes the project's imported Tailwind styles and the PostCSS plugin's generated utilities.
const resolveProject = createRequire(import.meta.url);
const resolvePlugin = createRequire(resolveProject.resolve('@tailwindcss/postcss'));
const manifests = new Set([resolveProject.resolve('tailwindcss/package.json'), resolvePlugin.resolve('tailwindcss/package.json')]);
const notices = [];
for (const manifest of manifests) {
  const {name, version} = JSON.parse(await readFile(manifest, 'utf8'));
  const license = await readFile(path.join(path.dirname(manifest), 'LICENSE'), 'utf8');
  notices.push(name + ' ' + version + '\n\n' + license.trim());
}
const buildDir = path.join(root, 'build');
await mkdir(buildDir, {recursive: true});
const staged = await mkdtemp(path.join(buildDir, 'frontend-'));
try {
  await cp(path.join(root, 'public'), staged, {recursive: true});
  await mkdir(path.join(staged, 'assets'), {recursive: true});
  for (const file of result.outputFiles) {
    await writeFile(path.join(staged, path.relative(output, file.path)), file.contents);
  }
  await writeFile(path.join(staged, 'index.html'), html);
  await writeFile(path.join(staged, 'stylesheet-notices.txt'), notices.join('\n\n') + '\n');
  const filesChecked = await verifyFrontendBranding(staged);
  await rm(output, {recursive: true, force: true});
  await rename(staged, output);
  console.log('Frontend branding check passed for ' + filesChecked + ' files.');
} finally {
  await rm(staged, {recursive: true, force: true});
}
