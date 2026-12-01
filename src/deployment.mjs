import { readFileSync } from "node:fs";

export const deployment = (() => {
  try { return JSON.parse(readFileSync(new URL("./deployment.json", import.meta.url), "utf8")); }
  catch (error) { if (error.code === "ENOENT") return {}; throw error; }
})();
// Service identity has a separate lifecycle from historical regression targets.
export const serviceIdentity = Object.freeze({
  repository:"proffitteoy/governance-mcp",repositoryId:"1472556142",ownerId:"204656371",
  audience:"https://governance-mcp.vercel.app",
});
