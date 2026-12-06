// Compiles messages/*.json into src/lib/paraglide (git-ignored output) with the
// same options as the Vite plugin. `npm run check` runs this first so the type
// check sees the generated message functions without a full build.
import { compile } from '@inlang/paraglide-js';
import { paraglideOptions } from '../paraglide.config.mjs';

await compile({ ...paraglideOptions, silent: true });
