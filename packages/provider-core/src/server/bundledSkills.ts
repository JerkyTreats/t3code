// oxlint-disable effecttsgo/node-builtin-import -- Bundled skills are loaded synchronously from build defines or source tree.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import {
  BundledSkillId,
  utf8ByteLength,
  type BundledSkillSummary,
} from "@t3tools/contracts/globalAgentInstructions";
import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";

declare const __T3CODE_BUNDLED_SKILLS__: Readonly<Record<string, string>> | undefined;

export interface BundledSkillDefinition {
  readonly id: BundledSkillId;
  readonly content: string;
  readonly digest: string;
  readonly byteLength: number;
}

export const BUNDLED_SKILL_IDS = [BundledSkillId.make("optima-review")] as const;

const DEV_SKILL_RELATIVE_PATHS: Readonly<Record<string, string>> = {
  "optima-review": "../../../../skills/optima-review/SKILL.md",
};

function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function loadBundledSkillsMap(): ReadonlyMap<string, BundledSkillDefinition> {
  const raw: Record<string, string> =
    typeof __T3CODE_BUNDLED_SKILLS__ === "object" && __T3CODE_BUNDLED_SKILLS__ !== null
      ? { ...__T3CODE_BUNDLED_SKILLS__ }
      : Object.fromEntries(
          Object.entries(DEV_SKILL_RELATIVE_PATHS).map(([id, relPath]) => [
            id,
            NodeFS.readFileSync(new URL(relPath, import.meta.url), "utf8"),
          ]),
        );

  const map = new Map<string, BundledSkillDefinition>();
  for (const [id, content] of Object.entries(raw)) {
    const skillId = BundledSkillId.make(id);
    map.set(skillId, {
      id: skillId,
      content,
      digest: sha256Hex(content),
      byteLength: utf8ByteLength(content),
    });
  }
  return map;
}

let cachedSkills: ReadonlyMap<string, BundledSkillDefinition> | undefined;

function getCachedSkills(): ReadonlyMap<string, BundledSkillDefinition> {
  if (cachedSkills === undefined) {
    cachedSkills = loadBundledSkillsMap();
  }
  return cachedSkills;
}

export function getBundledSkill(id: string): BundledSkillDefinition | undefined {
  return getCachedSkills().get(id);
}

export function getBundledSkillDigest(id: string): string | undefined {
  return getCachedSkills().get(id)?.digest;
}

export function listBundledSkills(): ReadonlyArray<BundledSkillDefinition> {
  return [...getCachedSkills().values()].toSorted((a, b) => a.id.localeCompare(b.id));
}

export function listBundledSkillSummaries(): ReadonlyArray<BundledSkillSummary> {
  return listBundledSkills().map((skill) => ({
    id: skill.id,
    digest: skill.digest,
    byteLength: NonNegativeInt.make(skill.byteLength),
  }));
}
