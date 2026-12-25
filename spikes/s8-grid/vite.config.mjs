// THROWAWAY spike S8. Bloom's repository must be checked out and built beside this one.
import { fileURLToPath } from "node:url";
const bloom = fileURLToPath(new URL("../../../bloom", import.meta.url));
const shared = `${bloom}/views/shared/dist`;
export default { server: { port: 4720, strictPort: true, fs: { allow: [".", bloom] } },
  resolve: { dedupe: ["lit"], alias: [
    { find: "@srctool/bloom-shared/toolbar", replacement: `${shared}/toolbar.js` },
    { find: "@srctool/bloom-shared", replacement: `${shared}/index.js` } ] } };
