// integ-merge (Stage 2): checks for the studio.* strings in Capiz/Web/lib/locales/en.mjs.
// Stage 3 (s3-integ, 2026-12-23): this file is now a thin wrapper that runs tests/stage3/s3-integ/check-strings.mjs,
// the Stage 2 checks A-F extended with the Stage 3 tables, bound translators, Web/native, G (studio.core keys) and
// H (pet-only keys gone). Same arguments ([--verbose], [--extra <file> <as-rel-path>]), same output and exit code.
// The Stage 2 original is kept in tests/stage3/s3-integ/orig/stage2-integ-merge/.
await import('../../stage3/s3-integ/check-strings.mjs');
