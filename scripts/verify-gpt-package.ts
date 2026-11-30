import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile("gpt/manifest.json", "utf8"));
const files: string[] = manifest.files;
const content = await Promise.all(files.map(file => readFile(`gpt/${file}`)));
const api = JSON.parse(content[files.indexOf("openapi.json")].toString());
if (api.openapi !== "3.1.0" || api.info.version !== manifest.packageVersion) {
  throw new Error("OpenAPI/package version mismatch");
}
if (!api.paths?.["/api/v1/action"]?.post) throw new Error("Action route missing from OpenAPI");

const checksum = createHash("sha256").update(Buffer.concat(content)).digest("hex");
const expected = await readFile(`gpt/${manifest.checksumFile}`, "utf8");
if (expected.trimEnd() !== `${checksum}  Coach-gpt-${manifest.packageVersion}`) {
  throw new Error("Historical Coach GPT package checksum mismatch");
}
console.log(`Historical Coach GPT package ${manifest.packageVersion} verified (${checksum.slice(0, 12)})`);
