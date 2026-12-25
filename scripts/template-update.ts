import { updateFromTemplate } from "./lib/template-update";

// Older copies can run the pinned release's updater from their own working directory.
process.exitCode = updateFromTemplate(process.cwd());
