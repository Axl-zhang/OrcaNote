import { Buffer } from "node:buffer";
import inspector from "./variable_query.py";

// Only this fixed program reaches execute_request. Notebook names travel as JSON data.
export function variableExpression(input) {
  const pageIndex = (value) => {
    if (value === undefined) return 0;
    if (!Number.isSafeInteger(value) || value < 0) throw Error("Invalid page offset.");
    return value;
  };
  const offset = pageIndex(input.offset);
  let request;
  if (input.op === "variables") {
    request = { op: input.op, offset, tabularOnly: input.tabularOnly === true };
  } else if (input.op === "variable-data" && typeof input.name === "string" && input.name.length <= 512) {
    if (input.nameRef !== undefined && (typeof input.nameRef !== "string" || !/^[0-9a-f]{64}$/.test(input.nameRef)))
      throw Error("Invalid variable reference.");
    request = { op: input.op, offset, name: input.name, nameRef: input.nameRef, columnOffset: pageIndex(input.columnOffset) };
  } else {
    throw Error("Invalid variable request.");
  }
  const payload = Buffer.from(JSON.stringify(request)).toString("base64");
  // A separate globals dictionary keeps helper functions and imports out of the notebook.
  return `(lambda scope: (__import__('builtins').exec(${JSON.stringify(inspector)}, scope), scope['result'])[1])({'namespace':(lambda:0).__globals__, 'payload':'${payload}'})`;
}

export function decodeVariableReply(result) {
  if (result?.status !== "ok") {
    throw Error(result?.evalue || "The kernel could not inspect its Python variables.");
  }
  const match = /^(['"])([A-Za-z0-9+/]+={0,2})\1$/.exec(result.data?.["text/plain"]);
  if (!match) throw Error("The kernel returned an invalid variable response.");
  const value = JSON.parse(Buffer.from(match[2], "base64").toString("utf8"));
  if (value.error) throw Error(value.error);
  return value;
}
