import { z } from 'zod';

// zod 4 compiles object parsers with `new Function`, and probes for it when the first z.object is built. The web's CSP
// has no 'unsafe-eval' (apps/web/security-headers.ts), so the probe alone is a CSP violation even though zod catches
// the throw. jitless skips both the probe and the compiler (allowsEval in zod's v4/core/util.js). index.ts imports this
// module first, so it runs before any schema here is built. The API loses only the compiled object parser.
z.config({ jitless: true });
