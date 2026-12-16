import { z } from 'zod';
import { deprecateParameter } from '../tools/versioning.js';

export function targetIdRequirement(alias: string) {
  return { anyOf: [{ required: ['id'] }, { required: [alias] }] };
}

export function withTargetId<Schema extends z.ZodObject, Required extends boolean = true>(
  schema: Schema,
  alias: string,
  identifier: z.ZodType<string>,
  required: Required = true as Required,
) {
  const input = schema.safeExtend({
    id: identifier.optional(),
    [alias]: deprecateParameter(identifier.optional(), { replacement: 'id' }),
  });
  const normalized = input.transform((data, ctx): z.output<Schema> & {
    id: Required extends true ? string : string | undefined;
  } => {
    const { id, [alias]: legacyId, ...fields } = data;
    const targetId = id ?? legacyId;
    if (required && targetId === undefined) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: `Provide id or ${alias}.` });
      return z.NEVER;
    }
    if (id !== undefined && legacyId !== undefined && id !== legacyId) {
      ctx.addIssue({ code: 'custom', path: [alias], message: `${alias} must match id when both are supplied.` });
      return z.NEVER;
    }
    return { ...fields, id: targetId } as z.output<Schema> & {
      id: Required extends true ? string : string | undefined;
    };
  });
  return required ? normalized.meta(targetIdRequirement(alias)) : normalized;
}
