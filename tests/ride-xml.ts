import { execFileSync } from "node:child_process";
import type { Decoder } from "../local/ride/lab";

// Decode our generated fixture independently of the exporter. No network or input file.
const decode = `
import json,sys,xml.etree.ElementTree as ET
root = ET.fromstring(sys.stdin.buffer.read())
assert root.tag == "workout_file" and root.findtext("sportType")=="bike"
print(json.dumps(dict(title=root.findtext("name"),rows=[
  dict(tag=s.tag,attrs=s.attrib,notes=[n.attrib for n in s.findall("textevent")]) for s in root.find("workout")
])))
`;
export const readXml: Decoder = (xml) =>
  JSON.parse(execFileSync("python3", ["-c", decode], { input: xml, encoding: "utf8" }));
