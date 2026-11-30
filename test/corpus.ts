import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dirname, "corpus");

/** The Psi sources of the corpus, copied from cfg: name and text, in the order of their names. */
export function corpus(): [string, string][] {
  return readdirSync(DIR)
    .filter((name) => name.endsWith(".psi"))
    .sort()
    .map((name) => [name, readFileSync(join(DIR, name), "utf8")]);
}
