import type { Workflow } from "./comfyui";

/** ComfyUI's GET /object_info: every node class it knows, with its inputs (only what is read here). */
export type ObjectInfo = Record<string, { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }>;

/** Something in a workflow the running ComfyUI cannot run. */
export interface WorkflowIssue {
  /** "dugum": unknown node class; "model": a model file ComfyUI does not list; "deger": any other choice it does not offer. */
  kind: "dugum" | "model" | "deger";
  node: string;
  classType: string;
  input?: string;
  value?: string;
  /** For "model": ComfyUI lists a file with the same name under this path (a subfolder). */
  seenAs?: string;
}

const MODEL_FILE = /\.(safetensors|gguf|ckpt|pt|pth|bin|onnx|sft)$/i;

/** The choices of a combo input, in both object_info shapes: `[[...], {}]` and `["COMBO", { options }]`. */
function comboOptions(spec: unknown): string[] | undefined {
  if (!Array.isArray(spec)) return undefined;
  if (Array.isArray(spec[0])) return spec[0].map(String);
  const meta = spec[1] as { options?: unknown } | undefined;
  if (spec[0] === "COMBO" && Array.isArray(meta?.options)) return meta.options.map(String);
  return undefined;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Checks a workflow against what the running ComfyUI offers, without queueing it: every node class
 * must exist, and every fixed choice (model files, sampler names, CLIP types) must be one it lists.
 * Placeholders (`{{image}}`), links and numbers are not checked; inputs ComfyUI does not describe
 * (dynamic ones such as SaveVideo's `format.codec`) are skipped.
 */
export function checkWorkflow(workflow: Workflow, info: ObjectInfo): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  for (const [node, raw] of Object.entries(workflow)) {
    const { class_type: classType, inputs = {} } = (raw ?? {}) as { class_type?: string; inputs?: Record<string, unknown> };
    if (!classType) continue;
    const known = info[classType];
    if (!known) {
      issues.push({ kind: "dugum", node, classType });
      continue;
    }
    const specs = { ...known.input?.optional, ...known.input?.required };
    for (const [input, value] of Object.entries(inputs)) {
      if (typeof value !== "string" || value.includes("{{")) continue;
      const options = comboOptions(specs[input]);
      if (!options || options.includes(value)) continue;
      if (MODEL_FILE.test(value)) {
        const seenAs = options.find((o) => fileName(o) === value);
        issues.push({ kind: "model", node, classType, input, value, ...(seenAs ? { seenAs } : {}) });
      } else {
        issues.push({ kind: "deger", node, classType, input, value });
      }
    }
  }
  return issues;
}
