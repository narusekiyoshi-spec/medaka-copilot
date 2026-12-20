import Ajv from "ajv/dist/2020.js";
import common from "../schemas/common.json" with { type: "json" };
import mutant from "../schemas/mutant.json" with { type: "json" };
import wild from "../schemas/wild.json" with { type: "json" };
import inbred from "../schemas/inbred.json" with { type: "json" };
import transgenic from "../schemas/transgenic.json" with { type: "json" };
import other from "../schemas/other.json" with { type: "json" };
const engine = new Ajv({ allErrors: true, strictRequired: false });
engine.addSchema(common);
const schemas = [mutant, wild, inbred, transgenic, other];
export const groups = schemas.map((s) =>
  Object.keys(s.properties).filter((k) => k !== "カテゴリー"),
);
export const validators = new Map(
  schemas.map((s) => [s.properties.カテゴリー.const, engine.compile(s)]),
);
export function valid(record) {
  return validators.get(record?.カテゴリー)?.(record) === true;
}
