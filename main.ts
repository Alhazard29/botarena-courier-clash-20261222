/*
 * BotArena — Courier Clash: build entry point (Node 22, stdlib only).
 *
 * Copies game/ and screenshots/ into the output directory and writes
 * dossier.json built with the unchanged vendor buildDossier().
 * Output directory: argv[2], else $OUTPUT_DIR, else /output.
 * The output directory itself is never chmod/chown'ed; only files are
 * created inside it, with mode 644. Running twice is byte-identical.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const root: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = process.argv[2] || process.env.OUTPUT_DIR || '/output';

function copyTree(srcDir: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true });
  const entries: string[] = readdirSync(srcDir).sort();
  for (const entry of entries) {
    const src: string = join(srcDir, entry);
    const dest: string = join(destDir, entry);
    if (statSync(src).isDirectory()) {
      copyTree(src, dest);
    } else {
      // Plain read+write; output files get mode 644.
      writeFileSync(dest, readFileSync(src), { mode: 0o644 });
      chmodSync(dest, 0o644);
    }
  }
}

function main(): void {
  mkdirSync(outputDir, { recursive: true });
  for (const name of ['game', 'screenshots']) {
    const src: string = join(root, name);
    if (!existsSync(src)) throw new Error('missing ' + relative(root, src) + '/ directory');
    copyTree(src, join(outputDir, name));
  }
  const dossier: Uint8Array = buildDossier(root, {
    text_max_bytes: 160 * 1024,
    screenshots: { max: 8, max_bytes: 256 * 1024 },
    game_max_files: 64,
    game_max_bytes: 2 * 1024 * 1024,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(outputDir, 'dossier.json'), dossier, { mode: 0o644 });
  chmodSync(join(outputDir, 'dossier.json'), 0o644);
}

main();
