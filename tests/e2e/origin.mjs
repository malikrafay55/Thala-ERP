// Port of the Vite dev server the e2e modes drive. Defaults to 5173; E2E_PORT
// (read by vite.config.ts and the qa example too) lets two checkouts run e2e side by side.
export const PORT = Number(process.env.E2E_PORT || 5173);
export const ORIGIN = "http://localhost:" + PORT;
