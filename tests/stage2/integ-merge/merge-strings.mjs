// integ-merge (Stage 2): regenerate the studio.* block of Capiz/Web/lib/locales/en.mjs.
// Stage 3 (s3-integ, 2026-12-23): this file is now a thin wrapper. The merge lives in
// tests/stage3/s3-integ/merge-strings.mjs (a copy of the Stage 2 script, extended with the Stage 3 strings tables:
// team/strings-*.mjs, native/{composer,extras}-strings.mjs, the kit table and lib/studio-core-strings.mjs), so this
// path and that one regenerate the same block. The Stage 2 original is kept in tests/stage3/s3-integ/orig/stage2-integ-merge/.
// Usage: node merge-strings.mjs [--dry]
import { pathToFileURL } from 'node:url';
import { main } from '../../stage3/s3-integ/merge-strings.mjs';

export * from '../../stage3/s3-integ/merge-strings.mjs';

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
